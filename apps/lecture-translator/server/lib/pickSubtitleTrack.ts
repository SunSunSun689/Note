export interface SubtitleTrackChoice {
    kind: 'manual' | 'asr'
    lang: string
}

export interface SubtitleTrackLists {
    subtitles?: Record<string, unknown[]>
    automatic_captions?: Record<string, unknown[]>
}

function isEnglish(lang: string): boolean {
    return lang.toLowerCase().startsWith('en')
}

function pickLang(langs: string[]): string | null {
    const order = ['en-orig', 'en', 'en-us', 'en-gb']
    for (const preferred of order) {
        const hit = langs.find((lang) => lang.toLowerCase() === preferred)
        if (hit) return hit
    }
    return langs.length > 0 ? langs[0] : null
}

/**
 * 从 yt-dlp 元数据里挑选英文轨:人工轨优先,其次自动识别(ASR)。
 * 排除「从其他语言自动翻译成英语」的轨(如原语言是日语时的 en 轨,内容是机翻垃圾)。
 */
export function pickSubtitleTrack(info: SubtitleTrackLists): SubtitleTrackChoice | null {
    const manual = info.subtitles || {}
    const auto = info.automatic_captions || {}

    const manualLang = pickLang(Object.keys(manual).filter(isEnglish))
    if (manualLang) return { kind: 'manual', lang: manualLang }

    const autoLangs = Object.keys(auto).filter(isEnglish)
    const hasEnOrig = autoLangs.some((lang) => lang === 'en-orig')
    const otherOrig = Object.keys(auto).some((lang) => lang.endsWith('-orig') && !isEnglish(lang))
    const candidates = autoLangs.filter((lang) => {
        if (lang === 'en-orig') return true
        // 存在其他语言的 -orig 且没有 en-orig 时,en 是自动翻译轨 → 排除
        if (lang === 'en' && otherOrig && !hasEnOrig) return false
        return true
    })
    const lang = pickLang(candidates)
    return lang ? { kind: 'asr', lang } : null
}
