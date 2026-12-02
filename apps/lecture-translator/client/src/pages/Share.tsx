import { useEffect, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { openVideo } from '../api'

export default function Share() {
    const [query] = useSearchParams()
    const text = query.get('text') || query.get('url') || ''
    const navigate = useNavigate()
    const [error, setError] = useState('')
    useEffect(() => {
        let active = true
        if (text) {
            openVideo(text)
                .then((path) => {
                    if (active) navigate(path, { replace: true })
                })
                .catch((err) => {
                    if (active) setError(err instanceof Error ? err.message : '打开视频失败')
                })
        }
        return () => {
            active = false
        }
    }, [text, navigate])
    if (!text || error) {
        return (
            <div role='alert'>
                <p>{error || '没有收到 YouTube 视频链接'}</p>
                <Link to='/'>手动粘贴链接</Link>
            </div>
        )
    }
    return <p role='status'>正在打开专注观看…</p>
}
