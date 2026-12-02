import { expect, it } from 'vitest'
import { captionPages } from '../mobileLayout.js'

it('长句按标点分行，每屏最多两行，保留原文', () => {
    const text = '我们做过最大的。如果你画成图1、图2，然后再对比图3和图4，就能看出区别。'
    const pages = captionPages(text, 12)
    expect(pages.flat().join('')).toBe(text)
    expect(pages.length).toBeGreaterThan(1)
    expect(pages.every((page) => page.length <= 2 && page.every((line) => [...line].length <= 12))).toBe(true)
    expect(pages[0][0]).toBe('我们做过最大的。')
})
