import path from 'node:path'
import fs from 'node:fs'
import type { Config, Segment } from '../types.js'
import { parseVtt } from '../lib/vttParser.js'
import { pickSubtitleTrack } from '../lib/pickSubtitleTrack.js'
import { fetchMeta, downloadSubs } from './ytdlp.js'

/**
 * 从 YouTube 抓英文字幕并归一化为段。返回 null 表示该视频没有可用字幕,
 * 由调用方走 Whisper 兜底。
 */
export async function fetchYouTubeSegments(
    cfg: Config,
    url: string,
    jobId: string,
    onLog: (message: string) => void,
    jobDir: string
): Promise<Segment[] | null> {
    const meta = await fetchMeta(cfg, url, jobId)
    const choice = pickSubtitleTrack({ subtitles: meta.subtitles, automatic_captions: meta.automaticCaptions })
    if (!choice) {
        onLog('该视频没有可用的英文字幕,改用 Whisper 本地转写')
        return null
    }
    onLog(`找到${choice.kind === 'manual' ? '人工' : '自动生成'}英文字幕(${choice.lang}),开始下载…`)
    const outDir = fs.mkdtempSync(path.join(jobDir, 'subs.pending-'))
    try {
        const vttPath = await downloadSubs(cfg, url, choice.lang, outDir, choice.kind, jobId)
        if (!vttPath) return null
        const segments = parseVtt(fs.readFileSync(vttPath, 'utf-8'))
        if (segments.length === 0) return null
        // 归一化:合并换行残留、去掉太短的碎段(ASR 字幕常见)
        return segments.filter((seg) => seg.text.length >= 2)
    } finally {
        fs.rmSync(outDir, { recursive: true, force: true })
    }
}
