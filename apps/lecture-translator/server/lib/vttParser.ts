import type { Segment } from '../types.js'

/** 解析 'HH:MM:SS.mmm' / 'MM:SS.mmm'(兼容 SRT 的逗号小数点),失败返回 null */
export function parseTimestamp(ts: string): number | null {
    const match = /^(?:(\d+):)?(\d{1,2}):(\d{1,2}(?:[.,]\d{1,3})?)$/.exec(ts.trim())
    if (!match) return null
    const hours = match[1] ? Number(match[1]) : 0
    const minutes = Number(match[2])
    const seconds = Number(match[3].replace(',', '.'))
    return hours * 3600 + minutes * 60 + seconds
}

function unescapeEntities(text: string): string {
    return text
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&#39;|&apos;/g, "'")
        .replace(/&nbsp;/g, ' ')
        .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
}

/** 去掉 VTT 内联标签(如 <c>、<00:00:01.000>、<c.en>),保留纯文本 */
export function stripTags(text: string): string {
    return unescapeEntities(text.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim()
}

/** 解析 WebVTT 内容为字幕段,非法行跳过 */
export function parseVtt(content: string): Segment[] {
    const segments: Segment[] = []
    const lines = content.replace(/^﻿/, '').split(/\r?\n/)
    let i = 0
    while (i < lines.length) {
        const line = lines[i].trim()
        if (!line || line === 'WEBVTT') {
            i++
            continue
        }
        if (line.startsWith('NOTE') || line.startsWith('STYLE') || line.startsWith('REGION')) {
            i++
            while (i < lines.length && lines[i].trim() !== '') i++
            continue
        }
        const arrowIdx = line.indexOf('-->')
        if (arrowIdx === -1) {
            i++ // 提示符标识行或垃圾行
            continue
        }
        const start = parseTimestamp(line.slice(0, arrowIdx).trim())
        // 结束时间后可能跟 cue 设置(align:start position:0% 等),只取时间部分
        const end = parseTimestamp(line.slice(arrowIdx + 3).trim().split(/\s+/)[0])
        i++
        const textLines: string[] = []
        while (i < lines.length && lines[i].trim() !== '') {
            textLines.push(lines[i].trim())
            i++
        }
        if (start === null || end === null || end <= start) continue
        const text = stripTags(textLines.join(' '))
        if (!text) continue
        segments.push({ start, end, text })
    }
    return segments
}
