/**
 * Regenerates the README screenshots from the seeded AI demo workspace.
 * Run `node e2e/verify.mjs` first so `.e2e-data/ai` contains sample entries.
 */
import { _electron as electron } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
const dataDir = resolve(root, '.e2e-data', 'ai')
const outDir = resolve(root, 'docs', 'screenshots')
mkdirSync(outDir, { recursive: true })

const env = Object.fromEntries(
  Object.entries(process.env).filter(([key]) => !key.startsWith('DEEPSEEK_'))
)
const app = await electron.launch({
  args: ['.'],
  cwd: root,
  env: { ...env, REFLECT_DATA_DIR: dataDir }
})
try {
  const page = await app.firstWindow()
  await page.waitForLoadState('domcontentloaded')
  await page.waitForTimeout(1_000)
  await page.screenshot({ path: resolve(outDir, 'time.png') })

  await page.getByRole('link', { name: /时间分析/ }).click()
  await page.waitForTimeout(750)
  await page.screenshot({ path: resolve(outDir, 'analytics.png') })

  await page.getByRole('link', { name: /Todo/ }).click()
  await page.waitForTimeout(750)
  await page.screenshot({ path: resolve(outDir, 'goals.png') })

  await page.getByRole('link', { name: /AI 复盘/ }).click()
  await page.waitForTimeout(1_000)
  const settingsButton = page.getByRole('button', { name: 'AI 设置', exact: true })
  if (await settingsButton.isVisible().catch(() => false)) await settingsButton.click()
  await page.waitForTimeout(500)
  await page.screenshot({ path: resolve(outDir, 'ai.png') })

  await page.getByRole('link', { name: /设置/ }).last().click()
  await page.waitForTimeout(750)
  await page.screenshot({ path: resolve(outDir, 'settings.png') })
  console.log('Screenshots written to', outDir)
} finally {
  await app.close().catch(() => {})
}
