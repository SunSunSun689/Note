import express from 'express'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { once } from 'node:events'
import { expect, it, vi } from 'vitest'
import { jobsRouter } from '../../routes/jobs.js'
import { JobStore } from '../../services/jobStore.js'
import type { Orchestrator } from '../../services/orchestrator.js'
import { SseHub } from '../sseHub.js'

it('复用同一视频，独立解析每次分享的播放位置', async () => {
    const root = mkdtempSync(join(tmpdir(), 'lecture-share-'))
    const store = new JobStore(root)
    const queue = vi.fn()
    const app = express()
    app.use(express.json())
    app.use('/jobs', jobsRouter(store, { queue } as unknown as Orchestrator, new SseHub()))
    const server = app.listen(0, '127.0.0.1')
    try {
        await once(server, 'listening')
        const addr = server.address()
        if (!addr || typeof addr === 'string') throw Error('missing port')
        const post = (url: string) =>
            fetch(`http://127.0.0.1:${addr.port}/jobs`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ url }),
            })
        const [a, b] = await Promise.all([
            post('课程 https://youtu.be/HtSuA80QTyo?t=1m23s'),
            post('https://m.youtube.com/watch?v=HtSuA80QTyo&t=24'),
        ])
        const first = await a.json(),
            second = await b.json()
        expect(second.id).toBe(first.id)
        expect([first.start, second.start]).toEqual([83, 24])
        expect(queue).toHaveBeenCalledTimes(1)
        expect((await post('https://example.org/youtu.be/HtSuA80QTyo')).status).toBe(400)
    } finally {
        server.close()
        rmSync(root, { recursive: true, force: true })
    }
})
