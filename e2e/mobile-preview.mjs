import { chromium } from '@playwright/test'
import { mkdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import assert from 'node:assert/strict'

const url = process.env.MOBILE_PREVIEW_URL || 'http://127.0.0.1:4173'
const shots = resolve('e2e', 'mobile-shots')
mkdirSync(shots, { recursive: true })

const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.EDGE_PATH || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'
})
const context = await browser.newContext({
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 2,
  isMobile: true,
  hasTouch: true,
  locale: 'zh-CN',
  timezoneId: 'Asia/Shanghai'
})
const page = await context.newPage()
const errors = []
page.on('console', (message) => {
  if (message.type() === 'error') errors.push(`console: ${message.text()}`)
})
page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`))

async function checkLayout(label) {
  const metrics = await page.evaluate(() => ({
    innerWidth: window.innerWidth,
    scrollWidth: document.documentElement.scrollWidth,
    sidebarDisplay: getComputedStyle(document.querySelector('.sidebar')).display,
    tabbarDisplay: getComputedStyle(document.querySelector('.mobile-tabbar')).display,
    tabbarRect: document.querySelector('.mobile-tabbar').getBoundingClientRect().toJSON()
  }))
  console.log(label, JSON.stringify(metrics))
  assert.equal(metrics.sidebarDisplay, 'none')
  assert.equal(metrics.tabbarDisplay, 'flex')
  assert.ok(metrics.scrollWidth <= metrics.innerWidth + 1, `${label} has horizontal overflow`)
  assert.ok(metrics.tabbarRect.bottom <= 845)
}

await page.goto(url, { waitUntil: 'networkidle' })
await page.locator('h1.page-title').waitFor()
assert.equal((await page.locator('h1.page-title').innerText()).trim(), '时间账本')
await page.evaluate(() => window.localStorage.clear())
await page.reload({ waitUntil: 'networkidle' })
await page.locator('h1.page-title').waitFor()
await page.waitForTimeout(450)
await checkLayout('time-empty')
await page.screenshot({ path: resolve(shots, '01-time-empty.png') })

await page.getByRole('button', { name: /记下这段时间/ }).click()
await page.locator('.modal').waitFor()
await page.waitForTimeout(350)
const sheetRadius = await page.locator('.modal').evaluate((el) => getComputedStyle(el).borderRadius)
console.log('modal radius:', sheetRadius)
await page.screenshot({ path: resolve(shots, '02-entry-sheet.png') })

const today = await page.evaluate(() => {
  const d = new Date()
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
})
await page.getByRole('button', { name: '工作', exact: true }).click()
await page.getByLabel('开始日期').fill(today)
await page.getByLabel('开始时间').fill('08:00')
await page.getByLabel('结束日期').fill(today)
await page.getByLabel('结束时间').fill('09:00')
await page.locator('.modal textarea').fill('手机上记下的一小时专注工作')
await page.getByRole('button', { name: '保存这段记录' }).click()
await page.locator('.modal').waitFor({ state: 'detached' })
await page.getByText('手机上记下的一小时专注工作').waitFor()
await page.waitForTimeout(400)
await checkLayout('time-with-entry')
await page.screenshot({ path: resolve(shots, '03-time-entry.png') })

// Mobile adapter data must survive a reload.
await page.reload({ waitUntil: 'networkidle' })
await page.getByText('手机上记下的一小时专注工作').waitFor()
console.log('mobile persistence after reload: ok')

await page.locator('.mobile-tabbar').getByRole('link', { name: '分析' }).click()
await page.locator('.analytics-pie-panel').waitFor()
await page.waitForTimeout(700)
await checkLayout('analytics')
await page.screenshot({ path: resolve(shots, '04-analytics.png'), fullPage: true })

await page.locator('.mobile-tabbar').getByRole('link', { name: '复盘' }).click()
await page.getByRole('button', { name: '生成本地周报' }).waitFor()
await page.waitForTimeout(450)
await checkLayout('ai-before')
await page.screenshot({ path: resolve(shots, '05-ai-before.png'), fullPage: true })
await page.getByRole('button', { name: '生成本地周报' }).click()
await page.locator('article.report-card').waitFor()
await page.waitForTimeout(600)
assert.equal((await page.locator('article.report-card').innerText()).includes('本地规则'), true)
await page.locator('article.report-card').scrollIntoViewIfNeeded()
// Let the transient success toast fade so the captured report stays unobstructed.
await page.waitForTimeout(4000)
await checkLayout('ai-report')
await page.screenshot({ path: resolve(shots, '06-ai-report.png') })
await page.locator('article.report-card').screenshot({ path: resolve(shots, '07-ai-report-card.png') })

await page.locator('.mobile-tabbar').getByRole('link', { name: '行动' }).click()
await page.locator('.goal-page').waitFor()
await page.waitForTimeout(350)
await checkLayout('goals')
await page.screenshot({ path: resolve(shots, '08-goals-empty.png') })
await page.locator('#goal-new-title').fill('周末整理手机端同步文件')
await page.locator('#goal-new-minutes').fill('30')
await page.locator('#goal-new-reason').fill('周末留出半小时，把这一周的资料归好')
await page.locator('.goal-add-submit').click()
await page.getByText('周末整理手机端同步文件').waitFor()
await page.locator('.goal-progress-toggle').click()
await page.locator('.goal-progress-panel').waitFor()
await page.locator('.goal-progress-input-row .input').fill('已导出手机同步文件，等待电脑端导入')
await page.locator('.goal-progress-submit').click()
await page.locator('.goal-stage-text').filter({ hasText: '已导出手机同步文件，等待电脑端导入' }).waitFor({ timeout: 8000 })
await page.locator('.goal-progress-panel').scrollIntoViewIfNeeded()
await page.waitForTimeout(4300)
await page.screenshot({ path: resolve(shots, '09-goals-item.png') })

await page.locator('.mobile-tabbar').getByRole('link', { name: '设置' }).click()
await page.locator('.sync-panel').waitFor()
await page.waitForTimeout(4000)
await checkLayout('settings')
await page.screenshot({ path: resolve(shots, '10-settings-top.png') })
await page.locator('.sync-panel').scrollIntoViewIfNeeded()
await page.waitForTimeout(300)
await page.screenshot({ path: resolve(shots, '11-settings-sync.png') })

// Plaintext export as a real browser download, then import it into a cleared workspace.
const exportPath = resolve(shots, 'shijian-sync-mobile-export.json')
const downloadPromise = page.waitForEvent('download')
await page.getByRole('button', { name: '导出明文文件' }).click()
const download = await downloadPromise
assert.equal(download.suggestedFilename(), 'shijian-sync.json')
await download.saveAs(exportPath)
const exported = JSON.parse(readFileSync(exportPath, 'utf8'))
assert.equal(exported.format, 'shijian-sync')
assert.equal(exported.version, 3)
assert.equal(exported.entries.length, 1)
assert.equal(exported.entries[0].note, '手机上记下的一小时专注工作')
assert.equal(exported.commitments.length, 1)
assert.equal(exported.commitments[0].currentStage, '已导出手机同步文件，等待电脑端导入')
assert.equal(exported.commitmentProgress.length, 1)
assert.equal(exported.commitmentProgress[0].text, '已导出手机同步文件，等待电脑端导入')
assert.equal(exported.reports.length, 1)
assert.equal(exported.reports[0].model, '本地规则')
assert.equal(JSON.stringify(exported).includes('apiKey'), false)
assert.equal(JSON.stringify(exported).includes('encryptedKey'), false)
console.log('plaintext export verified:', JSON.stringify({ entries: exported.entries.length, commitments: exported.commitments.length, progress: exported.commitmentProgress.length, reports: exported.reports.length }))

await page.evaluate(() => window.localStorage.clear())
await page.goto(url, { waitUntil: 'networkidle' })
await page.locator('h1.page-title').waitFor()
await page.locator('.mobile-tabbar').getByRole('link', { name: '设置' }).click()
await page.locator('.sync-panel').waitFor()
const chooserPromise = page.waitForEvent('filechooser')
await page.getByRole('button', { name: '导入明文文件' }).click()
const chooser = await chooserPromise
await chooser.setFiles(exportPath)
await page.locator('.toast').filter({ hasText: '并合并：新增 4' }).waitFor({ timeout: 8000 })
const restored = await page.evaluate(() => JSON.parse(window.localStorage.getItem('reflect.mobile.db.v1')))
assert.equal(restored.entries.length, 1)
assert.equal(restored.commitments.length, 1)
assert.equal(restored.commitments[0].currentStage, '已导出手机同步文件，等待电脑端导入')
assert.equal(restored.commitmentProgress.length, 1)
assert.equal(restored.reports.length, 1)
console.log('plaintext import and merge into cleared workspace: ok')

await page.locator('.mobile-tabbar').getByRole('link', { name: '记录' }).click()
await page.getByText('手机上记下的一小时专注工作').waitFor()
console.log('imported entry visible in timeline: ok')

console.log('ERRORS:', JSON.stringify(errors))
assert.equal(errors.length, 0)
await browser.close()
console.log('MOBILE PREVIEW PASSED')
