export default function ProgressBar({ progress, detail }: { progress: number; detail?: string }) {
    const pct = Math.min(100, Math.max(0, Math.round((progress || 0) * 100)))
    return (
        <div className="progress">
            <div className="progress-track">
                <div className="progress-fill" style={{ width: `${pct}%` }} />
            </div>
            {detail && <span className="progress-detail">{detail}</span>}
        </div>
    )
}
