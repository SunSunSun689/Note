import type { Response } from 'express'
import type { SseEvent } from '../types.js'

/** 按任务 ID 维护 SSE 订阅者集合,向每个连接写事件 */
export class SseHub {
    private clients = new Map<string, Set<Response>>()

    subscribe(jobId: string, res: Response): () => void {
        if (!this.clients.has(jobId)) this.clients.set(jobId, new Set())
        this.clients.get(jobId)!.add(res)
        return () => {
            const set = this.clients.get(jobId)
            if (!set) return
            set.delete(res)
            if (set.size === 0) this.clients.delete(jobId)
        }
    }

    publish(jobId: string, event: SseEvent): void {
        const payload = `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`
        const set = this.clients.get(jobId)
        if (!set) return
        for (const res of set) {
            try {
                res.write(payload)
            } catch {
                // 连接已断开,close 事件会负责清理
            }
        }
    }
}
