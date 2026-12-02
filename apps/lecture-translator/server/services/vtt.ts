import fs from 'node:fs'
import path from 'node:path'
import type { Segment } from '../types.js'

export interface SubEntry {
    start: number
    end: number
    en: string
    zh: string
}

function pad2(n: number): string {
    return String(n).padStart(2, '0')
}

export function secondsToVttTime(t: number): string {
    const ms = Math.max(0, Math.round(t * 1000))
    const h = Math.floor(ms / 3_600_000)
    const m = Math.floor((ms % 3_600_000) / 60_000)
    const s = Math.floor((ms % 60_000) / 1000)
    const milli = ms % 1000
    return `${pad2(h)}:${pad2(m)}:${pad2(s)}.${String(milli).padStart(3, '0')}`
}

/** 按句边界切分长句(.!? 后跟空格+大写),无句边界时按词对半递归切 */
function splitSentences(text: string): string[] {
    const parts = text.split(/(?<=[.!?])\s+(?=[A-Z"'(])/)
    return parts.filter((part) => part.trim().length > 0)
}

function splitByWords(seg: Segment, maxDuration: number): Segment[] {
    const duration = seg.end - seg.start
    if (duration <= maxDuration) return [{ ...seg }]
    const words = seg.text.split(' ')
    if (words.length <= 1) {
        // 单个长词:截断显示时长,文本保留
        return [{ start: seg.start, end: seg.start + maxDuration, text: seg.text }]
    }
    const mid = Math.ceil(words.length / 2)
    const midTime = seg.start + duration / 2
    return [
        ...splitByWords({ start: seg.start, end: midTime, text: words.slice(0, mid).join(' ') }, maxDuration),
        ...splitByWords({ start: midTime, end: seg.end, text: words.slice(mid).join(' ') }, maxDuration),
    ]
}

/** 长段按句边界切分为展示友好的子段(单条最长约 maxDuration 秒) */
export function splitLongSegments(segments: Segment[], maxDuration = 7): Segment[] {
    const out: Segment[] = []
    for (const seg of segments) {
        if (seg.end - seg.start <= maxDuration + 0.5) {
            out.push({ ...seg })
            continue
        }
        const sentences = splitSentences(seg.text)
        if (sentences.length <= 1) {
            out.push(...splitByWords(seg, maxDuration))
            continue
        }
        const totalChars = Math.max(1, sentences.reduce((sum, s) => sum + s.length, 0))
        const duration = seg.end - seg.start
        const groups: Array<{ text: string; chars: number }> = []
        for (const sentence of sentences) {
            const last = groups[groups.length - 1]
            const mergedDuration = ((last ? last.chars : 0) + sentence.length) / totalChars * duration
            if (last && mergedDuration <= maxDuration) {
                last.text += ' ' + sentence
                last.chars += sentence.length
            } else {
                groups.push({ text: sentence, chars: sentence.length })
            }
        }
        let time = seg.start
        for (const group of groups) {
            const groupDuration = group.chars / totalChars * duration
            out.push({ start: time, end: Math.min(seg.end, time + groupDuration), text: group.text })
            time += groupDuration
        }
    }
    return out
}

/** 把中文译文按比例切片,切片点吸附到最近的句子边界 */
function sliceZhProportionally(zh: string, fracStart: number, fracEnd: number): string {
    if (!zh) return ''
    const n = zh.length
    let start = Math.floor(fracStart * n)
    let end = Math.max(start + 1, Math.ceil(fracEnd * n))
    const boundaries = /[。!?;!?,、 ]/
    if (fracStart > 0) {
        for (let i = start; i < Math.min(n, start + 8); i++) {
            if (boundaries.test(zh[i])) {
                start = i + 1
                break
            }
        }
    }
    if (fracEnd < 0.999) {
        for (let i = end; i < Math.min(n, end + 8); i++) {
            if (boundaries.test(zh[i])) {
                end = i + 1
                break
            }
        }
    }
    return zh.slice(start, Math.min(n, end)).trim()
}

/** 段 + 译文 → 双语条目(中英文时间轴一致) */
export function buildEntries(segments: Segment[], translations: Record<string, string>, maxDuration = 7): SubEntry[] {
    const entries: SubEntry[] = []
    for (let i = 0; i < segments.length; i++) {
        const seg = segments[i]
        const zh = translations[String(i)] || ''
        const splits = splitLongSegments([seg], maxDuration)
        if (splits.length === 1) {
            entries.push({ start: seg.start, end: seg.end, en: seg.text, zh })
            continue
        }
        const duration = Math.max(0.001, seg.end - seg.start)
        for (const sp of splits) {
            const fracStart = (sp.start - seg.start) / duration
            const fracEnd = (sp.end - seg.start) / duration
            entries.push({ start: sp.start, end: sp.end, en: sp.text, zh: sliceZhProportionally(zh, fracStart, fracEnd) })
        }
    }
    return entries
}

export function buildVtt(entries: SubEntry[], kind: 'en' | 'zh' | 'bilingual'): string {
    const lines = ['WEBVTT', '']
    for (const entry of entries) {
        lines.push(`${secondsToVttTime(entry.start)} --> ${secondsToVttTime(entry.end)}`)
        if (kind === 'en') {
            lines.push(entry.en)
        } else if (kind === 'zh') {
            lines.push(entry.zh || entry.en)
        } else {
            lines.push(entry.zh || entry.en)
            if (entry.zh && entry.en) {
                lines.push(`<c.en>${entry.en}</c.en>`)
            }
        }
        lines.push('')
    }
    return lines.join('\n')
}

/** 写入 en/zh/bilingual 三个 VTT 文件 */
export function writeSubtitleFiles(jobDir: string, segments: Segment[], translations: Record<string, string>): void {
    const entries = buildEntries(segments, translations)
    const files: Array<['en' | 'zh' | 'bilingual', string]> = [
        ['en', 'en.vtt'],
        ['zh', 'zh.vtt'],
        ['bilingual', 'bilingual.vtt'],
    ]
    for (const [kind, name] of files) {
        const tmp = path.join(jobDir, name + '.tmp')
        fs.writeFileSync(tmp, buildVtt(entries, kind), 'utf-8')
        fs.renameSync(tmp, path.join(jobDir, name))
    }
}
