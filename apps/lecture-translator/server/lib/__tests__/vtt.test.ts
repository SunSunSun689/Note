import { describe, expect, it } from 'vitest'
import { buildEntries, buildVtt, secondsToVttTime, splitLongSegments } from '../../services/vtt.js'
import type { Segment } from '../../types.js'

describe('secondsToVttTime', () => {
    it('格式化为 HH:MM:SS.mmm', () => {
        expect(secondsToVttTime(3723.456)).toBe('01:02:03.456')
        expect(secondsToVttTime(0)).toBe('00:00:00.000')
    })
})

describe('splitLongSegments', () => {
    it('短段不切分', () => {
        const segments: Segment[] = [{ start: 0, end: 3, text: 'Short.' }]
        expect(splitLongSegments(segments)).toEqual(segments)
    })

    it('长段按句边界切分且时间连续', () => {
        const segments: Segment[] = [
            {
                start: 0,
                end: 30,
                text: 'First sentence here. Second sentence goes here. Third one as well. Fourth closes it out.',
            },
        ]
        const split = splitLongSegments(segments)
        expect(split.length).toBeGreaterThan(1)
        expect(split[0].start).toBe(0)
        expect(split[split.length - 1].end).toBeCloseTo(30)
        for (let i = 1; i < split.length; i++) {
            expect(split[i].start).toBeCloseTo(split[i - 1].end)
        }
    })

    it('无句边界的超长文本按词递归切分', () => {
        const text = 'word '.repeat(100).trim()
        const split = splitLongSegments([{ start: 0, end: 60, text }])
        expect(split.length).toBeGreaterThan(1)
        expect(split.map((s) => s.text).join(' ')).toBe(text)
    })
})

describe('buildEntries / buildVtt', () => {
    const segments: Segment[] = [
        { start: 1, end: 5, text: 'Deep learning is the core method.' },
        { start: 5, end: 9, text: 'Gradient descent is the workhorse.' },
    ]
    const translations = { '0': '深度学习是核心方法。', '1': '梯度下降是主力。' }

    it('生成双语条目', () => {
        const entries = buildEntries(segments, translations)
        expect(entries).toEqual([
            { start: 1, end: 5, en: segments[0].text, zh: translations['0'] },
            { start: 5, end: 9, en: segments[1].text, zh: translations['1'] },
        ])
    })

    it('双语轨:中文在上,英文包在 <c.en> 里', () => {
        const entries = buildEntries(segments, translations)
        const vtt = buildVtt(entries, 'bilingual')
        expect(vtt.startsWith('WEBVTT\n\n')).toBe(true)
        expect(vtt).toContain('00:00:01.000 --> 00:00:05.000')
        expect(vtt).toContain('深度学习是核心方法。\n<c.en>Deep learning is the core method.</c.en>')
        expect(vtt).toContain('<c.en>Deep learning is the core method.</c.en>')
    })

    it('缺译文时双语轨降级为仅英文', () => {
        const entries = buildEntries(segments, { '1': '梯度下降是主力。' })
        const vtt = buildVtt(entries, 'bilingual')
        expect(vtt).toContain('Deep learning is the core method.')
        expect(vtt).not.toContain('<c.en>Deep learning is the core method.</c.en>')
    })
})
