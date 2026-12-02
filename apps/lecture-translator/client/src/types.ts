export type StageName = 'meta' | 'video' | 'subs' | 'transcribe' | 'translate' | 'vtt'

export type StageState = 'pending' | 'running' | 'done' | 'skipped' | 'error'

export type JobStatus = 'queued' | 'running' | 'ready' | 'error'

export interface StageInfo {
    state: StageState
    progress?: number
    detail?: string
}

export interface Job {
    id: string
    url: string
    title: string
    duration: number
    thumbnailUrl: string
    status: JobStatus
    error: { stage: StageName; message: string } | null
    createdAt: number
    updatedAt: number
    stages: Record<StageName, StageInfo>
    subtitleSource: 'youtube' | 'whisper' | ''
    logs: { ts: number; message: string }[]
}

export const STAGE_LABELS: Record<StageName, string> = {
    meta: '获取信息',
    video: '下载视频',
    subs: '获取字幕',
    transcribe: 'Whisper 转写',
    translate: '翻译字幕',
    vtt: '生成字幕',
}

export const STAGES = Object.keys(STAGE_LABELS) as StageName[]
