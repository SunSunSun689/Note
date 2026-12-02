import fs from 'node:fs'
import path from 'node:path'
import express from 'express'
import { APP_ROOT, ConfigManager } from './config.js'
import { makeAuth } from './lib/auth.js'
import { SseHub } from './lib/sseHub.js'
import { JobStore } from './services/jobStore.js'
import { Orchestrator } from './services/orchestrator.js'
import { checkYtdlpVersion, getYtdlpVersion, resolveYtdlp } from './services/ytdlp.js'
import { commandExists, killAllProcs } from './services/proc.js'
import { jobsRouter } from './routes/jobs.js'
import { mediaRouter } from './routes/media.js'
import { configRouter } from './routes/configRoutes.js'

async function main(): Promise<void> {
    const configManager = new ConfigManager()
    const cfg = configManager.current()

    // ---- 启动门禁:yt-dlp 版本过旧时拒绝启动(老版本解析不了 YouTube 新版页面)----
    const ytdlpPath = resolveYtdlp(cfg)
    let version = ''
    try {
        version = await getYtdlpVersion(cfg)
    } catch (e) {
        console.error(`找不到可用的 yt-dlp(${ytdlpPath}):`, e instanceof Error ? e.message : e)
        console.error('请安装: python3 -m pip install --user -U yt-dlp')
        process.exit(1)
    }
    const check = checkYtdlpVersion(version)
    if (!check.ok) {
        console.error(check.message)
        process.exit(1)
    }
    console.log(`yt-dlp ${version} ✓`)

    if (!(await commandExists('ffmpeg'))) {
        console.warn('警告: 未找到 ffmpeg,高清视频合并将失败(仅能下载单文件 mp4)')
    }

    // ---- 存储与编排 ----
    const store = new JobStore(configManager.dataDir)
    const hub = new SseHub()
    const orchestrator = new Orchestrator(store, hub, configManager)

    const recovered = store.recoveryScan()
    for (const job of recovered) orchestrator.queue(job.id)
    if (recovered.length > 0) console.log(`已恢复 ${recovered.length} 个未完成任务`)
    const removed = store.cleanupOld(cfg.keepDays)
    if (removed > 0) console.log(`已按保留策略清理 ${removed} 个过期任务`)

    const maintainStorage = () => {
        try {
            store.storage.ensure()
        } catch (err) {
            console.warn('存储维护:', err instanceof Error ? err.message : err)
        }
    }
    maintainStorage()
    setInterval(maintainStorage, 15 * 60_000).unref()

    // ---- HTTP 服务 ----
    const app = express()
    app.disable('x-powered-by')
    app.use(express.json({ limit: '1mb' }))

    const auth = makeAuth(configManager)
    app.use('/api', auth)
    app.use('/media', auth)
    app.get('/api/storage', (_req, res) => res.json(store.storage.report()))
    app.use('/api/jobs', jobsRouter(store, orchestrator, hub))
    app.use('/api/config', configRouter(configManager))
    app.use('/media', mediaRouter(store))

    const clientDist = path.join(APP_ROOT, 'client', 'dist')
    if (fs.existsSync(path.join(clientDist, 'index.html'))) {
        app.get('/downloads/focus-share.apk', (_req, res) => {
            const apk = path.join(clientDist, 'downloads', 'focus-share.apk')
            if (!fs.existsSync(apk)) return res.sendStatus(404)
            res.download(apk, 'focus-share.apk')
        })
        app.use(express.static(clientDist))
        app.get('*', (req, res, next) => {
            if (req.path.startsWith('/api') || req.path.startsWith('/media')) return next()
            res.sendFile(path.join(clientDist, 'index.html'))
        })
    } else {
        console.warn('client/dist 不存在,仅提供 API(先运行 pnpm build 构建前端)')
    }

    const port = Number(process.env.PORT || 8931)
    const host = process.env.HOST || '0.0.0.0'
    const server = app.listen(port, host, () => {
        const address = server.address()
        console.log(`NextAI 课程同传已启动: http://${host}:${typeof address === 'object' && address ? address.port : port}`)
        if (!cfg.accessToken) {
            console.warn('提示: 未设置访问令牌,局域网内任何设备均可访问本服务(可在设置页配置)')
        }
    })

    const shutdown = () => {
        console.log('正在停止,清理子进程…')
        killAllProcs()
        process.exit(0)
    }
    process.on('SIGINT', shutdown)
    process.on('SIGTERM', shutdown)
}

main().catch((e) => {
    console.error('启动失败:', e)
    process.exit(1)
})
