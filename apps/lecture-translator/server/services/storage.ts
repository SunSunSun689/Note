import fs from 'node:fs'
import path from 'node:path'

const MiB = 1024 ** 2
const GiB = 1024 ** 3
const WRITE_MARGIN = 64 * MiB
const defaultLimits = { quota: 6 * GiB, reserve: 15 * GiB }

function directoryBytes(dir: string): number {
    let total = 0
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const file = path.join(dir, entry.name)
        if (entry.isDirectory()) total += directoryBytes(file)
        if (entry.isFile()) total += fs.statSync(file, { throwIfNoEntry: false })?.size ?? 0
    }
    return total
}

function freeSpace(dir: string): number {
    const stat = fs.statfsSync(dir)
    return stat.bavail * stat.bsize
}

export function mobileEstimate(sourceBytes: number, duration: number): number {
    // CRF 输出取决于画面复杂度，低码率源也要为重编码和 AAC 留空间。
    return Math.ceil(Math.max(sourceBytes * 1.6, duration * 150_000))
}

export class StorageBudget {
    private lane = Promise.resolve()
    private active = ''
    private readonly readers = new Map<string, number>()
    private readonly recent = new Map<string, number>()

    constructor(
        readonly root: string,
        private limits = defaultLimits,
        private free = freeSpace
    ) {}

    exclusive<T>(id: string, action: () => Promise<T>): Promise<T> {
        const task = this.lane.then(async () => {
            this.active = id
            try {
                return await action()
            } finally {
                this.active = ''
            }
        })
        this.lane = task.then(
            () => {},
            () => {}
        )
        return task
    }

    touch(id: string) {
        this.recent.set(id, Date.now())
        const file = path.join(this.root, id, 'mobile-zh.mp4')
        const stat = fs.statSync(file, { throwIfNoEntry: false })
        if (stat) fs.utimesSync(file, new Date(), stat.mtime)
    }
    playing(id: string): () => void {
        this.touch(id)
        this.readers.set(id, (this.readers.get(id) ?? 0) + 1)
        return () => {
            this.recent.set(id, Date.now())
            const remaining = (this.readers.get(id) ?? 1) - 1
            if (remaining) this.readers.set(id, remaining)
            else this.readers.delete(id)
        }
    }

    report() {
        const jobs = fs
            .readdirSync(this.root, { withFileTypes: true })
            .filter((entry) => entry.isDirectory())
            .map((entry) => {
                const dir = path.join(this.root, entry.name)
                const metaPath = path.join(dir, 'meta.json')
                let meta: { title?: string; status?: string } = {}
                try {
                    meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'))
                } catch {
                    /* 仍统计遗留文件 */
                }
                const cache = fs.statSync(path.join(dir, 'mobile-zh.mp4'), { throwIfNoEntry: false })
                return {
                    id: entry.name,
                    title: meta.title || entry.name,
                    status: meta.status,
                    bytes: directoryBytes(dir),
                    source: fs.statSync(path.join(dir, 'video.mp4'), { throwIfNoEntry: false })?.size ?? 0,
                    cache: cache?.size ?? 0,
                    lastAccess: this.recent.get(entry.name) ?? cache?.atimeMs ?? 0,
                }
            })
            .sort((a, b) => b.source - a.source)
        let used = jobs.reduce((sum, job) => sum + job.bytes, 0)
        for (const entry of fs.readdirSync(this.root, { withFileTypes: true })) {
            if (entry.isFile())
                used += fs.statSync(path.join(this.root, entry.name), { throwIfNoEntry: false })?.size ?? 0
        }
        const diskFree = this.free(this.root)
        return {
            ...this.limits,
            used,
            diskFree,
            available: Math.min(this.limits.quota - used, diskFree - this.limits.reserve),
            jobs,
        }
    }

    clearTemporary(dir: string) {
        for (const name of fs.readdirSync(dir)) {
            if (
                name === 'download.pending' ||
                name.startsWith('subs.pending-') ||
                name === 'mobile-zh.pending.mp4' ||
                name === 'mobile-zh.pending.ass' ||
                /^(video|audio)\..+\.(part|ytdl)$/.test(name)
            )
                fs.rmSync(path.join(dir, name), { recursive: true, force: true })
        }
    }

    ensure(additional = 0, protect = '') {
        const needed = Math.ceil(additional) + WRITE_MARGIN
        let state = this.report()
        if (state.available >= needed) return
        // 只移除已知可再生成的临时文件；字幕、翻译检查点、原片始终保留。
        for (const job of state.jobs) {
            if (job.id === this.active || !['error', 'ready'].includes(job.status ?? '')) continue
            const dir = path.join(this.root, job.id)
            this.clearTemporary(dir)
        }
        state = this.report()
        const candidates = state.jobs.filter(
            (job) =>
                job.status === 'ready' &&
                job.cache &&
                job.id !== protect &&
                job.id !== this.active &&
                !this.readers.has(job.id) &&
                Date.now() - (this.recent.get(job.id) ?? 0) > 60_000
        )
        for (const job of candidates.sort((a, b) => a.lastAccess - b.lastAccess)) {
            if (state.available >= needed) break
            fs.rmSync(path.join(this.root, job.id, 'mobile-zh.mp4'), { force: true })
            state = this.report()
        }
        if (state.available < needed) {
            const missing = Math.ceil((needed - state.available) / MiB)
            throw new Error(
                `存储空间不足，还差约 ${missing} MiB（任务上限 6 GiB，系统保留 15 GiB）。在设置页查看大文件，腾出空间后重试，已保存的译文可继续使用。`
            )
        }
    }

    // 子进程可能在两次进度事件之间持续写盘；独立检查不依赖下载器报告进度。
    monitor(cancel: (error: Error) => void) {
        const timer = setInterval(() => {
            try {
                this.ensure()
            } catch (err) {
                clearInterval(timer)
                cancel(err instanceof Error ? err : new Error(String(err)))
            }
        }, 1000)
        return () => clearInterval(timer)
    }
}
