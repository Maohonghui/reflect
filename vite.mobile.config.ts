import { resolve } from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

/**
 * Standalone web build wrapped by Capacitor for Android.
 * It shares the same React UI and shared domain logic as the Electron app,
 * while `mobile-api.ts` replaces the Electron preload bridge at runtime.
 */
export default defineConfig({
  root: resolve(__dirname, 'src/renderer'),
  base: './',
  plugins: [react()],
  resolve: {
    alias: {
      '@shared': resolve(__dirname, 'src/shared'),
      '@renderer': resolve(__dirname, 'src/renderer/src')
    }
  },
  build: {
    outDir: resolve(__dirname, 'mobile/www'),
    emptyOutDir: true,
    target: 'es2020',
    chunkSizeWarningLimit: 3000,
    rollupOptions: {
      input: resolve(__dirname, 'src/renderer/index.html')
    }
  }
})
