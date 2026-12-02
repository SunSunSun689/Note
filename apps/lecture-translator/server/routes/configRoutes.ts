import express from 'express'
import type { Config } from '../types.js'
import { maskKey, type ConfigManager } from '../config.js'

const WHISPER_MODELS = new Set([
    'tiny',
    'tiny.en',
    'base',
    'base.en',
    'small',
    'small.en',
    'medium',
    'medium.en',
    'large-v3',
])
const VIDEO_QUALITIES = new Set([360, 480, 720, 1080])

function isObject(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** 合并 PUT 载荷:打码哨兵(含 • 的 apiKey)表示保留原值 */
function applyPatch(current: Config, body: unknown): { config: Config; error?: string } {
    if (!isObject(body)) return { config: current, error: '请求体必须是 JSON 对象' }
    const next: Config = structuredClone(current)

    if (isObject(body.provider)) {
        const provider = body.provider
        if (typeof provider.baseURL === 'string' && provider.baseURL.trim()) next.provider.baseURL = provider.baseURL.trim()
        if (typeof provider.model === 'string' && provider.model.trim()) next.provider.model = provider.model.trim()
        if (typeof provider.apiKey === 'string' && provider.apiKey.trim() && !provider.apiKey.includes('•')) {
            next.provider.apiKey = provider.apiKey.trim()
        }
    }
    if (isObject(body.whisper)) {
        if (typeof body.whisper.model === 'string' && WHISPER_MODELS.has(body.whisper.model)) {
            next.whisper.model = body.whisper.model
        }
    }
    if (typeof body.translateConcurrency === 'number') {
        next.translateConcurrency = Math.min(4, Math.max(1, Math.round(body.translateConcurrency)))
    }
    if (typeof body.videoQuality === 'number' && VIDEO_QUALITIES.has(body.videoQuality)) {
        next.videoQuality = body.videoQuality
    }
    if (typeof body.glossary === 'object' && body.glossary !== null) {
        const glossary: Record<string, string> = {}
        for (const [term, zh] of Object.entries(body.glossary as Record<string, unknown>)) {
            if (term.trim() && typeof zh === 'string' && zh.trim()) glossary[term.trim()] = zh.trim()
        }
        next.glossary = glossary
    }
    if (typeof body.keepDays === 'number') next.keepDays = Math.max(0, Math.round(body.keepDays))
    if (typeof body.accessToken === 'string' && body.accessToken.trim()) {
        next.accessToken = body.accessToken.trim()
    } else if (typeof body.accessToken === 'string' && body.accessToken === '') {
        // 显式清空令牌
        next.accessToken = ''
    }
    if (typeof body.cookiesFile === 'string') next.cookiesFile = body.cookiesFile.trim()
    if (typeof body.proxy === 'string') next.proxy = body.proxy.trim()

    return { config: next }
}

export function configRouter(configManager: ConfigManager): express.Router {
    const router = express.Router()

    router.get('/', (req, res) => {
        const cfg = configManager.current()
        res.setHeader('Cache-Control', 'no-store')
        res.json({
            ...cfg,
            provider: { ...cfg.provider, apiKey: maskKey(cfg.provider.apiKey) },
        })
    })

    router.put('/', (req, res) => {
        const { config, error } = applyPatch(configManager.current(), req.body)
        if (error) return res.status(400).json({ error })
        configManager.save(config)
        res.json({ ok: true })
    })

    return router
}
