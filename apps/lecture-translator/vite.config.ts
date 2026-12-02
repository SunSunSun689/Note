import { defineConfig } from 'vite'
import { existsSync } from 'node:fs'
import react from '@vitejs/plugin-react'

export default defineConfig({
    root: 'client',
    define: {
        __ANDROID_SHARE_AVAILABLE__: JSON.stringify(existsSync(new URL('./client/public/downloads/focus-share.apk', import.meta.url))),
    },
    plugins: [react()],
    build: {
        outDir: 'dist',
        emptyOutDir: true,
    },
    server: {
        port: 5173,
        proxy: {
            '/api': 'http://127.0.0.1:8931',
            '/media': 'http://127.0.0.1:8931',
        },
    },
})
