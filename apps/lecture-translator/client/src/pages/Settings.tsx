import { FormEvent, useEffect, useState } from 'react'
import { api, getToken, setToken } from '../api'

import StorageUsage from '../components/StorageUsage'

declare const __ANDROID_SHARE_AVAILABLE__: boolean

interface ConfigView {
    provider: { baseURL: string; apiKey: string; model: string }
    glossaryText: string
    translateConcurrency: number
    videoQuality: number
    whisperModel: string
    accessToken: string
    keepDays: number
    proxy: string
}

const EMPTY: ConfigView = {
    provider: { baseURL: 'https://api.deepseek.com/v1', apiKey: '', model: 'deepseek-chat' },
    glossaryText: '',
    translateConcurrency: 2,
    videoQuality: 720,
    whisperModel: 'small',
    accessToken: '',
    keepDays: 7,
    proxy: '',
}

const WHISPER_MODELS = ['tiny', 'base', 'small', 'medium', 'large-v3']

export default function Settings() {
    const [form, setForm] = useState<ConfigView>(EMPTY)
    const [saving, setSaving] = useState(false)
    const [message, setMessage] = useState('')
    const [messageKind, setMessageKind] = useState<'ok' | 'error'>('ok')

    useEffect(() => {
        api<Record<string, never> & { [key: string]: never }>('/api/config')
            .then((cfg) => {
                const raw = cfg as unknown as {
                    provider: { baseURL: string; apiKey: string; model: string }
                    glossary: Record<string, string>
                    translateConcurrency: number
                    videoQuality: number
                    whisper: { model: string }
                    accessToken: string
                    keepDays: number
                    proxy: string
                }
                setForm({
                    provider: raw.provider,
                    glossaryText: Object.entries(raw.glossary || {})
                        .map(([term, zh]) => `${term} = ${zh}`)
                        .join('\n'),
                    translateConcurrency: raw.translateConcurrency,
                    videoQuality: raw.videoQuality,
                    whisperModel: raw.whisper.model,
                    accessToken: raw.accessToken || getToken(),
                    keepDays: raw.keepDays,
                    proxy: raw.proxy || '',
                })
            })
            .catch((err) => {
                setMessageKind('error')
                setMessage(err instanceof Error ? err.message : '加载配置失败')
            })
    }, [])

    const set = (patch: Partial<ConfigView>) => setForm((prev) => ({ ...prev, ...patch }))

    const save = async (e: FormEvent) => {
        e.preventDefault()
        setSaving(true)
        setMessage('')
        try {
            const glossary: Record<string, string> = {}
            for (const line of form.glossaryText.split('\n')) {
                const trimmed = line.trim()
                if (!trimmed) continue
                const idx = trimmed.indexOf('=')
                const term = (idx === -1 ? trimmed : trimmed.slice(0, idx)).trim()
                const zh = (idx === -1 ? '' : trimmed.slice(idx + 1)).trim()
                if (term && zh) glossary[term] = zh
            }
            await api('/api/config', {
                method: 'PUT',
                body: JSON.stringify({
                    provider: {
                        baseURL: form.provider.baseURL,
                        model: form.provider.model,
                        apiKey: form.provider.apiKey,
                    },
                    glossary,
                    translateConcurrency: form.translateConcurrency,
                    videoQuality: form.videoQuality,
                    whisper: { model: form.whisperModel },
                    accessToken: form.accessToken,
                    keepDays: form.keepDays,
                    proxy: form.proxy,
                }),
            })
            setToken(form.accessToken)
            setForm((prev) => ({ ...prev, provider: { ...prev.provider, apiKey: '' } }))
            setMessageKind('ok')
            setMessage('已保存')
        } catch (err) {
            setMessageKind('error')
            setMessage(err instanceof Error ? err.message : '保存失败')
        } finally {
            setSaving(false)
        }
    }

    return (
        <form className="settings" onSubmit={save}>
            <StorageUsage />
            {__ANDROID_SHARE_AVAILABLE__ && (
                <section>
                    <h2 className="section-title">Android 分享入口</h2>
                    <a className="back-link" href="/downloads/focus-share.apk" download>下载「专注观看」安装包</a>
                    <p className="form-hint">安装后，在 YouTube 点「分享」，选择「专注观看」。</p>
                </section>
            )}
            <h2 className="section-title">翻译服务</h2>
            <label className="form-row">
                <span className="form-label">API 地址(base URL)</span>
                <input
                    className="form-input"
                    type="text"
                    value={form.provider.baseURL}
                    onChange={(e) => set({ provider: { ...form.provider, baseURL: e.target.value } })}
                    placeholder="https://api.deepseek.com/v1"
                />
                <span className="form-hint">支持任意 OpenAI 兼容服务,可填主机或带 /v1 的完整路径</span>
            </label>
            <label className="form-row">
                <span className="form-label">API Key</span>
                <input
                    className="form-input"
                    type="password"
                    value={form.provider.apiKey}
                    onChange={(e) => set({ provider: { ...form.provider, apiKey: e.target.value } })}
                    placeholder={form.provider.apiKey.includes('•') ? '' : '未设置,翻译将无法进行'}
                />
                <span className="form-hint">仅保存在本机服务端;留空或显示 •••• 时表示保持原值</span>
            </label>
            <label className="form-row">
                <span className="form-label">模型</span>
                <input
                    className="form-input"
                    type="text"
                    value={form.provider.model}
                    onChange={(e) => set({ provider: { ...form.provider, model: e.target.value } })}
                    placeholder="deepseek-chat"
                />
            </label>
            <label className="form-row">
                <span className="form-label">翻译并发(1-4)</span>
                <input
                    className="form-input"
                    type="number"
                    min={1}
                    max={4}
                    value={form.translateConcurrency}
                    onChange={(e) => set({ translateConcurrency: Number(e.target.value) })}
                />
                <span className="form-hint">并发过高可能触发 API 限流</span>
            </label>

            <h2 className="section-title">术语表(可选)</h2>
            <label className="form-row">
                <textarea
                    className="form-textarea"
                    rows={6}
                    value={form.glossaryText}
                    onChange={(e) => set({ glossaryText: e.target.value })}
                    placeholder={'每行一条:英文术语 = 中文译名\n例如:\ngradient descent = 梯度下降\nconvolution = 卷积'}
                />
                <span className="form-hint">翻译时注入提示词,保证专业术语全片一致</span>
            </label>

            <h2 className="section-title">视频与转写</h2>
            <label className="form-row">
                <span className="form-label">视频画质</span>
                <select
                    className="form-input"
                    value={form.videoQuality}
                    onChange={(e) => set({ videoQuality: Number(e.target.value) })}
                >
                    {[360, 480, 720, 1080].map((quality) => (
                        <option key={quality} value={quality}>
                            {quality}p
                        </option>
                    ))}
                </select>
                <span className="form-hint">720p 一节课约 300-700MB;旧手机建议 480p</span>
            </label>
            <label className="form-row">
                <span className="form-label">Whisper 模型(无字幕时兜底)</span>
                <select
                    className="form-input"
                    value={form.whisperModel}
                    onChange={(e) => set({ whisperModel: e.target.value })}
                >
                    {WHISPER_MODELS.map((model) => (
                        <option key={model} value={model}>
                            {model}
                        </option>
                    ))}
                </select>
                <span className="form-hint">模型越大越准但越慢;small 在 CPU 上转写一节课约 5-10 分钟,首次使用需下载模型</span>
            </label>

            <label className="form-row">
                <span className="form-label">访问 YouTube 的代理(可选)</span>
                <input
                    className="form-input"
                    type="text"
                    value={form.proxy}
                    onChange={(e) => set({ proxy: e.target.value })}
                    placeholder="如 socks5://127.0.0.1:1080,留空直连"
                />
                <span className="form-hint">直连 YouTube 超时/失败时填写;格式 http(s):// 或 socks5://,也支持设置 HTTP_PROXY 环境变量</span>
            </label>

            <h2 className="section-title">访问与存储</h2>
            <label className="form-row">
                <span className="form-label">访问令牌</span>
                <input
                    className="form-input"
                    type="text"
                    value={form.accessToken}
                    onChange={(e) => set({ accessToken: e.target.value })}
                    placeholder="留空 = 局域网内任何设备均可访问"
                />
                <span className="form-hint">设置后手机需先在浏览器里输一次令牌;留空仅适合家庭可信 Wi-Fi</span>
            </label>
            <label className="form-row">
                <span className="form-label">任务保留天数(0 = 永久)</span>
                <input
                    className="form-input"
                    type="number"
                    min={0}
                    value={form.keepDays}
                    onChange={(e) => set({ keepDays: Number(e.target.value) })}
                />
                <span className="form-hint">服务重启时自动删除超过保留期的已完成任务及其视频文件</span>
            </label>

            {message && <div className={'form-message ' + messageKind}>{message}</div>}
            <button className="btn-primary btn-block" disabled={saving}>
                {saving ? '保存中…' : '保存设置'}
            </button>
        </form>
    )
}
