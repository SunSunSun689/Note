import { describe, expect, it } from 'vitest'
import { chunkSegments } from '../chunker.js'
import type { Segment } from '../../types.js'

function makeSegments(n: number, textLength = 20): Segment[] {
    return Array.from({ length: n }, (_, i) => ({
        start: i,
        end: i + 1,
        text: `sentence ${i} `.repeat(Math.max(1, Math.round(textLength / 11))).trim(),
    }))
}

describe('chunkSegments', () => {
    it('保持顺序且索引全局唯一', () => {
        const chunks = chunkSegments(makeSegments(50), 2000)
        const flat = chunks.flat()
        expect(flat.map((line) => line.index)).toEqual(Array.from({ length: 50 }, (_, i) => i))
    })

    it('小预算切出多块', () => {
        const chunks = chunkSegments(makeSegments(30, 60), 500)
        expect(chunks.length).toBeGreaterThan(1)
    })

    it('超大单段自成一块且不丢失', () => {
        const segments = makeSegments(2, 20)
        segments[1] = { start: 1, end: 2, text: 'word '.repeat(2000) }
        const chunks = chunkSegments(segments, 500)
        expect(chunks.some((chunk) => chunk.length === 1 && chunk[0].index === 1)).toBe(true)
        expect(chunks.flat().length).toBe(2)
    })

    it('大预算单块装下全部', () => {
        const chunks = chunkSegments(makeSegments(10, 10), 100000)
        expect(chunks).toHaveLength(1)
    })
})
