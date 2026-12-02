import { useEffect, useState, type RefObject } from 'react'
import { api } from '../api'

interface Caption {
    start: number
    end: number
    en: string
    zh: string
}

export type TrackMode = 'bilingual' | 'zh' | 'en' | 'off'

function captionAt(entries: Caption[], time: number) {
    let low = 0
    let high = entries.length
    while (low < high) {
        const mid = Math.floor((low + high) / 2)
        if (entries[mid].start <= time) low = mid + 1
        else high = mid
    }
    const entry = entries[low - 1]
    return entry && time < entry.end ? entry : null
}

export default function VideoCaptions({
    id,
    mode,
    videoRef,
}: {
    id: string
    mode: TrackMode
    videoRef: RefObject<HTMLVideoElement>
}) {
    const [entries, setEntries] = useState<Caption[]>([])
    const [current, setCurrent] = useState<Caption | null>(null)
    const [failed, setFailed] = useState(false)
    const [attempt, setAttempt] = useState(0)

    useEffect(() => {
        const controller = new AbortController()
        setFailed(false)
        api<{ entries: Caption[] }>(`/api/jobs/${id}/transcript`, { signal: controller.signal })
            .then((result) => {
                if (!controller.signal.aborted) setEntries(result.entries)
            })
            .catch(() => {
                if (!controller.signal.aborted) setFailed(true)
            })
        return () => controller.abort()
    }, [id, attempt])

    useEffect(() => {
        const video = videoRef.current
        if (!video) return
        const sync = () => setCurrent(captionAt(entries, video.currentTime))
        sync()
        const events = ['timeupdate', 'seeked', 'seeking', 'loadedmetadata']
        events.forEach((event) => video.addEventListener(event, sync))
        return () => events.forEach((event) => video.removeEventListener(event, sync))
    }, [entries, videoRef])

    if (mode === 'off') return null
    if (failed)
        return (
            <button className='caption-retry' onClick={() => setAttempt(attempt + 1)}>
                字幕加载失败，点此重试
            </button>
        )
    if (!current) return null
    const text = mode === 'en' ? current.en : current.zh || current.en
    return (
        <div className='video-caption'>
            <span>{text}</span>
            {mode === 'bilingual' && current.zh && <small>{current.en}</small>}
        </div>
    )
}
