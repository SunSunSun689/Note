import crypto from 'node:crypto'
import type { NextFunction, Request, Response } from 'express'
import type { ConfigManager } from '../config.js'

function safeEqual(a: string, b: string): boolean {
    const ha = crypto.createHash('sha256').update(a).digest()
    const hb = crypto.createHash('sha256').update(b).digest()
    return crypto.timingSafeEqual(ha, hb)
}

export function extractToken(req: Request): string | undefined {
    const header = req.headers.authorization
    if (header && header.startsWith('Bearer ')) return header.slice(7)
    const query = req.query.token
    if (typeof query === 'string' && query) return query
    return undefined
}

/** 访问令牌留空 = 开放局域网;设置后 API/媒体/SSE 均需携带令牌 */
export function makeAuth(configManager: ConfigManager) {
    return (req: Request, res: Response, next: NextFunction) => {
        const token = configManager.current().accessToken
        if (!token) return next()
        const given = extractToken(req)
        if (given && safeEqual(given, token)) return next()
        res.status(401).json({ error: '需要访问令牌(在设置页配置),或令牌无效' })
    }
}
