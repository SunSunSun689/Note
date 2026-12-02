import fs from 'node:fs'
import path from 'node:path'
import { mobileEstimate, type StorageBudget } from './storage.js'
import { runProcess, killJobProcs } from './proc.js'

import { mobileAss } from '../lib/mobileLayout.js'
import { parseVtt } from '../lib/vttParser.js'

export const MOBILE_LAYOUT_VERSION = '2'

const pending = new Map<string, Promise<void>>()

export function prepareMobileVideo(id: string, dir: string, storage: StorageBudget, duration: number): Promise<void> {
    const output = path.join(dir, 'mobile-zh.mp4')
    const active = pending.get(output)
    if (active) return active

    const versionFile = path.join(dir, 'mobile-zh.layout')
    const cached = () => {
        const newestInput = Math.max(
            ...['video.mp4', 'zh.vtt'].map((file) => fs.statSync(path.join(dir, file)).mtimeMs)
        )
        const existing = fs.statSync(output, { throwIfNoEntry: false })

        return (
            existing &&
            existing.size > 0 &&
            existing.mtimeMs >= newestInput &&
            fs.existsSync(versionFile) &&
            fs.readFileSync(versionFile, 'utf8') === MOBILE_LAYOUT_VERSION
        )
    }
    if (cached()) return Promise.resolve()
    const task = storage
        .exclusive(id, async () => {
            if (cached()) return
            storage.clearTemporary(dir)
            storage.ensure(mobileEstimate(fs.statSync(path.join(dir, 'video.mp4')).size, duration), id)
            let storageError: Error | undefined
            const stopMonitor = storage.monitor((err) => {
                storageError = err
                killJobProcs(id)
            })
            const temporary = path.join(dir, 'mobile-zh.pending.mp4')
            const ass = path.join(dir, 'mobile-zh.pending.ass')
            try {
                const probe = await runProcess(
                    'ffprobe',
                    ['-v', 'error', '-select_streams', 'v:0', '-show_streams', '-of', 'json', 'video.mp4'],
                    { cwd: dir, jobId: id }
                )
                if (storageError) throw storageError
                if (probe.code !== 0) throw Error('无法读取视频画面尺寸')
                const stream = JSON.parse(probe.stdout).streams[0]
                let { width, height } = stream
                if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1)
                    throw Error('无效的视频画面尺寸')
                if (
                    stream.side_data_list?.some(
                        (data: { rotation?: number }) => Math.abs(data.rotation || 0) % 180 === 90
                    )
                )
                    [width, height] = [height, width]
                const cues = parseVtt(fs.readFileSync(path.join(dir, 'zh.vtt'), 'utf8'))
                fs.writeFileSync(ass, mobileAss(cues, width, height))
                const result = await runProcess(
                    'ffmpeg',
                    [
                        '-nostdin',
                        '-hide_banner',
                        '-loglevel',
                        'error',
                        '-y',
                        '-i',
                        'video.mp4',
                        '-map',
                        '0:v:0',
                        '-map',
                        '0:a:0?',
                        '-vf',
                        'ass=mobile-zh.pending.ass',
                        '-c:v',
                        'libx264',
                        '-threads',
                        '3',
                        '-preset',
                        'veryfast',
                        '-crf',
                        '20',
                        '-pix_fmt',
                        'yuv420p',
                        '-c:a',
                        'aac',
                        '-b:a',
                        '128k',
                        '-movflags',
                        '+faststart',
                        'mobile-zh.pending.mp4',
                    ],
                    { cwd: dir, jobId: id }
                )
                if (storageError) throw storageError
                storage.ensure(0, id)
                if (result.code !== 0) throw Error('生成内嵌字幕视频失败，请检查 ffmpeg 字幕支持和剩余磁盘空间')
                fs.renameSync(temporary, output)
                fs.writeFileSync(versionFile, MOBILE_LAYOUT_VERSION)
            } finally {
                stopMonitor()
                fs.rmSync(ass, { force: true })
                fs.rmSync(temporary, { force: true })
            }
        })
        .finally(() => pending.delete(output))
    pending.set(output, task)
    return task
}
