import { withToken } from './api'
import type { Job, StageName, StageState } from './types'

export interface JobEventHandlers {
    onStatus?: (job: Job) => void
    onStage?: (stage: StageName, state: StageState, progress?: number, detail?: string) => void
    onLog?: (ts: number, message: string) => void
    onDone?: () => void
    onError?: (stage: StageName, message: string) => void
}

/** SSE 订阅任务进度,断线指数退避重连;返回取消函数 */
export function connectJobEvents(jobId: string, handlers: JobEventHandlers): () => void {
    let es: EventSource | null = null
    let closed = false
    let retryDelay = 1000
    let timer: number | undefined

    const open = () => {
        if (closed) return
        es = new EventSource(withToken(`/api/jobs/${jobId}/events`))
        es.addEventListener('status', (e) => {
            const data = JSON.parse((e as MessageEvent).data) as { job: Job }
            handlers.onStatus?.(data.job)
        })
        es.addEventListener('stage', (e) => {
            const data = JSON.parse((e as MessageEvent).data) as {
                stage: StageName
                state: StageState
                progress?: number
                detail?: string
            }
            handlers.onStage?.(data.stage, data.state, data.progress, data.detail)
        })
        es.addEventListener('log', (e) => {
            const data = JSON.parse((e as MessageEvent).data) as { ts: number; message: string }
            handlers.onLog?.(data.ts, data.message)
        })
        es.addEventListener('done', () => handlers.onDone?.())
        es.addEventListener('error', (e) => {
            // 服务端自定义 error 事件是 MessageEvent;连接层错误是普通 Event(EventSource 内置重连信号)
            if (e instanceof MessageEvent) {
                const data = JSON.parse(e.data) as { stage: StageName; message: string }
                handlers.onError?.(data.stage, data.message)
                return
            }
            es?.close()
            if (!closed) {
                retryDelay = Math.min(retryDelay * 2, 15000)
                timer = window.setTimeout(open, retryDelay)
            }
        })
    }
    open()
    return () => {
        closed = true
        es?.close()
        if (timer) window.clearTimeout(timer)
    }
}
