import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { api, withToken } from '../api'
import { connectJobEvents } from '../events'
import type { Job } from '../types'
import { STAGES, STAGE_LABELS } from '../types'
import ProgressBar from '../components/ProgressBar'
import Spinner from '../components/Spinner'

import VideoCaptions, { type TrackMode } from '../components/VideoCaptions'

const TRACK_LABELS: Record<TrackMode, string> = {
    bilingual: '双语',
    zh: '中文',
    en: 'English',
    off: '关',
}

export default function Watch() {
    const { id = '' } = useParams<{ id: string }>()
    const [query] = useSearchParams()
    const start = Number(query.get('t')) || 0
    const [job, setJob] = useState<Job | null>(null)
    const [trackMode, setTrackMode] = useState<TrackMode>('zh')
    const [position, setPosition] = useState(start)
    const [lastLog, setLastLog] = useState('')
    const videoRef = useRef<HTMLVideoElement>(null)
    const playerRef = useRef<HTMLDivElement>(null)
    const [overlay, setOverlay] = useState(
        () =>
            /Android/i.test(navigator.userAgent) ||
            (navigator as Navigator & { userAgentData?: { platform: string } }).userAgentData?.platform === 'Android'
    )
    const [mobileVideo, setMobileVideo] = useState<{ id: string; url: string } | null>(null)
    const [mobileError, setMobileError] = useState('')
    const [attempt, setAttempt] = useState(0)
    const ready = job?.id === id && job.status === 'ready'
    useEffect(() => {
        if (!ready || !overlay) return
        const controller = new AbortController()
        setMobileError('')
        api<{ url: string }>(`/api/jobs/${id}/mobile-video`, { method: 'POST', signal: controller.signal })
            .then(({ url }) => {
                if (!controller.signal.aborted) setMobileVideo({ id, url })
            })
            .catch((err) => {
                if (!controller.signal.aborted) setMobileError(err instanceof Error ? err.message : '制作字幕版失败')
            })
        return () => controller.abort()
    }, [id, overlay, ready, attempt])

    const mobileUrl = mobileVideo?.id === id ? mobileVideo.url : ''
    const baked = !!mobileUrl && trackMode === 'zh'
    const lastSource = useRef({ id, baked })
    const resume = useRef<{ time: number; playing: boolean } | null>(null)
    useEffect(() => {
        const previous = lastSource.current
        lastSource.current = { id, baked }
        const video = videoRef.current
        if (!video || previous.id !== id || previous.baked === baked) return
        resume.current = { time: video.readyState ? video.currentTime : start, playing: !video.paused && !video.ended }
        video.load()
    }, [id, baked, start])

    const [full, setFull] = useState(overlay)
    const [started, setStarted] = useState(false)
    useEffect(() => {
        const update = () => setFull(!!playerRef.current && document.fullscreenElement === playerRef.current)
        document.addEventListener('fullscreenchange', update)
        return () => document.removeEventListener('fullscreenchange', update)
    }, [])
    const trackModeRef = useRef<TrackMode>(trackMode)

    useEffect(() => {
        trackModeRef.current = trackMode
    }, [trackMode])

    const refreshJob = useCallback(async () => {
        try {
            setJob(await api<Job>(`/api/jobs/${id}`))
        } catch {
            // 任务可能刚删除
        }
    }, [id])

    useEffect(() => {
        let cancelled = false
        api<Job>(`/api/jobs/${id}`)
            .then((data) => {
                if (!cancelled) setJob(data)
            })
            .catch(() => {})
        const disconnect = connectJobEvents(id, {
            onStatus: (data) => setJob(data),
            onLog: (ts, message) => setLastLog(message),
            onDone: () => refreshJob(),
        })
        return () => {
            cancelled = true
            disconnect()
        }
    }, [id, refreshJob])

    const subtitlesReady = job?.id === id && job.stages.vtt.state === 'done'
    /** 原生字幕轨开关:双语/中文/English/关 */
    const applyTrack = useCallback((mode: TrackMode) => {
        const video = videoRef.current
        if (!video) return
        const tracks = Array.from(video.textTracks)
        if (mode === 'off') {
            tracks.forEach((track) => (track.mode = 'disabled'))
            return
        }
        const target = tracks.find((track) => track.label === mode)
        if (target) tracks.forEach((track) => (track.mode = track === target ? 'showing' : 'disabled'))
    }, [])

    useEffect(() => {
        applyTrack(trackMode)
        // <track> 异步加载,短暂重试几次
        const timers = [150, 600, 1500].map((ms) => window.setTimeout(() => applyTrack(trackModeRef.current), ms))
        return () => timers.forEach((timer) => window.clearTimeout(timer))
    }, [trackMode, applyTrack, subtitlesReady])

    const retry = async () => {
        try {
            await api(`/api/jobs/${id}/retry`, { method: 'POST' })
            refreshJob()
        } catch (err) {
            setLastLog(err instanceof Error ? err.message : '重试失败')
        }
    }

    if (!job) {
        return (
            <div className='center-panel'>
                <Spinner size={28} />
            </div>
        )
    }

    const videoReady = job.stages.video.state === 'done'
    const youtubeAt = (seconds: number) => {
        const url = new URL(job.url)
        if (seconds > 0 && Number.isFinite(seconds)) url.searchParams.set('t', Math.floor(seconds) + 's')
        return url.href
    }
    const translation = job.stages.translate
    const runningStages = STAGES.filter((stage) => job.stages[stage].state === 'running')

    return (
        <div>
            <div className='watch-header'>
                <Link to='/' className='back-link'>
                    ← 返回
                </Link>
                <a
                    className='back-link'
                    href={youtubeAt(position)}
                    onClick={(event) => {
                        const video = videoRef.current
                        event.currentTarget.href = youtubeAt(video && video.readyState > 0 ? video.currentTime : start)
                    }}
                >
                    回 YouTube ↗
                </a>
                <h1 className='watch-title'>{job.title || '视频任务'}</h1>
            </div>

            {job.status !== 'error' && (
                <p role='status' className='subtitle-status'>
                    {subtitlesReady
                        ? '中文字幕已就绪'
                        : translation.state === 'running'
                          ? '正在翻译简体中文字幕 · ' + (translation.detail || '处理中')
                          : '正在准备中文字幕…'}
                </p>
            )}

            {job.status === 'error' && job.error && (
                <div className='error-banner'>
                    <div className='error-title'>
                        任务失败({STAGE_LABELS[job.error.stage]}):{job.error.message}
                    </div>
                    <button className='btn-small' onClick={retry}>
                        重试
                    </button>
                </div>
            )}

            {videoReady && (
                <>
                    <div
                        ref={playerRef}
                        className={overlay ? (full ? 'caption-player expanded' : 'caption-player') : undefined}
                    >
                        <video
                            ref={videoRef}
                            className='player'
                            controls
                            controlsList={overlay ? 'nofullscreen' : undefined}
                            onPlay={() => setStarted(true)}
                            playsInline
                            preload='metadata'
                            poster={withToken(`/media/${id}/thumb.jpg`)}
                            onTimeUpdate={(event) => setPosition(Math.floor(event.currentTarget.currentTime))}
                            onLoadedMetadata={(event) => {
                                const video = event.currentTarget
                                const saved = resume.current
                                resume.current = null
                                const time = saved?.time ?? start
                                if (Number.isFinite(time) && time > 0)
                                    video.currentTime = Math.min(time, video.duration || time)
                                if (saved?.playing) void video.play().catch(() => {})
                                applyTrack(trackModeRef.current)
                            }}
                        >
                            <source
                                onError={() => {
                                    if (baked) {
                                        setMobileVideo(null)
                                        setMobileError('内嵌字幕视频暂不可用，可重新准备')
                                    }
                                }}
                                src={withToken(
                                    baked
                                        ? mobileUrl
                                        : `/media/${id}/video.mp4?v=${job.status === 'ready' ? job.updatedAt : job.createdAt}`
                                )}
                                type='video/mp4'
                            />
                            {subtitlesReady && !overlay && (
                                <>
                                    <track
                                        kind='subtitles'
                                        src={withToken(`/media/${id}/bilingual.vtt`)}
                                        srcLang='zh'
                                        label='bilingual'
                                    />
                                    <track
                                        kind='subtitles'
                                        src={withToken(`/media/${id}/zh.vtt`)}
                                        srcLang='zh'
                                        label='zh'
                                        default
                                    />
                                    <track
                                        kind='subtitles'
                                        src={withToken(`/media/${id}/en.vtt`)}
                                        srcLang='en'
                                        label='en'
                                    />
                                </>
                            )}
                        </video>
                        {full && !started && (
                            <button
                                className='start-fullscreen'
                                onClick={() => {
                                    const video = videoRef.current
                                    if (!video) return
                                    void video.play().catch(() => setStarted(false))
                                    if (!document.fullscreenElement)
                                        void playerRef.current?.requestFullscreen?.().catch(() => {})
                                }}
                            >
                                ▶ 播放
                            </button>
                        )}
                        {full && !subtitlesReady && (
                            <span className='fullscreen-progress'>
                                {job.status === 'error'
                                    ? '字幕处理失败，退出全屏可查看详情'
                                    : translation.state === 'running'
                                      ? '正在翻译中文字幕 · ' + translation.detail
                                      : '正在准备中文字幕…'}
                            </span>
                        )}
                        {overlay && subtitlesReady && !baked && (
                            <VideoCaptions key={id} id={id} mode={trackMode} videoRef={videoRef} />
                        )}
                        {overlay && (
                            <button
                                className='caption-fullscreen'
                                onClick={async () => {
                                    if (full) {
                                        setFull(false)
                                        if (document.fullscreenElement) await document.exitFullscreen()
                                    } else {
                                        setFull(true)
                                        // 部分安卓浏览器限制系统全屏，保留铺满视口的播放器。
                                        await playerRef.current?.requestFullscreen?.().catch(() => {})
                                    }
                                }}
                            >
                                {full ? '退出全屏' : '全屏播放'}
                            </button>
                        )}
                    </div>
                    {subtitlesReady && (
                        <div className='track-switcher'>
                            {(Object.keys(TRACK_LABELS) as TrackMode[]).map((mode) => (
                                <button
                                    key={mode}
                                    className={'track-btn' + (trackMode === mode ? ' active' : '')}
                                    onClick={() => setTrackMode(mode)}
                                >
                                    {TRACK_LABELS[mode]}
                                </button>
                            ))}
                        </div>
                    )}
                    {overlay &&
                        ready &&
                        (mobileUrl ? (
                            <a className='back-link' href={withToken(mobileUrl) + '#t=' + position}>
                                直接播放内嵌中文字幕版
                            </a>
                        ) : mobileError ? (
                            <button className='btn-small' onClick={() => setAttempt(attempt + 1)}>
                                {mobileError} · 重试
                            </button>
                        ) : (
                            <p className='stage-log'>正在制作内嵌中文字幕视频…</p>
                        ))}
                    {subtitlesReady && !overlay && (
                        <button className='btn-small' onClick={() => setOverlay(true)}>
                            字幕显示异常？使用兼容模式
                        </button>
                    )}
                </>
            )}

            {(job.status === 'running' || job.status === 'queued') && (
                <div className='stage-panel'>
                    {job.status === 'queued' && <div className='stage-row'>排队中…</div>}
                    {runningStages.map((name) => (
                        <div key={name} className='stage-row'>
                            <span className='stage-name'>{STAGE_LABELS[name]}</span>
                            <ProgressBar progress={job.stages[name].progress ?? 0} detail={job.stages[name].detail} />
                        </div>
                    ))}
                    {lastLog && <div className='stage-log'>{lastLog}</div>}
                </div>
            )}
        </div>
    )
}
