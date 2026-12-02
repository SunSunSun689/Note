import { describe, expect, it } from 'vitest'
import { normalizeYouTubeUrl } from '../youtubeUrl.js'

describe('normalizeYouTubeUrl', () => {
    it('接受 watch 链接并剥离播放列表参数', () => {
        expect(normalizeYouTubeUrl('https://www.youtube.com/watch?v=8jPQjjsBbIc&list=PLabc&t=10')).toBe(
            'https://www.youtube.com/watch?v=8jPQjjsBbIc'
        )
    })

    it('接受短链接与 embed 链接', () => {
        expect(normalizeYouTubeUrl('https://youtu.be/8jPQjjsBbIc')).toBe('https://www.youtube.com/watch?v=8jPQjjsBbIc')
        expect(normalizeYouTubeUrl('https://www.youtube.com/embed/8jPQjjsBbIc')).toBe(
            'https://www.youtube.com/watch?v=8jPQjjsBbIc'
        )
    })

    it('非法输入返回 null', () => {
        expect(normalizeYouTubeUrl('')).toBeNull()
        expect(normalizeYouTubeUrl('https://example.com/video')).toBeNull()
        expect(normalizeYouTubeUrl('https://www.youtube.com/watch?v=short')).toBeNull()
    })
})
