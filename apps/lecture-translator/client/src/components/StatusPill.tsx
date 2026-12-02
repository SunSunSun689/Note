import type { JobStatus } from '../types'

const LABELS: Record<JobStatus, string> = {
    queued: '排队中',
    running: '处理中',
    ready: '可观看',
    error: '失败',
}

export default function StatusPill({ status }: { status: JobStatus }) {
    return <span className={`status-pill status-${status}`}>{LABELS[status]}</span>
}
