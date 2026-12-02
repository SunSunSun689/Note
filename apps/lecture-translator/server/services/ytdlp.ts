import fs from 'node:fs'
import path from 'node:path'
import type { Config } from '../types.js'
import { runProcess } from './proc.js'

export function resolveYtdlp(cfg: Config): string {
    return cfg.ytdlpPath || process.env.YTDLP_PATH || 'yt-dlp'
}

export async function getYtdlpVersion(cfg: Config): Promise<string> {
    const result = await runProcess(resolveYtdlp(cfg), ['--version'], { timeoutSec: 30 })
    if (result.code !== 0) throw new Error('yt-dlp 无法执行: ' + result.stderr.trim().slice(-300))
    return result.stdout.trim().split('\n').pop() || ''
}

export function checkYtdlpVersion(version: string): { ok: boolean; message?: string } {
    const match = /^(\d{4})\.(\d{2})/.exec(version)
    if (!match) return { ok: false, message: `无法解析 yt-dlp 版本号: ${version}` }
    const num = Number(match[1]) * 100 + Number(match[2])
    if (num < 202404) {
        return {
            ok: false,
            message:
                `yt-dlp 版本过旧(${version}),需要 2024.04 或更新版本。请运行:\n` +
                `  python3 -m pip install --user -U yt-dlp\n` +
                `升级后可用环境变量 YTDLP_PATH 指定其路径。`,
        }
    }
    return { ok: true }
}

export interface YtMeta {
    estimatedVideoBytes: number
    id: string
    title: string
    duration: number
    thumbnail: string
    subtitles: Record<string, unknown[]>
    automaticCaptions: Record<string, unknown[]>
}

function extractError(stderr: string, stdout: string): string {
    const haystack = (stderr + '\n' + stdout).split('\n').filter(Boolean)
    const errorLine = [...haystack].reverse().find((line) => line.includes('ERROR:'))
    if (errorLine) return errorLine.trim().slice(0, 300)
    return '未知错误'
}

/** 配置了代理时,给所有 yt-dlp 调用附加 --proxy(HTTP(S)_PROXY 环境变量 yt-dlp 也会自动生效) */
function pushNetworkArgs(args: string[], cfg: Config): void {
    if (cfg.cookiesFile) args.push('--cookies', cfg.cookiesFile)
    if (cfg.proxy) args.push('--proxy', cfg.proxy)
}

function videoFormat(quality: number): string {
    return `bv[height<=${quality}][vcodec^=avc1]+ba[ext=m4a]/b[height<=${quality}][vcodec^=avc1][ext=mp4]/bv*[height<=${quality}][ext=mp4]+ba[ext=m4a]/b[height<=${quality}][ext=mp4]/bv*[height<=${quality}]+ba/b[height<=${quality}]`
}

/** 只抓元数据(标题/时长/缩略图/字幕轨列表),不下载视频 */
export async function fetchMeta(cfg: Config, url: string, jobId?: string): Promise<YtMeta> {
    const args = ['--skip-download', '--no-warnings', '--no-playlist', '--dump-single-json', '-f', videoFormat(cfg.videoQuality), url]
    pushNetworkArgs(args, cfg)
    const result = await runProcess(resolveYtdlp(cfg), args, { timeoutSec: 180, jobId })
    if (result.timedOut) {
        throw new Error('连接 YouTube 超时(180 秒),请检查网络,或到设置页配置代理(如 socks5://127.0.0.1:1080)')
    }
    if (result.code !== 0 || !result.stdout.trim()) {
        throw new Error('获取视频信息失败: ' + extractError(result.stderr, result.stdout))
    }
    const info = JSON.parse(result.stdout)
    const streams = Array.isArray(info.requested_formats) ? info.requested_formats : [info]
    const bytes = streams.reduce((sum: number, stream: { filesize?: number; filesize_approx?: number; tbr?: number }) =>
        sum + (stream.filesize || stream.filesize_approx || (stream.tbr || 0) * 125 * (info.duration || 0)), 0)
    return {
        estimatedVideoBytes: Math.ceil(bytes),
        id: String(info.id ?? ''),
        title: String(info.title ?? ''),
        duration: Number(info.duration ?? 0),
        thumbnail: String(info.thumbnail ?? ''),
        subtitles: (info.subtitles ?? {}) as Record<string, unknown[]>,
        automaticCaptions: (info.automatic_captions ?? {}) as Record<string, unknown[]>,
    }
}

function parseDownloadProgress(line: string): number | null {
    const match = /\[download\]\s+(\d+(?:\.\d+)?)%/.exec(line)
    return match ? Number(match[1]) : null
}

function progressHandler(onProgress: (percent: number) => void) {
    let lastEmitted = -1
    return (line: string) => {
        const percent = parseDownloadProgress(line)
        if (percent !== null && percent - lastEmitted >= 5) {
            lastEmitted = percent
            onProgress(percent)
        }
    }
}

/**
 * 下载视频到 outPath。优先 mp4 格式链(H.264/AAC,手机兼容好);
 * 合并失败时回退单文件 mp4(无需 ffmpeg 合并)。
 */
export async function downloadVideo(
    cfg: Config,
    url: string,
    outPath: string,
    quality: number,
    jobId: string,
    onProgress: (percent: number) => void,
    onLog: (message: string) => void
): Promise<void> {
    const attempt = async (format: string): Promise<boolean> => {
        const args = [
            '-f',
            format,
            '--merge-output-format',
            'mp4',
            '--no-playlist',
            '--no-warnings',
            '--newline',
            '--retries',
            '10',
            '--fragment-retries',
            '10',
            '-o',
            outPath,
            url,
        ]
        pushNetworkArgs(args, cfg)
        const result = await runProcess(resolveYtdlp(cfg), args, {
            jobId,
            timeoutSec: cfg.maxJobDurationSec,
            onStdoutLine: progressHandler(onProgress),
        })
        if (result.timedOut) throw new Error('视频下载超时(超过 ' + cfg.maxJobDurationSec + ' 秒)')
        if (result.code === null) throw new Error('视频下载已终止')
        return result.code === 0 && fs.existsSync(outPath) && fs.statSync(outPath).size > 0
    }


    if (await attempt(videoFormat(quality))) return

    onLog('高清合并失败,回退单文件 mp4 格式…')
    const fallback = `b[height<=${quality}][ext=mp4]/b[height<=${quality}]`
    if (await attempt(fallback)) return

    throw new Error('视频下载失败,请稍后重试(可尝试在设置页填写 cookies 文件路径)')
}

/** 下载音频(Whisper 转写用),返回输出文件路径 */
export async function downloadAudio(
    cfg: Config,
    url: string,
    outPath: string,
    jobId: string,
    onProgress: (percent: number) => void
): Promise<void> {
    const args = [
        '-f',
        'bestaudio',
        '-x',
        '--audio-format',
        'm4a',
        '--no-playlist',
        '--no-warnings',
        '--newline',
        '--retries',
        '10',
        '-o',
        outPath,
        url,
    ]
    pushNetworkArgs(args, cfg)
    const result = await runProcess(resolveYtdlp(cfg), args, {
        jobId,
        timeoutSec: cfg.maxJobDurationSec,
        onStdoutLine: progressHandler(onProgress),
    })
    if (result.timedOut) throw new Error('音频下载超时')
    if (result.code !== 0 || !fs.existsSync(outPath)) {
        throw new Error('音频下载失败: ' + extractError(result.stderr, result.stdout))
    }
}

/** 下载字幕为 VTT,返回 vtt 文件路径;无字幕返回 null */
export async function downloadSubs(
    cfg: Config,
    url: string,
    lang: string,
    outDir: string,
    kind: 'manual' | 'asr',
    jobId: string
): Promise<string | null> {
    const args = ['--skip-download', '--no-playlist', '--no-warnings']
    if (kind === 'manual') args.push('--write-subs', '--sub-langs', lang)
    else args.push('--write-auto-subs', '--sub-langs', lang)
    args.push('--convert-subs', 'vtt', '-o', path.join(outDir, 'subs.%(ext)s'), url)
    pushNetworkArgs(args, cfg)

    const result = await runProcess(resolveYtdlp(cfg), args, { jobId, timeoutSec: 300 })
    if (result.code !== 0) return null
    const files = fs.readdirSync(outDir).filter((f) => f.startsWith('subs.') && f.endsWith('.vtt'))
    return files.length > 0 ? path.join(outDir, files[0]) : null
}
