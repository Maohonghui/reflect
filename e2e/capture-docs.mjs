/**
 * Capture clean desktop screenshots for README/documentation.
 * Uses an isolated data directory and never touches real user data.
 * Usage: node e2e/capture-docs.mjs  (after `npm run dist` or `npm run build`)
 */
import { _electron as electron } from '@playwright/test'
import { mkdirSync, rmSync } from 'node:fs'
import { resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
const dataDir = resolve(root, '.e2e-data', 'docs')
const outDir = resolve(root, 'docs', 'screenshots')
const exe = process.env.REFLECT_E2E_EXE?.trim()
const cleanEnv = Object.fromEntries(
  Object.entries(process.env).filter(([key]) => !key.startsWith('DEEPSEEK_'))
)

rmSync(dataDir, { recursive: true, force: true })
mkdirSync(dataDir, { recursive: true })
mkdirSync(outDir, { recursive: true })

const app = await electron.launch(
  exe
    ? { executablePath: resolve(root, exe), args: [], cwd: root, env: { ...cleanEnv, REFLECT_DATA_DIR: dataDir } }
    : { args: ['.'], cwd: root, env: { ...cleanEnv, REFLECT_DATA_DIR: dataDir } }
)

try {
  const page = await app.firstWindow()
  await page.waitForLoadState('domcontentloaded')
  await page.waitForTimeout(900)

  // Seed a realistic day only inside the isolated documentation database.
  const seeded = await page.evaluate(async () => {
    const day = (hour, minute = 0) => new Date(2026, 11, 21, hour, minute).getTime()
    const results = [
      await window.reflect.entries.create({
        categoryId: 'preset-work',
        startAt: day(8),
        endAt: day(10),
        note: '写 Reflect 的时间记录与同步模块'
      }),
      await window.reflect.entries.create({
        categoryId: 'preset-guitar',
        startAt: day(10),
        endAt: day(11),
        note: '练了一会儿最喜欢的曲子'
      }),
      await window.reflect.entries.create({
        categoryId: 'preset-fitness',
        startAt: day(13),
        endAt: day(14, 30),
        note: '散步和拉伸，让身体松下来'
      })
    ]
    return results.map((item) => item.ok)
  })
  if (seeded.some((ok) => !ok)) throw new Error('Failed to seed documentation data: ' + JSON.stringify(seeded))

  // Seeding went through IPC directly, so reload to refresh React Query's cache.
  await page.reload()
  await page.waitForLoadState('domcontentloaded')
  await page.waitForTimeout(1000)

  await page.getByRole('link', { name: '时间记录', exact: true }).click()
  await page.waitForTimeout(700)
  await page.screenshot({ path: resolve(outDir, 'time.png') })

  await page.getByRole('link', { name: '时间分析', exact: true }).click()
  await page.waitForTimeout(850)
  await page.screenshot({ path: resolve(outDir, 'analytics.png') })

  await page.getByRole('link', { name: /AI 复盘/ }).click()
  await page.waitForTimeout(600)
  await page.getByRole('button', { name: '配置 DeepSeek（可选）' }).click()
  await page.getByText('DeepSeek 连接设置').waitFor()
  await page.waitForTimeout(450)
  await page.screenshot({ path: resolve(outDir, 'ai.png') })

  await page.getByRole('link', { name: '设置', exact: true }).click()
  await page.waitForTimeout(750)
  await page.screenshot({ path: resolve(outDir, 'settings.png') })

  console.log('Documentation screenshots updated:', outDir)
} finally {
  await app.close().catch(() => {})
  rmSync(dataDir, { recursive: true, force: true })
}
