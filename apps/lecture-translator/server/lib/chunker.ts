import { getEncoding } from 'js-tiktoken'
import type { Segment } from '../types.js'

export interface NumberedLine {
    /** 全局段索引,翻译结果以此为键 */
    index: number
    text: string
}

const encoder = getEncoding('cl100k_base')

/** 按 token 预算把字幕段切成块,保持顺序;超大单段自成一块 */
export function chunkSegments(segments: Segment[], budgetTokens: number): NumberedLine[][] {
    const budget = Math.max(500, budgetTokens - 150)
    const chunks: NumberedLine[][] = []
    let current: NumberedLine[] = []
    let currentTokens = 0
    for (let i = 0; i < segments.length; i++) {
        const line: NumberedLine = { index: i, text: segments[i].text }
        // 行号 + '|' 分隔符的固定开销
        const lineTokens = Math.max(1, encoder.encode(line.text).length + 8)
        if (current.length > 0 && currentTokens + lineTokens > budget) {
            chunks.push(current)
            current = []
            currentTokens = 0
        }
        current.push(line)
        currentTokens += lineTokens
    }
    if (current.length > 0) chunks.push(current)
    return chunks
}
