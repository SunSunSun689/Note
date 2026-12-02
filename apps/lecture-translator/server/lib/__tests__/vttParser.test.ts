import { describe, expect, it } from 'vitest'
import { parseTimestamp, parseVtt, stripTags } from '../vttParser.js'

describe('parseTimestamp', () => {
    it('解析 HH:MM:SS.mmm', () => {
        expect(parseTimestamp('01:02:03.456')).toBeCloseTo(3723.456)
    })

    it('解析 MM:SS(无小时)', () => {
        expect(parseTimestamp('02:03')).toBe(123)
    })

    it('兼容 SRT 逗号小数点', () => {
        expect(parseTimestamp('00:00:01,500')).toBeCloseTo(1.5)
    })

    it('非法时间返回 null', () => {
        expect(parseTimestamp('abc')).toBeNull()
        expect(parseTimestamp('0')).toBeNull()
        expect(parseTimestamp('00:00:00:00')).toBeNull()
    })
})

describe('stripTags', () => {
    it('剥离内联标签与实体', () => {
        expect(stripTags('<c>hello</c> <00:00:01.000>world</00:00:01.000>')).toBe('hello world')
        expect(stripTags('a &amp; b &lt;3')).toBe('a & b <3')
    })

    it('压缩多余空白', () => {
        expect(stripTags('  hello\n   world  ')).toBe('hello world')
    })
})

describe('parseVtt', () => {
    const sample = `WEBVTT

NOTE this is a note
that spans lines

00:00:01.000 --> 00:00:04.500 align:start position:0%
first line
second line

STYLE
::cue { color: red }

00:00:05.000 --> 00:00:06,000
<c>tagged</c> text
`

    it('解析基本字幕', () => {
        const segments = parseVtt(sample)
        expect(segments).toHaveLength(2)
        expect(segments[0]).toEqual({ start: 1, end: 4.5, text: 'first line second line' })
        expect(segments[1]).toEqual({ start: 5, end: 6, text: 'tagged text' })
    })

    it('处理 BOM 与非法行', () => {
        const segments = parseVtt('﻿WEBVTT\n\nnot-a-cue\n\n00:00:01.000 --> 00:00:02.000\nhello\n')
        expect(segments).toEqual([{ start: 1, end: 2, text: 'hello' }])
    })

    it('空文本段被跳过', () => {
        const segments = parseVtt('WEBVTT\n\n00:00:01.000 --> 00:00:02.000\n<c> </c>\n')
        expect(segments).toHaveLength(0)
    })
})
