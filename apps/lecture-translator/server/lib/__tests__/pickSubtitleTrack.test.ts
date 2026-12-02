import { describe, expect, it } from 'vitest'
import { pickSubtitleTrack } from '../pickSubtitleTrack.js'

function track(): unknown[] {
    return [{ url: 'https://example.com/x.vtt', ext: 'vtt' }]
}

describe('pickSubtitleTrack', () => {
    it('人工轨优先于自动识别轨', () => {
        const choice = pickSubtitleTrack({
            subtitles: { en: track() },
            automatic_captions: { 'en-orig': track() },
        })
        expect(choice).toEqual({ kind: 'manual', lang: 'en' })
    })

    it('无人工轨时选 en-orig 自动识别', () => {
        const choice = pickSubtitleTrack({
            subtitles: {},
            automatic_captions: { 'en-orig': track(), en: track() },
        })
        expect(choice).toEqual({ kind: 'asr', lang: 'en-orig' })
    })

    it('排除从其他语言自动翻译来的 en 轨', () => {
        const choice = pickSubtitleTrack({
            subtitles: {},
            automatic_captions: { 'ja-orig': track(), en: track() },
        })
        expect(choice).toBeNull()
    })

    it('语言代码优先级 en > en-us', () => {
        const choice = pickSubtitleTrack({
            subtitles: {},
            automatic_captions: { 'en-US': track(), en: track() },
        })
        expect(choice).toEqual({ kind: 'asr', lang: 'en' })
    })

    it('无任何英文轨返回 null', () => {
        expect(pickSubtitleTrack({ subtitles: { ja: track() }, automatic_captions: { 'ja-orig': track() } })).toBeNull()
        expect(pickSubtitleTrack({})).toBeNull()
    })
})
