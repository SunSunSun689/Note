import fs from 'node:fs'
import path from 'node:path'
import type { Config, Segment } from '../types.js'
import { chunkSegments, type NumberedLine } from '../lib/chunker.js'
import { parseTranslationResponse } from '../lib/parseTranslation.js'

const SYSTEM_PROMPT = [
    '你是一名专业课程字幕翻译,负责翻译 MIT OpenCourseWare 课程字幕。',
    '要求:',
    '1. 将给定的英文字幕逐行翻译为简体中文,只输出一个 JSON 对象,键为行号(字符串),值为译文,不要输出任何其他文字或 markdown。',
    '2. 严格遵循术语表(如有),保持术语一致。',
    '3. 数字、公式、单位符号(如 kg、m/s²、O(n))保持原样。',
    '4. 译文使用自然的口语化中文,每行尽量不超过 20 个字,便于阅读字幕。',
    '5. 每一行都必须翻译,不允许遗漏行号。',
].join('\n')

class HttpError extends Error {
    constructor(
        message: string,
        readonly retryable: boolean
    ) {
        super(message)
    }
}

/** 兼容两种填法:https://api.deepseek.com 或带 /v1 或完整到 /chat/completions */
export function normalizeChatUrl(baseURL: string): string {
    let url = baseURL.trim().replace(/\/+$/, '')
    if (!/^https?:\/\//.test(url)) url = 'https://' + url
    if (url.endsWith('/chat/completions')) return url
    if (url.endsWith('/v1')) return url + '/chat/completions'
    return url + '/v1/chat/completions'
}

async function chatJson(cfg: Config, messages: Array<{ role: string; content: string }>, signal: AbortSignal): Promise<string> {
    const url = normalizeChatUrl(cfg.provider.baseURL)
    const res = await fetch(url, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${cfg.provider.apiKey}`,
        },
        body: JSON.stringify({
            model: cfg.provider.model,
            temperature: cfg.provider.temperature,
            messages,
            response_format: { type: 'json_object' },
        }),
        signal: AbortSignal.any([signal, AbortSignal.timeout(180_000)]),
    })
    if (res.status === 429 || res.status >= 500) throw new HttpError(`API 返回 ${res.status}(服务端繁忙)`, true)
    if (res.status === 401 || res.status === 403) throw new HttpError('API Key 无效或无权限(401/403)', false)
    if (!res.ok) {
        const body = (await res.text()).slice(0, 300)
        throw new HttpError(`API 返回 ${res.status}: ${body}`, true)
    }
    const data = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> }
    const content = data?.choices?.[0]?.message?.content
    if (typeof content !== 'string' || !content.trim()) throw new HttpError('API 返回空内容', true)
    return content
}

function buildUserPrompt(cfg: Config, lines: NumberedLine[]): string {
    const parts: string[] = []
    const glossary = Object.entries(cfg.glossary).filter(([term, zh]) => term.trim() && zh.trim())
    if (glossary.length > 0) {
        parts.push('术语表(必须遵循):')
        for (const [term, zh] of glossary) parts.push(`${term} = ${zh}`)
        parts.push('')
    }
    parts.push('待翻译字幕行:')
    for (const line of lines) parts.push(`${line.index}|${line.text}`)
    return parts.join('\n')
}

async function attemptChunk(cfg: Config, lines: NumberedLine[], signal: AbortSignal): Promise<Record<string, string> | null> {
    signal.throwIfAborted()
    if (!cfg.provider.apiKey) throw new HttpError('尚未配置 API Key(请到设置页填写)', false)
    const content = await chatJson(cfg, [
        { role: 'system', content: SYSTEM_PROMPT },
        { role: 'user', content: buildUserPrompt(cfg, lines) },
    ], signal)
    return parseTranslationResponse(content)
}

function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms))
}

async function withBackoff<T>(fn: () => Promise<T>, retries: number, onRetry: (message: string) => void, signal: AbortSignal): Promise<T> {
    let delay = 1000
    for (let attempt = 0; ; attempt++) {
        try {
            return await fn()
        } catch (e) {
            signal.throwIfAborted()
            const retryable = !(e instanceof HttpError) || e.retryable
            if (!retryable || attempt >= retries) throw e
            onRetry(`${e instanceof Error ? e.message : String(e)},${Math.round(delay / 1000)} 秒后重试(${attempt + 1}/${retries})`)
            await sleep(delay)
            delay *= 2
        }
    }
}

/**
 * 翻译一块字幕行。缺行先补请求一次,仍缺则对半分块各重试一次,
 * 最终缺失的行给空译文(双语轨降级为仅英文显示,不静默丢行)。
 */
async function translateChunkWithRetry(cfg: Config, chunk: NumberedLine[], onRetry: (message: string) => void, signal: AbortSignal): Promise<Record<string, string>> {
    const parsed = await withBackoff(() => attemptChunk(cfg, chunk, signal), 3, onRetry, signal)
    const map: Record<string, string> = {}
    if (parsed) {
        for (const line of chunk) if (parsed[String(line.index)]) map[line.index] = parsed[String(line.index)]
    }

    const missing = chunk.filter((line) => !map[line.index])
    if (missing.length > 0 && missing.length < chunk.length) {
        const followUp = await withBackoff(() => attemptChunk(cfg, missing, signal), 2, onRetry, signal)
        if (followUp) {
            for (const line of missing) if (followUp[String(line.index)]) map[line.index] = followUp[String(line.index)]
        }
    }

    const stillMissing = chunk.filter((line) => !map[line.index])
    if (stillMissing.length > 0 && chunk.length > 1) {
        const mid = Math.floor(chunk.length / 2)
        const half1 = await translateChunkWithRetry(cfg, chunk.slice(0, mid), onRetry, signal)
        const half2 = await translateChunkWithRetry(cfg, chunk.slice(mid), onRetry, signal)
        for (const [key, value] of Object.entries(half1)) map[key] = value
        for (const [key, value] of Object.entries(half2)) map[key] = value
    }

    for (const line of chunk) if (!map[line.index]) map[line.index] = ''
    return map
}

function loadCheckpoint(checkpointPath: string): Record<string, string> {
    try {
        if (fs.existsSync(checkpointPath)) return JSON.parse(fs.readFileSync(checkpointPath, 'utf-8'))
    } catch {
        // 检查点损坏则重来
    }
    return {}
}

function writeCheckpoint(checkpointPath: string, translated: Record<string, string>): void {
    const tmp = checkpointPath + '.tmp'
    fs.writeFileSync(tmp, JSON.stringify(translated), 'utf-8')
    fs.renameSync(tmp, checkpointPath)
}

/**
 * 翻译全部字幕段。逐块写检查点,重启/重试自动跳过已完成块,不重复计费。
 * 返回 {段索引: 中文译文}。
 */
export async function translateSegments(
    cfg: Config,
    segments: Segment[],
    jobId: string,
    jobDir: string,
    onProgress: (completed: number, total: number) => void,
    onRetry: (message: string) => void,
    signal: AbortSignal,
    checkStorage: () => void = () => {}
): Promise<Record<string, string>> {
    const chunks = chunkSegments(segments, cfg.chunkTokens)
    const checkpointPath = path.join(jobDir, 'translated.json')
    const translated = loadCheckpoint(checkpointPath)
    const pending = chunks.filter((chunk) => chunk.some((line) => translated[line.index] === undefined))
    const total = chunks.length
    let completed = total - pending.length
    onProgress(completed, total)

    if (pending.length > 0) {
        const chunksToRun = pending.values()
        let failure: Error | undefined
        const worker = async () => {
            for (const chunk of chunksToRun) {
                if (failure) break
                try {
                    checkStorage()
                    const result = await translateChunkWithRetry(cfg, chunk, onRetry, signal)
                    Object.assign(translated, result)
                    writeCheckpoint(checkpointPath, translated)
                    onProgress(++completed, total)
                } catch (err) {
                    failure = err instanceof Error ? err : new Error(String(err))
                }
            }
        }
        const workers = Math.min(pending.length, 4, Math.max(1, cfg.translateConcurrency))
        await Promise.all(Array.from({ length: workers }, worker))
        if (failure) throw failure
    }
    return translated
}
