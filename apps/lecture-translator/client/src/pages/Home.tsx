import { FormEvent, useCallback, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api, openVideo } from '../api'
import type { Job } from '../types'
import JobCard from '../components/JobCard'

export default function Home() {
    const [url, setUrl] = useState('')
    const [jobs, setJobs] = useState<Job[]>([])
    const [submitting, setSubmitting] = useState(false)
    const [error, setError] = useState('')
    const navigate = useNavigate()

    const refresh = useCallback(async () => {
        try {
            setJobs(await api<Job[]>('/api/jobs'))
        } catch {
            // 网络抖动时保留旧列表
        }
    }, [])

    useEffect(() => {
        refresh()
        const timer = setInterval(refresh, 3000)
        const onFocus = () => refresh()
        window.addEventListener('focus', onFocus)
        return () => {
            clearInterval(timer)
            window.removeEventListener('focus', onFocus)
        }
    }, [refresh])

    const submit = async (e: FormEvent) => {
        e.preventDefault()
        if (!url.trim()) return
        setSubmitting(true)
        setError('')
        try {
            navigate(await openVideo(url))
        } catch (err) {
            setError(err instanceof Error ? err.message : '提交失败')
        } finally {
            setSubmitting(false)
        }
    }

    const remove = async (id: string) => {
        if (!window.confirm('确定删除该任务?本地视频文件也会一并删除。')) return
        try {
            await api(`/api/jobs/${id}`, { method: 'DELETE' })
            refresh()
        } catch (err) {
            setError(err instanceof Error ? err.message : '删除失败')
        }
    }

    const retry = async (id: string) => {
        try {
            await api(`/api/jobs/${id}/retry`, { method: 'POST' })
            refresh()
        } catch (err) {
            setError(err instanceof Error ? err.message : '重试失败')
        }
    }

    return (
        <div>
            <form className="url-form" onSubmit={submit}>
                <input
                    className="url-input"
                    type="text"
                    inputMode="url"
                    value={url}
                    onChange={(e) => setUrl(e.target.value)}
                    placeholder="粘贴 YouTube 视频链接(如 MIT OCW 课程)…"
                    autoFocus
                />
                <button className="btn-primary" disabled={submitting || !url.trim()}>
                    {submitting ? '提交中…' : '开始翻译'}
                </button>
            </form>
            {error && <div className="error-banner">{error}</div>}
            <div className="job-list">
                {jobs.map((job) => (
                    <JobCard key={job.id} job={job} onDelete={remove} onRetry={retry} />
                ))}
                {jobs.length === 0 && (
                    <div className="empty">
                        <p>还没有任务。</p>
                        <p className="empty-hint">
                            粘贴课程链接后,本机会自动抓取英文字幕并翻译成中文,生成完成后即可在手机/平板浏览器上双语观看。
                        </p>
                    </div>
                )}
            </div>
        </div>
    )
}
