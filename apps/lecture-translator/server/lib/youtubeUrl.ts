function parseTime(value: string | null): number {
    if (!value) return 0
    const parts = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$/i.exec(value)
    if (!parts) return 0
    const seconds = Number(parts[1] || 0) * 3600 + Number(parts[2] || 0) * 60 + Number(parts[3] || 0)
    return Number.isSafeInteger(seconds) ? seconds : 0
}

export function parseYouTubeShare(input: string): { url: string; start: number } | null {
    if (!input || input.length > 8192) return null
    const links = input.match(/https?:\/\/[^\s<>"，。]+/gi) ?? ['https://' + input.trim()]
    for (const link of links) {
        let url: URL
        try {
            url = new URL(link)
        } catch {
            continue
        }
        const host = url.hostname.replace(/^(?:www\.|m\.)/, '')
        let id: string | null
        if (host === 'youtu.be') id = url.pathname.slice(1)
        else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
            id =
                url.pathname === '/watch'
                    ? url.searchParams.get('v')
                    : (/^\/(?:shorts|embed|live)\/([\w-]{11})\/?$/.exec(url.pathname)?.[1] ?? null)
        } else continue
        if (!id || !/^[\w-]{11}$/.test(id)) continue
        const time =
            url.searchParams.get('t') ??
            url.searchParams.get('start') ??
            new URLSearchParams(url.hash.slice(1)).get('t')
        return { url: 'https://www.youtube.com/watch?v=' + id, start: parseTime(time) }
    }
    return null
}

export function normalizeYouTubeUrl(input: string): string | null {
    return parseYouTubeShare(input)?.url ?? null
}
