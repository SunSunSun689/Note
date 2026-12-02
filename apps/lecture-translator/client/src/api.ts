const TOKEN_KEY = 'lecture-token'

export function getToken(): string {
    try {
        return localStorage.getItem(TOKEN_KEY) || ''
    } catch {
        return ''
    }
}

export function setToken(token: string): void {
    try {
        if (token) localStorage.setItem(TOKEN_KEY, token)
        else localStorage.removeItem(TOKEN_KEY)
    } catch {
        // 隐私模式下 localStorage 不可用,忽略
    }
}

/** <video>/<track>/EventSource 无法带 Authorization 头,统一用查询参数携带令牌 */
export function withToken(url: string): string {
    const token = getToken()
    if (!token) return url
    return url + (url.includes('?') ? '&' : '?') + 'token=' + encodeURIComponent(token)
}

export async function api<T>(path: string, options: RequestInit = {}): Promise<T> {
    const token = getToken()
    const res = await fetch(path, {
        ...options,
        headers: {
            'Content-Type': 'application/json',
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
            ...(options.headers || {}),
        },
    })
    if (res.status === 401) window.dispatchEvent(new Event('lecture-token-required'))
    if (!res.ok) {
        let message = `请求失败(${res.status})`
        try {
            const data = (await res.json()) as { error?: string }
            if (data?.error) message = data.error
        } catch {
            // 非 JSON 错误体
        }
        throw new Error(message)
    }
    return (await res.json()) as T
}

export async function openVideo(url: string): Promise<string> {
    const job = await api<{ id: string; start: number }>('/api/jobs', {
        method: 'POST',
        body: JSON.stringify({ url }),
    })
    return '/watch/' + job.id + (job.start > 0 ? '?t=' + job.start : '')
}
