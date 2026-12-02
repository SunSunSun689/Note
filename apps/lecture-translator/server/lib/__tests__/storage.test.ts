import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { StorageBudget } from '../../services/storage.js'
import { JobStore } from '../../services/jobStore.js'
import { Orchestrator } from '../../services/orchestrator.js'
import { ConfigManager, defaultConfig } from '../../config.js'
import { SseHub } from '../sseHub.js'
import { translateSegments } from '../../services/translator.js'

const MiB = 1024 ** 2
let dir: string
beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lecture-space-'))
})
afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    fs.rmSync(dir, { recursive: true, force: true })
})

function fixture(id: string, status: string, name: string, size: number) {
    const folder = path.join(dir, id)
    fs.mkdirSync(folder, { recursive: true })
    fs.writeFileSync(path.join(folder, 'meta.json'), JSON.stringify({ status, title: id }))
    const file = path.join(folder, name)
    fs.writeFileSync(file, '')
    fs.truncateSync(file, size)
    return file
}

it('先回收失败临时文件，再按最近观看时间清理缓存，保留原片和译文', () => {
    const budget = new StorageBudget(dir, { quota: 100 * MiB, reserve: 10 * MiB }, () => 500 * MiB)
    const tmp = fixture('failed', 'error', 'video.mp4.part', 12 * MiB)
    const older = fixture('old', 'ready', 'mobile-zh.mp4', 20 * MiB)
    const newer = fixture('new', 'ready', 'mobile-zh.mp4', 20 * MiB)
    const source = fixture('old', 'ready', 'video.mp4', 8 * MiB)
    const translations = fixture('old', 'ready', 'translated.json', 64)
    fs.utimesSync(older, 1, 1)
    budget.ensure()
    expect([tmp, older].map(fs.existsSync)).toEqual([false, false])
    expect([newer, source, translations].every(fs.existsSync)).toBe(true)
})

it('磁盘跌破保底时中止活动写入；正播缓存不清理', () => {
    let free = 200 * MiB
    const budget = new StorageBudget(dir, { quota: 200 * MiB, reserve: 100 * MiB }, () => free)
    const cache = fixture('watch', 'ready', 'mobile-zh.mp4', 100)
    const release = budget.playing('watch')
    vi.useFakeTimers()
    const stop = vi.fn()
    const end = budget.monitor(stop)
    free = 90 * MiB
    vi.advanceTimersByTime(1000)
    expect(stop.mock.calls[0][0].message).toContain('还差约 74 MiB')
    expect(fs.existsSync(cache)).toBe(true)
    end()
    release()
})

it('队列中的另一视频必须等当前写入退出，出错后也释放队列', async () => {
    const budget = new StorageBudget(dir)
    const calls: string[] = []
    let finish!: () => void
    const first = budget.exclusive('a', async () => {
        calls.push('download')
        await new Promise<void>((resolve) => {
            finish = resolve
        })
        throw Error('space')
    })
    const second = budget.exclusive('b', async () => {
        calls.push('compress')
    })
    await Promise.resolve()
    expect(calls).toEqual(['download'])
    finish()
    await expect(first).rejects.toThrow('space')
    await second
    expect(calls).toEqual(['download', 'compress'])
})

it('整条视频的峰值超额时在调用供应商前报出缺口', async () => {
    const store = new JobStore(dir)
    const job = store.create('https://youtu.be/HtSuA80QTyo')
    store.write({ ...job, title: '已获取元数据', duration: 3600, estimatedVideoBytes: 5 * 1024 ** 3 })
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    const runner = new Orchestrator(store, new SseHub(), new ConfigManager())
    runner.queue(job.id)
    await vi.waitFor(() => expect(store.read(job.id)?.error?.message).toContain('还差约'))
    expect(fetch).not.toHaveBeenCalled()
})

it('检查点保存后空间不足，腾出空间续跑只请求剩余行', async () => {
    const cfg = defaultConfig()
    cfg.provider.apiKey = 'fixture'
    cfg.chunkTokens = 500
    cfg.translateConcurrency = 1
    const segments = [0, 1].map((i) => ({ start: i, end: i + 1, text: ' example'.repeat(520) }))
    const calls: string[] = []
    vi.stubGlobal('fetch', async (_url: string, args: RequestInit) => {
        const prompt = JSON.parse(String(args.body)).messages.at(-1).content as string
        const id = /^(\d+)\|/m.exec(prompt)![1]
        calls.push(id)
        return Response.json({ choices: [{ message: { content: JSON.stringify({ [id]: '译文' }) } }] })
    })
    const budget = new StorageBudget(dir, { quota: 500 * MiB, reserve: 100 * MiB }, () => free)
    let free = 500 * MiB
    const run = () =>
        translateSegments(
            cfg,
            segments,
            'fixture',
            dir,
            (done) => {
                if (calls.length === 1 && done === 1 && interrupt) free = 5 * MiB
            },
            vi.fn(),
            new AbortController().signal,
            () => budget.ensure()
        )
    let interrupt = true
    await expect(run()).rejects.toThrow('空间不足')
    expect(JSON.parse(fs.readFileSync(path.join(dir, 'translated.json'), 'utf8'))).toEqual({ 0: '译文' })
    interrupt = false
    free = 500 * MiB
    await run()
    expect(calls).toEqual(['0', '1'])
})
