import { spawn, type ChildProcess } from 'node:child_process'
import readline from 'node:readline'

export interface SpawnResult {
    code: number | null
    stdout: string
    stderr: string
    timedOut: boolean
}

export interface SpawnOptions {
    jobId?: string
    onStdoutLine?: (line: string) => void
    onStderrLine?: (line: string) => void
    timeoutSec?: number
    cwd?: string
    env?: NodeJS.ProcessEnv
}

/** 按任务 ID 登记子进程,便于取消任务时整组杀掉(yt-dlp 会再拉起 ffmpeg) */
const registry = new Map<string, Set<ChildProcess>>()

export function registerProc(jobId: string, child: ChildProcess): void {
    if (!registry.has(jobId)) registry.set(jobId, new Set())
    registry.get(jobId)!.add(child)
    child.once('exit', () => {
        registry.get(jobId)?.delete(child)
        if (registry.get(jobId)?.size === 0) registry.delete(jobId)
    })
}

export function killJobProcs(jobId: string): void {
    const set = registry.get(jobId)
    if (!set) return
    for (const child of set) {
        try {
            // detached 模式下子进程自成进程组,负 pid 杀掉整棵树(含 ffmpeg)
            if (child.pid) process.kill(-child.pid, 'SIGKILL')
        } catch {
            // 已退出
        }
    }
    set.clear()
    registry.delete(jobId)
}

export function killAllProcs(): void {
    for (const jobId of [...registry.keys()]) killJobProcs(jobId)
}

export function runProcess(cmd: string, args: string[], options: SpawnOptions = {}): Promise<SpawnResult> {
    return new Promise((resolve, reject) => {
        let child: ChildProcess
        try {
            child = spawn(cmd, args, {
                cwd: options.cwd,
                env: { ...process.env, ...options.env },
                detached: true,
                stdio: ['ignore', 'pipe', 'pipe'],
            })
        } catch (e) {
            reject(e instanceof Error ? e : new Error(String(e)))
            return
        }

        if (options.jobId) registerProc(options.jobId, child)

        let stdout = ''
        let stderr = ''
        let timedOut = false
        let settled = false

        const rlOut = readline.createInterface({ input: child.stdout! })
        const rlErr = readline.createInterface({ input: child.stderr! })
        rlOut.on('line', (line) => {
            stdout += line + '\n'
            options.onStdoutLine?.(line)
        })
        rlErr.on('line', (line) => {
            stderr += line + '\n'
            options.onStderrLine?.(line)
        })

        const timer = options.timeoutSec
            ? setTimeout(() => {
                  timedOut = true
                  try {
                      if (child.pid) process.kill(-child.pid, 'SIGKILL')
                  } catch {
                      // 已退出
                  }
              }, options.timeoutSec * 1000)
            : undefined

        child.on('error', (e) => {
            if (settled) return
            settled = true
            if (timer) clearTimeout(timer)
            reject(e)
        })

        child.on('close', (code) => {
            if (settled) return
            settled = true
            if (timer) clearTimeout(timer)
            resolve({ code, stdout, stderr, timedOut })
        })
    })
}

export async function commandExists(cmd: string): Promise<boolean> {
    try {
        await runProcess(cmd, ['--version'], { timeoutSec: 15 })
        return true
    } catch {
        return false
    }
}
