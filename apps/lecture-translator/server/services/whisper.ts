import fs from 'node:fs'
import path from 'node:path'
import { APP_ROOT } from '../config.js'
import type { Config, Segment } from '../types.js'
import { runProcess } from './proc.js'

/** 调用 whisper/transcribe.py(JSON-lines 进度),返回转写段 */
export async function transcribe(
    cfg: Config,
    audioPath: string,
    outJsonPath: string,
    jobId: string,
    onProgress: (percent: number) => void,
    onLog: (message: string) => void
): Promise<Segment[]> {
    const venvPython = path.join(APP_ROOT, 'whisper', '.venv', 'bin', 'python')
    if (!fs.existsSync(venvPython)) {
        throw new Error('Whisper 环境未安装,请在 apps/lecture-translator 目录运行 whisper/setup.sh')
    }
    const script = path.join(APP_ROOT, 'whisper', 'transcribe.py')
    const args = [
        script,
        '--audio',
        audioPath,
        '--model',
        cfg.whisper.model,
        '--language',
        cfg.whisper.language || 'en',
        '--out',
        outJsonPath,
    ]
    if (cfg.whisper.device && cfg.whisper.device !== 'auto') args.push('--device', cfg.whisper.device)
    if (cfg.whisper.computeType && cfg.whisper.computeType !== 'auto') {
        args.push('--compute-type', cfg.whisper.computeType)
    }

    const env: NodeJS.ProcessEnv = {}
    if (process.env.HF_ENDPOINT) env.HF_ENDPOINT = process.env.HF_ENDPOINT

    let lastEmitted = -1
    let errorMessage = ''
    const result = await runProcess(venvPython, args, {
        jobId,
        timeoutSec: cfg.maxJobDurationSec,
        env,
        onStdoutLine: (line) => {
            try {
                const msg = JSON.parse(line)
                if (msg.type === 'progress' && typeof msg.percent === 'number') {
                    if (msg.percent - lastEmitted >= 5) {
                        lastEmitted = msg.percent
                        onProgress(msg.percent)
                    }
                } else if (msg.type === 'error' && typeof msg.message === 'string') {
                    errorMessage = msg.message
                } else if (msg.type === 'log' && typeof msg.message === 'string') {
                    onLog(msg.message)
                }
            } catch {
                // 非 JSON 行(如 pip 输出)忽略
            }
        },
    })

    if (result.code !== 0) {
        const tail = result.stderr.trim().split('\n').slice(-3).join(' | ')
        throw new Error('Whisper 转写失败: ' + (errorMessage || tail || '未知错误').slice(0, 300))
    }
    const data = JSON.parse(fs.readFileSync(outJsonPath, 'utf-8'))
    return (data.segments as Segment[]).filter((seg) => seg.text.trim().length > 0)
}
