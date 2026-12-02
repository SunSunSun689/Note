import fs from 'node:fs'
import path from 'node:path'
import express from 'express'
import type { JobStore } from '../services/jobStore.js'

const ALLOWED_FILES = new Set(['mobile-zh.mp4', 'video.mp4', 'en.vtt', 'zh.vtt', 'bilingual.vtt', 'thumb.jpg'])

const CONTENT_TYPES: Record<string, string> = {
    'mobile-zh.mp4': 'video/mp4',
    'video.mp4': 'video/mp4',
    'en.vtt': 'text/vtt; charset=utf-8',
    'zh.vtt': 'text/vtt; charset=utf-8',
    'bilingual.vtt': 'text/vtt; charset=utf-8',
    'thumb.jpg': 'image/jpeg',
}

/**
 * 视频/VTT/缩略图流式服务。res.sendFile 自带 RFC 7233 Range 支持,
 * 手机拖进度条依赖 206 Partial Content。
 */
export function mediaRouter(store: JobStore): express.Router {
    const router = express.Router()

    router.get('/:id/:file', (req, res, next) => {
        const file = req.params.file
        if (!ALLOWED_FILES.has(file)) return res.status(404).end()
        const job = store.read(req.params.id)
        if (!job) return res.status(404).end()
        const filePath = path.join(store.jobDir(job.id), file)
        if (!fs.existsSync(filePath)) return res.status(404).end()
        if (file === 'mobile-zh.mp4' || file === 'video.mp4') {
            const release = store.storage.playing(job.id)
            res.once('close', release)
        }
        res.setHeader('Cache-Control', 'private, max-age=3600')
        res.setHeader('Content-Type', CONTENT_TYPES[file])
        res.sendFile(filePath, (err) => {
            if (err && !res.headersSent) next(err)
        })
    })

    return router
}
