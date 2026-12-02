import { useNavigate } from 'react-router-dom'
import { withToken } from '../api'
import type { Job } from '../types'
import { STAGES, STAGE_LABELS } from '../types'
import ProgressBar from './ProgressBar'
import StatusPill from './StatusPill'

interface Props {
    job: Job
    onDelete: (id: string) => void
    onRetry: (id: string) => void
}

export default function JobCard({ job, onDelete, onRetry }: Props) {
    const navigate = useNavigate()
    const runningStage = STAGES.find((stage) => job.stages[stage].state === 'running')

    return (
        <div className="job-card" onClick={() => navigate(`/watch/${job.id}`)}>
            {job.thumbnailUrl ? (
                <img className="thumb" src={withToken(`/media/${job.id}/thumb.jpg`)} alt="" loading="lazy" />
            ) : (
                <div className="thumb thumb-placeholder">▶</div>
            )}
            <div className="job-info">
                <div className="job-title">{job.title || job.url}</div>
                <div className="job-meta">
                    <StatusPill status={job.status} />
                    {job.subtitleSource === 'whisper' && <span className="badge">Whisper 转写</span>}
                    {job.stages.video.state === 'done' && (
                        <span className="job-size">
                            {job.stages.video.detail?.split(' · ')[1] || ''}
                        </span>
                    )}
                </div>
                {job.status === 'running' && runningStage && (
                    <ProgressBar
                        progress={job.stages[runningStage].progress ?? 0}
                        detail={`${STAGE_LABELS[runningStage]} · ${job.stages[runningStage].detail || ''}`}
                    />
                )}
                {job.status === 'error' && job.error && <div className="job-error">{job.error.message}</div>}
            </div>
            <div className="job-actions" onClick={(e) => e.stopPropagation()}>
                {job.status === 'error' && (
                    <button className="btn-small" onClick={() => onRetry(job.id)}>
                        重试
                    </button>
                )}
                <button className="btn-small danger" onClick={() => onDelete(job.id)}>
                    删除
                </button>
            </div>
        </div>
    )
}
