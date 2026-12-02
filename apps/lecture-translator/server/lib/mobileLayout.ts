import type { Segment } from '../types.js'

export function captionPages(text: string, limit: number): string[][] {
    const chars = Array.from(text.trim())
    const lines: string[] = []
    while (chars.length > limit) {
        const target = Math.ceil(chars.length / Math.ceil(chars.length / limit))
        let cut = target
        let bestDistance = Infinity
        for (let n = Math.ceil(limit / 2); n <= limit; n++) {
            const distance = Math.abs(n - target)
            if (/[，。！？；：、,.!?;:\s]/u.test(chars[n - 1]) && distance < bestDistance) {
                cut = n
                bestDistance = distance
            }
        }
        lines.push(chars.splice(0, cut).join(''))
    }
    if (chars.length) lines.push(chars.join(''))
    const pages: string[][] = []
    for (let i = 0; i < lines.length; i += 2) pages.push(lines.slice(i, i + 2))
    return pages
}

function assTime(seconds: number): string {
    const ticks = Math.round(seconds * 100)
    const pad = (n: number) => String(n).padStart(2, '0')
    return `${Math.floor(ticks / 360000)}:${pad(Math.floor(ticks / 6000) % 60)}:${pad(Math.floor(ticks / 100) % 60)}.${pad(ticks % 100)}`
}

export function mobileAss(segments: Segment[], width: number, height: number): string {
    const portrait = width < height
    const limit = portrait ? 12 : 20
    const font = Math.max(1, Math.round(Math.min((width * 0.82) / limit, height * 0.058)))
    const margin = Math.round(width * 0.08)
    const bottom = Math.round(height * 0.12)
    const outline = Math.max(1, font * 0.07).toFixed(1)
    const lines = [
        '[Script Info]',
        'ScriptType: v4.00+',
        `PlayResX: ${width}`,
        `PlayResY: ${height}`,
        'ScaledBorderAndShadow: yes',
        'WrapStyle: 2',
        '[V4+ Styles]',
        'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
        `Style: Chinese,Noto Sans CJK SC,${font},&H00FFFFFF,&H00FFFFFF,&H00000000,&H60000000,0,0,0,0,100,100,0,0,1,${outline},0,2,${margin},${margin},${bottom},1`,
        '[Events]',
        'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    ]
    for (const segment of segments) {
        const pages = captionPages(segment.text, limit)
        const length = pages.flat().join('').length
        let used = 0
        let start = segment.start
        for (const page of pages) {
            used += page.join('').length
            const end = segment.start + ((segment.end - segment.start) * used) / length
            const text = page
                .map((line) => line.trim().replaceAll('\\', '＼').replaceAll('{', '｛').replaceAll('}', '｝'))
                .join('\\N')
            lines.push(`Dialogue: 0,${assTime(start)},${assTime(end)},Chinese,,0,0,0,,${text}`)
            start = end
        }
    }
    return lines.join('\n') + '\n'
}
