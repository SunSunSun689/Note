export type StageName = 'meta' | 'video' | 'subs' | 'transcribe' | 'translate' | 'vtt'

export type StageState = 'pending' | 'running' | 'done' | 'skipped' | 'error'

export type JobStatus = 'queued' | 'running' | 'ready' | 'error'

export interface StageInfo {
    state: StageState
    progress?: number
    detail?: string
}

export interface JobError {
    stage: StageName
    message: string
}

export interface LogEntry {
    ts: number
    message: string
}

export interface Job {
    estimatedVideoBytes?: number
    id: string
    url: string
    title: string
    duration: number
    thumbnailUrl: string
    status: JobStatus
    error: JobError | null
    createdAt: number
    updatedAt: number
    stages: Record<StageName, StageInfo>
    subtitleSource: 'youtube' | 'whisper' | ''
    logs: LogEntry[]
}

export interface Segment {
    start: number
    end: number
    text: string
}

export interface Config {
    provider: {
        baseURL: string
        apiKey: string
        model: string
        temperature: number
    }
    glossary: Record<string, string>
    chunkTokens: number
    translateConcurrency: number
    videoQuality: number
    whisper: {
        model: string
        device: string
        computeType: string
        language: string
    }
    ytdlpPath: string
    cookiesFile: string
    /** 访问 YouTube 的代理(如 socks5://127.0.0.1:1080),留空直连 */
    proxy: string
    keepDays: number
    maxJobDurationSec: number
    accessToken: string
}

export type SseEvent =
    | { type: 'status'; job: Job }
    | { type: 'stage'; stage: StageName; state: StageState; progress?: number; detail?: string }
    | { type: 'log'; ts: number; message: string }
    | { type: 'done' }
    | { type: 'error'; stage: StageName; message: string }
