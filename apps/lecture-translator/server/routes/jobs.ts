import fs from 'node:fs'
import path from 'node:path'
import express from 'express'
import type { Segment } from '../types.js'
import { normalizeYouTubeUrl, parseYouTubeShare } from '../lib/youtubeUrl.js'
import type { SseHub } from '../lib/sseHub.js'
import type { JobStore } from '../services/jobStore.js'
import type { Orchestrator } from '../services/orchestrator.js'
import { buildEntries } from '../services/vtt.js'

import { prepareMobileVideo, MOBILE_LAYOUT_VERSION } from '../services/mobileVideo.js'

export function jobsRouter(store: JobStore, orchestrator: Orchestrator, hub: SseHub): express.Router {
    const router = express.Router()

    router.post('/', (req, res) => {
        const share = parseYouTubeShare(String(req.body?.url ?? ''))
        if (!share) return res.status(400).json({ error: '请输入有效的 YouTube 视频链接' })
        // 同一 Node 实例的同步查找和创建使同时分享只会入队一次。
        const matches = store.list().filter((job) => normalizeYouTubeUrl(job.url) === share.url)
        const existing = matches.find((job) => job.status === 'ready')
            ?? matches.find((job) => job.status !== 'error') ?? matches[0]
        if (existing) return res.json({ id: existing.id, start: share.start })
        try {
            store.storage.ensure()
        } catch (err) {
            return res.status(507).json({ error: err instanceof Error ? err.message : '无法确认磁盘空间' })
        }
        const job = store.create(share.url)
        orchestrator.queue(job.id)
        res.status(202).json({ id: job.id, start: share.start })
    })

    router.get('/', (req, res) => {
        res.json(store.list())
    })

    router.get('/:id', (req, res) => {
        const job = store.read(req.params.id)
        if (!job) return res.status(404).json({ error: '任务不存在' })
        res.json(job)
    })

    router.post('/:id/retry', (req, res) => {
        const job = store.read(req.params.id)
        if (!job) return res.status(404).json({ error: '任务不存在' })
        if (job.status !== 'error') return res.status(409).json({ error: '仅失败的任务可重试' })
        store.write({
            ...job,
            status: 'queued',
            error: null,
            stages: Object.fromEntries(
                Object.entries(job.stages).map(([name, info]) => [name, info.state === 'error' ? { state: 'pending' } : info])
            ) as typeof job.stages,
        })
        orchestrator.queue(job.id)
        res.json({ ok: true })
    })

    router.post('/:id/mobile-video', async (req, res) => {
        const job = store.read(req.params.id)
        if (!job) return res.status(404).json({ error: '任务不存在' })
        if (job.status !== 'ready') return res.status(409).json({ error: '请等待视频与字幕完成' })
        try {
            await prepareMobileVideo(job.id, store.jobDir(job.id), store.storage, job.duration)
            store.storage.touch(job.id)
            res.json({ url: `/media/${job.id}/mobile-zh.mp4?v=${job.updatedAt}-${MOBILE_LAYOUT_VERSION}` })
        } catch (err) {
            res.status(500).json({ error: err instanceof Error ? err.message : '生成内嵌字幕视频失败' })
        }
    })

    router.delete('/:id', (req, res) => {
        const job = store.read(req.params.id)
        if (!job) return res.status(404).json({ error: '任务不存在' })
        orchestrator.cancel(job.id)
        store.delete(job.id)
        res.json({ ok: true })
    })

    /** 字幕文本(点击跳转用):从 segments.json + translated.json 生成双语条目 */
    router.get('/:id/transcript', (req, res) => {
        const job = store.read(req.params.id)
        if (!job) return res.status(404).json({ error: '任务不存在' })
        const segmentsPath = path.join(store.jobDir(job.id), 'segments.json')
        const translatedPath = path.join(store.jobDir(job.id), 'translated.json')
        if (!fs.existsSync(segmentsPath) || !fs.existsSync(translatedPath)) {
            return res.status(404).json({ error: '字幕尚未生成' })
        }
        const segments = JSON.parse(fs.readFileSync(segmentsPath, 'utf-8')).segments as Segment[]
        const translations = JSON.parse(fs.readFileSync(translatedPath, 'utf-8')) as Record<string, string>
        res.json({ entries: buildEntries(segments, translations) })
    })

    router.get('/:id/events', (req, res) => {
        const job = store.read(req.params.id)
        if (!job) return res.status(404).json({ error: '任务不存在' })
        res.writeHead(200, {
            'Content-Type': 'text/event-stream; charset=utf-8',
            'Cache-Control': 'no-cache',
            Connection: 'keep-alive',
            'X-Accel-Buffering': 'no',
        })
        res.write('retry: 3000\n\n')
        // 连接即发全量快照,漏掉的事件由快照兜底
        res.write(`event: status\ndata: ${JSON.stringify({ type: 'status', job })}\n\n`)
        const unsubscribe = hub.subscribe(job.id, res)
        const heartbeat = setInterval(() => {
            try {
                res.write(':ping\n\n')
            } catch {
                // 连接已断开
            }
        }, 25_000)
        const cleanup = () => {
            clearInterval(heartbeat)
            unsubscribe()
        }
        res.on('close', cleanup)
        req.on('close', cleanup)
    })

    return router
}
