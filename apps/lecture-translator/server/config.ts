import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Config } from './types.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

/** apps/lecture-translator 目录,作为默认 DATA_DIR 的锚点 */
export const APP_ROOT = path.resolve(__dirname, '..')

export function defaultConfig(): Config {
    return {
        provider: {
            baseURL: 'https://api.deepseek.com/v1',
            apiKey: '',
            model: 'deepseek-chat',
            temperature: 0.2,
        },
        glossary: {},
        chunkTokens: 2000,
        translateConcurrency: 2,
        videoQuality: 720,
        whisper: {
            model: 'small',
            device: 'auto',
            computeType: 'auto',
            language: 'en',
        },
        ytdlpPath: '',
        cookiesFile: '',
        proxy: '',
        keepDays: 7,
        maxJobDurationSec: 10800,
        accessToken: '',
    }
}

function isObject(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** 深合并:file 里的值覆盖 defaults(仅限同类型键) */
function mergeConfig(defaults: Config, file: Record<string, unknown>): Config {
    const out: Config = structuredClone(defaults)
    const defaultsRecord = defaults as unknown as Record<string, unknown>
    const outRecord = out as unknown as Record<string, unknown>
    for (const key of Object.keys(defaultsRecord)) {
        const value = file[key]
        if (value === undefined) continue
        if (key === 'glossary' && isObject(value)) {
            out.glossary = Object.fromEntries(Object.entries(value).filter((entry): entry is [string, string] => typeof entry[1] === 'string'))
        } else if (isObject(value) && isObject(defaultsRecord[key])) {
            outRecord[key] = mergeSection(defaultsRecord[key] as Record<string, unknown>, value)
        } else if (typeof value === typeof defaultsRecord[key]) {
            outRecord[key] = value
        }
    }
    return out
}

function mergeSection(defaults: Record<string, unknown>, file: Record<string, unknown>): Record<string, unknown> {
    const out: Record<string, unknown> = { ...defaults }
    for (const key of Object.keys(defaults)) {
        const value = file[key]
        if (value !== undefined && typeof value === typeof defaults[key]) {
            out[key] = value
        }
    }
    return out
}

export function maskKey(apiKey: string): string {
    if (!apiKey) return ''
    return '••••' + apiKey.slice(-4)
}

export class ConfigManager {
    readonly dataDir: string
    readonly configPath: string
    private cfg: Config

    constructor() {
        this.dataDir = process.env.DATA_DIR || path.join(APP_ROOT, 'data')
        this.configPath = process.env.CONFIG_PATH || path.join(this.dataDir, 'config.json')
        this.cfg = this.load()
    }

    load(): Config {
        let fileCfg: Record<string, unknown> = {}
        if (fs.existsSync(this.configPath)) {
            try {
                const raw = JSON.parse(fs.readFileSync(this.configPath, 'utf-8'))
                if (isObject(raw)) fileCfg = raw
            } catch (e) {
                console.error(`配置文件 ${this.configPath} 解析失败,使用默认配置:`, e)
            }
        }
        const cfg = mergeConfig(defaultConfig(), fileCfg)
        // 环境变量覆盖(云部署友好)
        if (process.env.ACCESS_TOKEN !== undefined) cfg.accessToken = process.env.ACCESS_TOKEN
        if (process.env.YTDLP_PATH !== undefined) cfg.ytdlpPath = process.env.YTDLP_PATH
        return cfg
    }

    current(): Config {
        return this.cfg
    }

    save(next: Config): void {
        fs.mkdirSync(path.dirname(this.configPath), { recursive: true })
        const tmp = this.configPath + '.tmp'
        fs.writeFileSync(tmp, JSON.stringify(next, null, 4), { encoding: 'utf-8', mode: 0o600 })
        fs.renameSync(tmp, this.configPath)
        fs.chmodSync(this.configPath, 0o600)
        this.cfg = next
    }
}
