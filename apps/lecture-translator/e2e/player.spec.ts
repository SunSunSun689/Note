import { test, expect } from '@playwright/test'
import { spawn, execFileSync } from 'node:child_process'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createInterface } from 'node:readline'
import { JobStore } from '../dist-server/services/jobStore.js'

test('分享后登录、复用任务并从指定时间播放，字幕就绪可切回源视频', async ({ page, browser }) => {
    const dataDir = mkdtempSync(path.join(tmpdir(), 'lecture-player-'))
    const store = new JobStore(dataDir)
    const job = store.create('https://youtu.be/HtSuA80QTyo')
    const dir = store.jobDir(job.id)
    job.title = '示例课程'
    job.status = 'running'
    store.write(job)
    const segments = [
        { start: 0, end: 2, text: 'First line.' },
        { start: 2, end: 4, text: 'Second line.' },
    ]
    writeFileSync(path.join(dir, 'segments.json'), JSON.stringify({ source: 'youtube', segments }))
    let finishTranslation = () => {}
    const release = new Promise<void>((resolve) => {
        finishTranslation = resolve
    })
    const provider = createServer(async (_req, res) => {
        await release
        res.setHeader('Content-Type', 'application/json')
        res.end(JSON.stringify({ choices: [{ message: { content: '{"0":"第一行。","1":"第二行。"}' } }] }))
    }).listen(0, '127.0.0.1')
    await once(provider, 'listening')
    const providerAddress = provider.address()
    if (!providerAddress || typeof providerAddress === 'string') throw Error('missing port')
    writeFileSync(
        path.join(dataDir, 'config.json'),
        JSON.stringify({
            provider: { baseURL: 'http://127.0.0.1:' + providerAddress.port, apiKey: 'fixture' },
        })
    )
    execFileSync('ffmpeg', [
        '-loglevel',
        'error',
        '-f',
        'lavfi',
        '-i',
        'color=s=160x90:d=4',
        '-c:v',
        'libvpx-vp9',
        path.join(dir, 'video.mp4'),
    ])
    const server = spawn(process.execPath, ['dist-server/index.js'], {
        env: {
            ...process.env,
            DATA_DIR: dataDir,
            CONFIG_PATH: path.join(dataDir, 'config.json'),
            ACCESS_TOKEN: 'test-token',
            HOST: '127.0.0.1',
            PORT: '0',
        },
        stdio: ['ignore', 'pipe', 'inherit'],
    })
    try {
        let address = ''
        for await (const line of createInterface({ input: server.stdout })) {
            const match = /http:\/\/127\.0\.0\.1:\d+/.exec(line)
            if (match) {
                address = match[0]
                break
            }
        }
        expect(address).toBeTruthy()
        await page.goto(address + '/share?text=' + encodeURIComponent('课程 https://youtu.be/HtSuA80QTyo?t=1'))
        await page.getByLabel('访问令牌').fill('test-token')
        await page.getByRole('button', { name: '进入课程同传' }).click()
        const player = page.locator('video')
        await expect(page).toHaveURL(address + '/watch/' + job.id + '?t=1')
        await expect(page.getByRole('status')).toContainText('正在翻译简体中文字幕')
        await expect(page.getByRole('link', { name: '回 YouTube' })).toHaveAttribute('href', /[?&]t=1s/)
        await expect.poll(() => player.evaluate((el: HTMLVideoElement) => el.currentTime)).toBe(1)
        await player.evaluate((el: HTMLVideoElement) => {
            el.currentTime = 1.4
        })
        finishTranslation()
        await expect(page.getByRole('status')).toHaveText('中文字幕已就绪')
        await expect.poll(() => player.evaluate((el: HTMLVideoElement) => el.currentTime)).toBeCloseTo(1.4)
        const activeCaption = () =>
            player.evaluate((el: HTMLVideoElement) => {
                const showing = Array.from(el.textTracks).find((track) => track.mode === 'showing')
                return [showing?.language, (showing?.activeCues?.[0] as VTTCue)?.text]
            })
        await player.evaluate(async (el: HTMLVideoElement) => {
            await el.play()
        })
        await expect.poll(activeCaption).toEqual(['zh', '第一行。'])
        await player.evaluate((el: HTMLVideoElement) => el.pause())
        await player.evaluate((el: HTMLVideoElement) => {
            el.currentTime = 2.5
        })
        await expect.poll(activeCaption).toEqual(['zh', '第二行。'])
        await expect(page.locator('.transcript')).toHaveCount(0)
        for (const [button, label] of [
            ['中文', 'zh'],
            ['English', 'en'],
            ['关', ''],
            ['双语', 'bilingual'],
        ]) {
            await page.getByRole('button', { name: button, exact: true }).click()
            await expect
                .poll(() =>
                    player.evaluate(
                        (el: HTMLVideoElement) =>
                            Array.from(el.textTracks).find((track) => track.mode === 'showing')?.label || ''
                    )
                )
                .toBe(label)
        }
        const phone = await browser.newContext({
            userAgent: 'Mozilla/5.0 (Linux; Android 13) Chrome/120 Mobile Safari/537.36',
            viewport: { width: 393, height: 850 },
        })
        try {
            const mobile = await phone.newPage()
            await mobile.addInitScript(() => localStorage.setItem('lecture-token', 'test-token'))
            // 模拟系统播放器无法显示独立 VTT 轨道。
            await mobile.route('**/*.vtt*', (route) => route.abort())
            await mobile.route('**/mobile-video', (route) => route.fulfill({ status: 503, body: '{}' }))
            await mobile.goto(address + '/watch/' + job.id + '?t=1')
            const caption = mobile.locator('.video-caption')
            await expect(caption).toHaveText('第一行。')
            await mobile.locator('video').evaluate((el: HTMLVideoElement) => {
                el.currentTime = 2.5
            })
            await expect(caption).toHaveText('第二行。')
            await expect(mobile.getByRole('button', { name: '退出全屏' })).toBeVisible()
            await mobile.getByRole('button', { name: '▶ 播放' }).click()
            await expect.poll(() => mobile.locator('video').evaluate((el: HTMLVideoElement) => !el.paused)).toBe(true)
            await mobile.locator('video').evaluate((el: HTMLVideoElement) => el.pause())
            await expect
                .poll(() =>
                    caption.evaluate(
                        (el) => !!el.closest('.caption-player.expanded') && el.getBoundingClientRect().height > 0
                    )
                )
                .toBe(true)
            await mobile.getByRole('button', { name: '退出全屏' }).click()
            await mobile.getByRole('button', { name: 'English', exact: true }).click()
            await expect(caption).toHaveText('Second line.')
            await mobile.getByRole('button', { name: '关', exact: true }).click()
            await expect(caption).toHaveCount(0)
        } finally {
            await phone.close()
        }
        const baked = await page.request.post(address + '/api/jobs/' + job.id + '/mobile-video', {
            headers: { Authorization: 'Bearer test-token' },
        })
        expect(baked.ok()).toBe(true)
        const url = (await baked.json()).url
        const range = await page.request.get(address + url, {
            headers: { Authorization: 'Bearer test-token', Range: 'bytes=0-15' },
        })
        expect(range.status()).toBe(206)
        expect((await range.body()).length).toBe(16)
        await page.route('https://youtu.be/**', (route) => route.fulfill({ body: 'YouTube' }))
        await page.route('https://www.youtube.com/**', (route) => route.fulfill({ body: 'YouTube' }))
        await page.getByRole('link', { name: '回 YouTube' }).click()
        await expect(page).toHaveURL(/HtSuA80QTyo.*[?&]t=2s/)
        expect(store.list()).toHaveLength(1)
    } finally {
        finishTranslation()
        provider.close()
        if (server.exitCode === null && server.signalCode === null) {
            const exited = once(server, 'exit')
            server.kill()
            await exited
        }
        rmSync(dataDir, { recursive: true, force: true })
    }
})
