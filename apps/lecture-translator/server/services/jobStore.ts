import { StorageBudget } from './storage.js'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { Job, StageName } from '../types.js'
import { killJobProcs } from './proc.js'

export const ALL_STAGES: StageName[] = ['meta', 'video', 'subs', 'transcribe', 'translate', 'vtt']

function newStages(): Job['stages'] {
    return Object.fromEntries(ALL_STAGES.map((name) => [name, { state: 'pending' as const }])) as Job['stages']
}

export class JobStore {
    readonly storage: StorageBudget
    private readonly jobsDir: string

    constructor(dataDir: string) {
        this.jobsDir = path.join(dataDir, 'jobs')
        this.storage = new StorageBudget(this.jobsDir)
        fs.mkdirSync(this.jobsDir, { recursive: true })
    }

    jobDir(id: string): string {
        return path.join(this.jobsDir, id)
    }

    create(url: string): Job {
        const now = Date.now()
        const job: Job = {
            id: crypto.randomUUID(),
            url,
            title: '',
            duration: 0,
            thumbnailUrl: '',
            status: 'queued',
            error: null,
            createdAt: now,
            updatedAt: now,
            stages: newStages(),
            subtitleSource: '',
            logs: [],
        }
        fs.mkdirSync(this.jobDir(job.id), { recursive: true })
        this.write(job)
        return job
    }

    read(id: string): Job | null {
        if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) return null
        const file = path.join(this.jobDir(id), 'meta.json')
        try {
            return JSON.parse(fs.readFileSync(file, 'utf-8')) as Job
        } catch {
            return null
        }
    }

    /** 原子写 meta.json(临时文件 + rename),任务目录被删除时静默跳过 */
    write(job: Job): void {
        job.updatedAt = Date.now()
        const dir = this.jobDir(job.id)
        if (!fs.existsSync(dir)) return
        const tmp = path.join(dir, 'meta.json.tmp')
        fs.writeFileSync(tmp, JSON.stringify(job, null, 2), 'utf-8')
        fs.renameSync(tmp, path.join(dir, 'meta.json'))
    }

    list(): Job[] {
        const jobs: Job[] = []
        for (const entry of fs.readdirSync(this.jobsDir)) {
            const job = this.read(entry)
            if (job) jobs.push(job)
        }
        jobs.sort((a, b) => b.createdAt - a.createdAt)
        return jobs
    }

    delete(id: string): void {
        killJobProcs(id)
        fs.rmSync(this.jobDir(id), { recursive: true, force: true })
    }

    /** 开机恢复:返回需要重新入队的任务 */
    recoveryScan(): Job[] {
        return this.list().filter((job) => job.status === 'queued' || job.status === 'running')
    }

    /** 清理 keepDays 之前的已完成任务,返回清理数量(keepDays <= 0 表示永久保留) */
    cleanupOld(keepDays: number): number {
        if (keepDays <= 0) return 0
        const deadline = Date.now() - keepDays * 24 * 3600 * 1000
        let removed = 0
        for (const job of this.list()) {
            if (job.status !== 'ready' || job.createdAt > deadline) continue
            try {
                this.delete(job.id)
                removed++
            } catch {
                // 单个任务清理失败不影响其他
            }
        }
        return removed
    }
}
