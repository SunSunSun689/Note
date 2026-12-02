import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../api'

interface StorageReport {
    used: number
    quota: number
    diskFree: number
    reserve: number
    jobs: { id: string; title: string; source: number; cache: number }[]
}

function size(bytes: number) {
    return (bytes / 1024 ** 3).toFixed(2) + ' GiB'
}

export default function StorageUsage() {
    const [report, setReport] = useState<StorageReport>()
    const [error, setError] = useState('')
    useEffect(() => {
        const refresh = () =>
            api<StorageReport>('/api/storage')
                .then((value) => {
                    setReport(value)
                    setError('')
                })
                .catch(() => setError('暂时无法读取存储用量'))
        refresh()
        const timer = setInterval(refresh, 15_000)
        return () => clearInterval(timer)
    }, [])
    return (
        <section>
            <h2 className='section-title'>任务存储</h2>
            {error && <p>{error}</p>}
            {report && (
                <>
                    <p>
                        已用 {size(report.used)} / {size(report.quota)}，磁盘剩余 {size(report.diskFree)}，系统保留{' '}
                        {size(report.reserve)}。
                    </p>
                    <p className='form-hint'>
                        空间不足时优先清理临时文件和最久未播放的字幕版缓存。以下按原视频大小排列，可在首页删除不再需要的任务。
                    </p>
                    <ul>
                        {report.jobs
                            .filter((job) => job.source > 0)
                            .map((job) => (
                                <li key={job.id}>
                                    <Link to={'/watch/' + job.id}>{job.title}</Link> · 原片 {size(job.source)} · 缓存{' '}
                                    {size(job.cache)}
                                </li>
                            ))}
                    </ul>
                </>
            )}
        </section>
    )
}
