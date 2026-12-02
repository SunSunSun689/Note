import { parse as bestEffortJSONParse } from 'best-effort-json-parser'

function normalizeMap(value: Record<string, unknown>): Record<string, string> {
    const out: Record<string, string> = {}
    for (const [key, raw] of Object.entries(value)) {
        const text = typeof raw === 'string' ? raw : raw !== null && raw !== undefined ? String(raw) : ''
        if (text.trim()) out[key] = text
    }
    return out
}

/** 正则兜底:从任意文本中提取 "12": "译文" 键值对 */
function parseViaRegex(text: string): Record<string, string> {
    const out: Record<string, string> = {}
    const re = /"?"?(\d+)"?\s*:\s*"((?:[^"\\]|\\.)*)"/g
    let match: RegExpExecArray | null
    while ((match = re.exec(text)) !== null) {
        try {
            out[match[1]] = JSON.parse('"' + match[2] + '"')
        } catch {
            out[match[1]] = match[2]
        }
    }
    return out
}

/**
 * 解析阶梯:去代码块围栏 → JSON.parse(含花括号切片)→ best-effort 解析截断 JSON → 正则兜底。
 * 解析成功返回 {行号: 译文},全部失败返回 null。
 */
export function parseTranslationResponse(raw: string): Record<string, string> | null {
    if (!raw) return null
    let text = raw.trim()
    text = text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')

    const attempts: Array<() => Record<string, string>> = [
        () => normalizeMap(JSON.parse(text)),
        () => {
            const firstBrace = text.indexOf('{')
            const lastBrace = text.lastIndexOf('}')
            if (firstBrace === -1 || lastBrace <= firstBrace) throw new Error('无花括号')
            return normalizeMap(JSON.parse(text.slice(firstBrace, lastBrace + 1)))
        },
        () => {
            const value = bestEffortJSONParse(text)
            if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error('解析结果非对象')
            return normalizeMap(value as Record<string, unknown>)
        },
        () => {
            const map = parseViaRegex(text)
            if (Object.keys(map).length === 0) throw new Error('正则未命中')
            return map
        },
    ]

    for (const attempt of attempts) {
        try {
            const map = attempt()
            if (Object.keys(map).length > 0) return map
        } catch {
            // 尝试下一级
        }
    }
    return null
}
