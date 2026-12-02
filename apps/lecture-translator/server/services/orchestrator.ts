import { mobileEstimate } from './storage.js'
import fs from 'node:fs'
import path from 'node:path'
import type { Config, Job, Segment, StageName, StageState } from '../types.js'
import type { ConfigManager } from '../config.js'
import type { SseHub } from '../lib/sseHub.js'
import type { JobStore } from './jobStore.js'
import { killJobProcs } from './proc.js'
import { downloadAudio, downloadVideo, fetchMeta } from './ytdlp.js'
import { fetchYouTubeSegments } from './subtitles.js'
import { transcribe } from './whisper.js'
import { translateSegments } from './translator.js'
import { writeSubtitleFiles } from './vtt.js'

class StageError extends Error {
    constructor(
        readonly stage: StageName,
        message: string
    ) {
        super(message)
    }
}

/** 任务被删除时抛出,静默终止流水线 */
class CancelledError extends Error {}

function fileExistsNonEmpty(filePath: string): boolean {
    try {
        return fs.existsSync(filePath) && fs.statSync(filePath).size > 0
    } catch {
        return false
    }
}

function formatBytes(bytes: number): string {
    if (bytes >= 1024 * 1024 * 1024) return (bytes / 1024 / 1024 / 1024).toFixed(1) + 'GB'
    if (bytes >= 1024 * 1024) return Math.round(bytes / 1024 / 1024) + 'MB'
    return Math.round(bytes / 1024) + 'KB'
}

export class Orchestrator {
    private running = new Map<string, AbortController>()

    constructor(
        private readonly store: JobStore,
        private readonly hub: SseHub,
        private readonly configManager: ConfigManager
    ) {}

    /** 幂等入队:同一任务不会重复运行 */
    queue(jobId: string): void {
        if (this.running.has(jobId)) return
        const controller = new AbortController()
        this.running.set(jobId, controller)
        this.store.storage.exclusive(jobId, () => this.run(jobId, controller)).catch((e) => console.error('任务流水线异常', e))
            .finally(() => this.running.delete(jobId))
    }

    cancel(jobId: string): void {
        this.running.get(jobId)?.abort(new CancelledError('任务已删除'))
        killJobProcs(jobId)
    }

    private update(jobId: string, patch: (job: Job) => void): void {
        const job = this.store.read(jobId)
        if (!job) return
        patch(job)
        this.store.write(job)
        this.hub.publish(jobId, { type: 'status', job })
    }

    private log(jobId: string, message: string): void {
        this.update(jobId, (job) => {
            job.logs.push({ ts: Date.now(), message })
            if (job.logs.length > 100) job.logs = job.logs.slice(-100)
        })
        this.hub.publish(jobId, { type: 'log', ts: Date.now(), message })
    }

    private setStage(
        jobId: string,
        stage: StageName,
        patch: { state: StageState; progress?: number; detail?: string }
    ): void {
        this.update(jobId, (job) => {
            job.stages[stage] = { ...job.stages[stage], ...patch }
        })
        this.hub.publish(jobId, {
            type: 'stage',
            stage,
            state: patch.state,
            progress: patch.progress,
            detail: patch.detail,
        })
    }

    private requireJob(jobId: string): Job {
        this.running.get(jobId)?.signal.throwIfAborted()
        const job = this.store.read(jobId)
        if (!job) throw new CancelledError('任务已删除')
        return job
    }

    private async run(jobId: string, controller: AbortController): Promise<void> {
        const cfg = this.configManager.current()
        if (controller.signal.aborted) return
        const job = this.requireJob(jobId)
        if (job.status === 'ready') return
        this.update(jobId, (j) => {
            j.status = 'running'
            j.error = null
        })

        let currentStage: StageName = 'meta'
        const deadline = setTimeout(() => {
            controller.abort(new StageError(currentStage, '任务超过最大时长限制'))
            killJobProcs(jobId)
        }, Math.max(600, cfg.maxJobDurationSec) * 1000)
        const stopMonitor = this.store.storage.monitor(error => {
            controller.abort(new StageError(currentStage, error.message))
            killJobProcs(jobId)
        })
        try {
            this.store.storage.clearTemporary(this.store.jobDir(jobId))
            this.store.storage.ensure()
            await this.runPipeline(jobId, cfg, (stage) => {
                currentStage = stage
            })
            clearTimeout(deadline)
            this.requireJob(jobId)
            this.update(jobId, (j) => {
                j.status = 'ready'
            })
            this.hub.publish(jobId, { type: 'done' })
        } catch (err) {
            const e = controller.signal.aborted ? controller.signal.reason : err
            clearTimeout(deadline)
            if (e instanceof CancelledError) return
            if (e instanceof StageError) {
                this.fail(jobId, e.stage, e.message)
            } else {
                this.fail(jobId, currentStage, e instanceof Error ? e.message : String(e))
            }
        } finally {
            stopMonitor()
        }
    }

    private fail(jobId: string, stage: StageName, message: string): void {
        killJobProcs(jobId)
        this.update(jobId, (job) => {
            job.status = 'error'
            job.error = { stage, message }
            job.stages[stage].state = 'error'
            job.stages[stage].detail = message
        })
        this.hub.publish(jobId, { type: 'error', stage, message })
    }

    private async runPipeline(jobId: string, cfg: Config, onStage: (stage: StageName) => void): Promise<void> {
        const jobDir = this.store.jobDir(jobId)
        await this.stageMeta(jobId, cfg, onStage)
        const job = this.requireJob(jobId)
        const cached = fs.statSync(path.join(jobDir, 'video.mp4'), { throwIfNoEntry: false })?.size || 0
        if (!cached && !job.duration && !job.estimatedVideoBytes) throw new StageError('video', '暂时无法估算视频大小，请稍后重试')
        const estimate = cached || job.estimatedVideoBytes || Math.ceil(job.duration * (cfg.videoQuality >= 1080 ? 800_000 : 400_000))
        onStage('video')
        const mobile = mobileEstimate(estimate, job.duration)
        this.store.storage.ensure(cached ? mobile : Math.max(estimate * 2.2, estimate + mobile), jobId)
        await this.trackVideo(jobId, cfg, jobDir, onStage)
        this.requireJob(jobId)
        await this.trackSubs(jobId, cfg, jobDir, onStage)
    }

    /** 元数据:标题/时长/缩略图。标题已存在(重试)时跳过 */
    private async stageMeta(jobId: string, cfg: Config, onStage: (stage: StageName) => void): Promise<void> {
        onStage('meta')
        const job = this.requireJob(jobId)
        if (job.title) {
            this.setStage(jobId, 'meta', { state: 'done' })
            return
        }
        this.setStage(jobId, 'meta', { state: 'running', detail: '获取视频信息…' })
        try {
            const meta = await fetchMeta(cfg, job.url, jobId)
            this.requireJob(jobId)
            this.update(jobId, (j) => {
                j.title = meta.title
                j.estimatedVideoBytes = meta.estimatedVideoBytes
                j.duration = meta.duration
                j.thumbnailUrl = meta.thumbnail
            })
            this.setStage(jobId, 'meta', { state: 'done', detail: meta.title.slice(0, 60) })
            await this.fetchThumbnail(jobId, meta.thumbnail)
        } catch (e) {
            this.setStage(jobId, 'meta', { state: 'error' })
            throw new StageError('meta', e instanceof Error ? e.message : String(e))
        }
    }

    /** 缩略图代理到本地(手机端不直连 YouTube),失败不致命 */
    private async fetchThumbnail(jobId: string, thumbnailUrl: string): Promise<void> {
        if (!thumbnailUrl) return
        try {
            const res = await fetch(thumbnailUrl, { signal: AbortSignal.timeout(30_000) })
            if (!res.ok) return
            const buffer = Buffer.from(await res.arrayBuffer())
            const dir = this.store.jobDir(jobId)
            if (!fs.existsSync(dir)) return
            fs.writeFileSync(path.join(dir, 'thumb.jpg'), buffer)
        } catch {
            // 缩略图缺失时客户端显示占位
        }
    }

    /** 视频下载轨道(与字幕轨道并行) */
    private async trackVideo(jobId: string, cfg: Config, jobDir: string, onStage: (stage: StageName) => void): Promise<void> {
        onStage('video')
        const videoPath = path.join(jobDir, 'video.mp4')
        if (fileExistsNonEmpty(videoPath)) {
            this.setStage(jobId, 'video', { state: 'done', progress: 1, detail: formatBytes(fs.statSync(videoPath).size) })
            return
        }
        this.setStage(jobId, 'video', { state: 'running', progress: 0, detail: '下载中…' })
        const staging = path.join(jobDir, 'download.pending')
        fs.mkdirSync(staging, { recursive: true })
        try {
            await downloadVideo(
                cfg,
                this.requireJob(jobId).url,
                path.join(staging, 'video.mp4'),
                cfg.videoQuality,
                jobId,
                (percent) => {
                    this.setStage(jobId, 'video', { state: 'running', progress: percent / 100, detail: `${Math.round(percent)}%` })
                },
                (message) => this.log(jobId, message)
            )
            this.requireJob(jobId)
            fs.renameSync(path.join(staging, 'video.mp4'), videoPath)
            this.setStage(jobId, 'video', { state: 'done', progress: 1, detail: `最高 ${cfg.videoQuality}p · ${formatBytes(fs.statSync(videoPath).size)}` })
        } catch (e) {
            this.setStage(jobId, 'video', { state: 'error' })
            throw new StageError('video', e instanceof Error ? e.message : String(e))
        } finally {
            fs.rmSync(staging, { recursive: true, force: true })
        }
    }

    /** 字幕轨道:字幕抓取(或 Whisper 兜底)→ 翻译 → 生成 VTT */
    private async trackSubs(jobId: string, cfg: Config, jobDir: string, onStage: (stage: StageName) => void): Promise<void> {
        const segmentsPath = path.join(jobDir, 'segments.json')
        let segments: Segment[] | null = null
        let source: 'youtube' | 'whisper' | null = null

        if (fs.existsSync(segmentsPath)) {
            const data = JSON.parse(fs.readFileSync(segmentsPath, 'utf-8'))
            segments = data.segments as Segment[]
            source = data.source
            this.setStage(jobId, 'subs', { state: 'done', detail: `已缓存 ${segments.length} 段` })
        } else {
            onStage('subs')
            this.setStage(jobId, 'subs', { state: 'running', detail: '查找英文字幕…' })
            segments = await fetchYouTubeSegments(cfg, this.requireJob(jobId).url, jobId, (message) => this.log(jobId, message), jobDir)
            this.requireJob(jobId)
            if (segments && segments.length > 0) {
                source = 'youtube'
                this.setStage(jobId, 'subs', { state: 'done', detail: `YouTube 字幕 ${segments.length} 段` })
            } else {
                source = 'whisper'
                await this.stageTranscribe(jobId, cfg, jobDir, onStage)
                const whisperOut = path.join(jobDir, 'en.json')
                if (!fs.existsSync(whisperOut)) throw new StageError('transcribe', 'Whisper 转写未产出结果')
                segments = (JSON.parse(fs.readFileSync(whisperOut, 'utf-8')).segments as Segment[]) || null
            }
            this.requireJob(jobId)
            if (!segments || segments.length === 0) throw new StageError('subs', '无法获取英文字幕(YouTube 无字幕且转写失败)')
            fs.writeFileSync(segmentsPath + '.tmp', JSON.stringify({ segments, source }), 'utf-8')
            fs.renameSync(segmentsPath + '.tmp', segmentsPath)
            this.update(jobId, (job) => {
                job.subtitleSource = source ?? 'youtube'
            })
        }

        this.requireJob(jobId)
        onStage('translate')
        const reserve = mobileEstimate(fs.statSync(path.join(jobDir, 'video.mp4')).size, this.requireJob(jobId).duration)
        this.store.storage.ensure(reserve, jobId)
        await this.stageTranslate(jobId, cfg, jobDir, segments, onStage, reserve)
        await this.stageVtt(jobId, jobDir, segments, onStage)
    }

    private async stageTranscribe(jobId: string, cfg: Config, jobDir: string, onStage: (stage: StageName) => void): Promise<void> {
        onStage('transcribe')
        this.setStage(jobId, 'transcribe', { state: 'running', progress: 0, detail: '下载音频…' })
        const audioPath = path.join(jobDir, 'audio.m4a')
        if (!fileExistsNonEmpty(audioPath)) {
            const staging = path.join(jobDir, 'download.pending')
            fs.mkdirSync(staging, { recursive: true })
            try {
                await downloadAudio(cfg, this.requireJob(jobId).url, path.join(staging, 'audio.m4a'), jobId, (percent) => {
                this.setStage(jobId, 'transcribe', { state: 'running', progress: percent / 200, detail: `下载音频 ${Math.round(percent)}%` })
            })
                this.requireJob(jobId)
                fs.renameSync(path.join(staging, 'audio.m4a'), audioPath)
            } finally { fs.rmSync(staging, { recursive: true, force: true }) }
        }
        this.setStage(jobId, 'transcribe', { state: 'running', progress: 0.5, detail: 'Whisper 转写中(CPU 较慢,请耐心等待)…' })
        await transcribe(
            cfg,
            audioPath,
            path.join(jobDir, 'en.json'),
            jobId,
            (percent) => {
                this.setStage(jobId, 'transcribe', { state: 'running', progress: 0.5 + percent / 200, detail: `转写中 ${percent}%` })
            },
            (message) => this.log(jobId, message)
        )
        this.requireJob(jobId)
        this.setStage(jobId, 'transcribe', { state: 'done', progress: 1 })
        try {
            fs.rmSync(audioPath, { force: true })
        } catch {
            // 删除失败不影响主流程
        }
    }

    private async stageTranslate(
        jobId: string,
        cfg: Config,
        jobDir: string,
        segments: Segment[],
        onStage: (stage: StageName) => void,
        reserve: number
    ): Promise<void> {
        onStage('translate')
        const checkpointPath = path.join(jobDir, 'translated.json')
        if (fs.existsSync(checkpointPath)) {
            const translated = JSON.parse(fs.readFileSync(checkpointPath, 'utf-8')) as Record<string, string>
            if (segments.every((_, i) => translated[String(i)])) {
                this.setStage(jobId, 'translate', { state: 'done', progress: 1, detail: '已缓存' })
                return
            }
        }
        this.setStage(jobId, 'translate', { state: 'running', progress: 0, detail: '翻译中…' })
        await translateSegments(
            cfg,
            segments,
            jobId,
            jobDir,
            (completed, total) => {
                this.requireJob(jobId)
                this.setStage(jobId, 'translate', {
                    state: 'running',
                    progress: total > 0 ? completed / total : 1,
                    detail: `${completed}/${total} 块`,
                })
            },
            (message) => this.log(jobId, message),
            this.running.get(jobId)!.signal,
            () => this.store.storage.ensure(reserve, jobId)
        )
        this.requireJob(jobId)
        this.setStage(jobId, 'translate', { state: 'done', progress: 1 })
    }

    private async stageVtt(jobId: string, jobDir: string, segments: Segment[], onStage: (stage: StageName) => void): Promise<void> {
        onStage('vtt')
        this.setStage(jobId, 'vtt', { state: 'running', detail: '生成字幕文件…' })
        const translated = JSON.parse(fs.readFileSync(path.join(jobDir, 'translated.json'), 'utf-8')) as Record<string, string>
        writeSubtitleFiles(jobDir, segments, translated)
        this.requireJob(jobId)
        this.setStage(jobId, 'vtt', { state: 'done', detail: '双语/中文/English 三个轨' })
    }
}
