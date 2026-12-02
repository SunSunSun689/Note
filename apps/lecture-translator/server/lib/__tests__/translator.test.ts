import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { defaultConfig } from '../../config.js'
import { translateSegments } from '../../services/translator.js'

describe('翻译检查点', () => {
    const segments = [{ start: 0, end: 1, text: 'Introduction.' }]
    const translate = (dir: string) =>
        translateSegments(defaultConfig(), segments, 'fixture', dir, vi.fn(), vi.fn(), new AbortController().signal)
    let dir: string
    afterEach(() => fs.rmSync(dir, { recursive: true, force: true }))

    it('模型鉴权失败时向流水线返回错误', async () => {
        dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lecture-translate-'))
        await expect(translate(dir)).rejects.toThrow('API Key')
        expect(fs.existsSync(path.join(dir, 'translated.json'))).toBe(false)
    })

    it('完整的检查点无需再请求模型', async () => {
        dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lecture-translate-'))
        fs.writeFileSync(path.join(dir, 'translated.json'), '{"0":"介绍"}')
        await expect(translate(dir)).resolves.toEqual({ 0: '介绍' })
    })
})
