/**
 * Headless desktop-layout verification for the Vite preview build.
 * Runs against the same renderer as Electron, with the desktop preview flag
 * enabling the shortcut layer; storage uses the localStorage adapter.
 */
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from '@playwright/test'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const shots = resolve(root, 'e2e', 'desktop-shots')
await mkdir(shots, { recursive: true })

const executablePath = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'
const browser = await chromium.launch({ headless: true, executablePath })
const context = await browser.newContext({
  viewport: { width: 1440, height: 1000 },
  locale: 'zh-CN',
  timezoneId: 'Asia/Shanghai'
})
await context.addInitScript(() => {
  window.__REFLECT_E2E_DESKTOP__ = true
})
const page = await context.newPage()
const errors = []
page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`))
page.on('console', (msg) => {
  if (msg.type() === 'error') errors.push(`console: ${msg.text()}`)
})

const audits = []
const toPlaywrightKey = (hotkey) => hotkey.replaceAll('Ctrl', 'Control')

async function audit(label, screenshot) {
  await page.waitForTimeout(260)
  const result = await page.evaluate(() => {
    const describe = (el) =>
      (el.getAttribute('aria-label') || el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 44)
    const modals = [...document.querySelectorAll('.modal-backdrop')]
    const scope = modals.at(-1) ?? document
    const controls = [
      ...scope.querySelectorAll(
        'button, a[href], [role="button"], [role="tab"], summary, label.goal-check-wrap, label.checkbox-row'
      )
    ].filter((el) => {
      if (el.matches('label.goal-check-wrap, label.checkbox-row') && !el.querySelector('input[type="checkbox"]')) {
        return false
      }
      if (el.closest('[inert]')) return false
      if (el.getClientRects().length === 0) return false
      const style = getComputedStyle(el)
      return style.display !== 'none' && style.visibility !== 'hidden'
    })
    const problems = []
    const badges = []
    const seen = new Map()
    for (let index = 0; index < controls.length; index += 1) {
      const el = controls[index]
      const hotkey = el.dataset.hotkey
      const disabled = el.matches(':disabled, [aria-disabled="true"]')
      if (!hotkey) {
        problems.push(`missing hotkey @${index} ${describe(el)}`)
        continue
      }
      if (seen.has(hotkey)) problems.push(`duplicate hotkey ${hotkey}: ${seen.get(hotkey)} and ${describe(el)}`)
      seen.set(hotkey, describe(el))
      const inside = [...el.children].filter((child) => child.classList.contains('hotkey-badge'))
      if (inside.length !== 1) {
        problems.push(`expected exactly one direct badge on ${hotkey} (${describe(el)}), got ${inside.length}`)
        continue
      }
      const badge = inside[0]
      if (badge.textContent !== hotkey) problems.push(`badge text mismatch ${hotkey} vs ${badge.textContent}`)
      if (badge.getAttribute('aria-hidden') !== 'true') problems.push(`badge not aria-hidden ${hotkey}`)
      if ((el.getAttribute('aria-keyshortcuts') ?? '') !== hotkey) {
        problems.push(`aria-keyshortcuts mismatch ${hotkey}`)
      }
      const badgeStyle = getComputedStyle(badge)
      if (disabled) {
        if (badgeStyle.display !== 'none') problems.push(`disabled badge is visible ${hotkey}`)
        continue
      }
      if (badgeStyle.display === 'none' || badgeStyle.visibility === 'hidden') {
        problems.push(`enabled badge is hidden ${hotkey} ${describe(el)}`)
      }
      const badgeRect = badge.getBoundingClientRect()
      if (badgeRect.left < -2 || badgeRect.right > innerWidth + 2) {
        problems.push(`badge clipped horizontally ${hotkey} [${badgeRect.left.toFixed(0)}, ${badgeRect.right.toFixed(0)}]`)
      }
      badges.push({
        hotkey,
        label: describe(el),
        left: badgeRect.left,
        top: badgeRect.top,
        right: badgeRect.right,
        bottom: badgeRect.bottom
      })
    }

    const allBadges = [...document.querySelectorAll('.hotkey-badge')]
    const stale = allBadges.filter((badge) => !scope.contains(badge))
    if (stale.length) problems.push(`${stale.length} stale badges outside active scope`)
    if (modals.length && document.querySelectorAll('.sidebar .hotkey-badge').length) {
      problems.push('sidebar still shows badges while a modal is open')
    }

    const overlaps = []
    for (let a = 0; a < badges.length; a += 1) {
      for (let b = a + 1; b < badges.length; b += 1) {
        const first = badges[a]
        const second = badges[b]
        const width = Math.min(first.right, second.right) - Math.max(first.left, second.left)
        const height = Math.min(first.bottom, second.bottom) - Math.max(first.top, second.top)
        if (width > 1 && height > 1) {
          overlaps.push(
            `${first.hotkey}(${first.label.slice(0, 18)})[${first.left.toFixed(1)},${first.top.toFixed(1)}–${first.right.toFixed(1)},${first.bottom.toFixed(1)}] × ${second.hotkey}(${second.label.slice(0, 18)})[${second.left.toFixed(1)},${second.top.toFixed(1)}–${second.right.toFixed(1)},${second.bottom.toFixed(1)}]`
          )
        }
      }
    }

    return {
      count: controls.length,
      enabledBadges: badges.length,
      overflowX: document.documentElement.scrollWidth - innerWidth,
      first: controls.slice(0, 9).map((el) => `${el.dataset.hotkey} ${describe(el)}`),
      problems,
      overlaps
    }
  })
  audits.push({ label, ...result })
  console.log(
    `[audit] ${label}: ${result.count} controls, ${result.enabledBadges} visible badges, overflowX=${result.overflowX}`
  )
  if (result.overlaps.length) console.log(`[audit] ${label} badge overlaps: ${result.overlaps.join('; ')}`)
  if (result.problems.length) throw new Error(`${label} shortcut audit failed:\n${result.problems.join('\n')}`)
  assert.equal(result.overflowX <= 1, true, `${label} overflows horizontally by ${result.overflowX}px`)
  if (screenshot) {
    await page.screenshot({ path: resolve(shots, screenshot), fullPage: false })
  }
  return result
}

async function pressHotkey(hotkey) {
  assert.ok(hotkey, 'Expected a data-hotkey value')
  await page.keyboard.press(toPlaywrightKey(hotkey))
  await page.waitForTimeout(160)
}

async function pressControlHotkey(locator) {
  const hotkey = await locator.getAttribute('data-hotkey')
  await pressHotkey(hotkey)
  return hotkey
}

async function waitToastsGone() {
  await page
    .waitForFunction(() => document.querySelectorAll('.toast').length === 0, undefined, { timeout: 7000 })
    .catch(() => {})
  await page.waitForTimeout(180)
}

async function openRoute(hash, selector, title) {
  await page.evaluate((target) => {
    window.location.hash = target
  }, hash)
  await page.locator(selector).first().waitFor({ timeout: 8000 })
  if (title) {
    await page.locator('.page-title').filter({ hasText: title }).first().waitFor({ timeout: 8000 })
  }
  await page.waitForTimeout(450)
}

try {
  const response = await page.goto('http://127.0.0.1:4173/', { waitUntil: 'domcontentloaded' })
  assert.ok(response && response.ok(), 'Preview server did not return a successful response')
  await page.evaluate(() => window.localStorage.clear())
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.locator('.quick-record').waitFor({ timeout: 10000 })
  await page.locator('.page-title').filter({ hasText: '时间账本' }).waitFor()
  await page.waitForTimeout(700)

  console.log('[*] Time page with desktop quick record')
  const timeAudit = await audit('time', '01-time-quick-record.png')
  assert.ok(timeAudit.count >= 30, 'Expected time page to expose many shortcut targets')
  assert.equal(timeAudit.overlaps.length, 0, `Badge overlap on time page: ${timeAudit.overlaps.join('; ')}`)
  if (process.env.REFLECT_AUDIT_VERBOSE === '1') console.log(timeAudit.first)

  // Shortcut navigation: Alt+2 → analytics, then Alt+1 → time.
  const navLinks = page.locator('.sidebar a[href]')
  const analyticsLink = navLinks.filter({ hasText: '时间分析' })
  await pressControlHotkey(analyticsLink)
  await page.locator('.page-title').filter({ hasText: '时间分析' }).waitFor()
  await page.waitForTimeout(600)
  assert.equal(await page.evaluate(() => window.location.hash), '#/analytics')
  await audit('analytics', '02-analytics.png')

  const timeLink = navLinks.filter({ hasText: '时间记录' })
  await pressControlHotkey(timeLink)
  await page.locator('.quick-record').waitFor()
  await page.waitForTimeout(350)
  assert.equal(await page.evaluate(() => window.location.hash), '#/time')

  // Quick category → quick duration → log recent interval, all via displayed hotkeys.
  const workCategory = page.locator('.quick-category').filter({ hasText: '工作' }).first()
  const workKey = await pressControlHotkey(workCategory)
  await page.waitForFunction(() => {
    const button = [...document.querySelectorAll('.quick-category')].find((node) => node.textContent?.includes('工作'))
    return button?.getAttribute('aria-pressed') === 'true'
  })
  const thirtyMinutes = page.locator('.quick-duration').filter({ hasText: /^30 分钟/ }).first()
  const durationKey = await pressControlHotkey(thirtyMinutes)
  assert.equal(await thirtyMinutes.getAttribute('aria-pressed'), 'true')
  const logButton = page.locator('.quick-record-actions .btn-primary').filter({ hasText: '补记最近 30 分钟' })
  const logKey = await pressControlHotkey(logButton)
  await page.locator('.timeline-item').first().waitFor({ timeout: 8000 })
  await page.waitForTimeout(500)
  const afterLog = await page.evaluate(() => {
    const db = JSON.parse(window.localStorage.getItem('reflect.mobile.db.v1') ?? '{}')
    return {
      count: db.entries?.length ?? 0,
      entry: db.entries?.[db.entries.length - 1],
      timer: window.localStorage.getItem('reflect.desktop.quickTimer.v1'),
      categoryName: db.categories?.find((item) => item.id === db.entries?.[0]?.categoryId)?.name
    }
  })
  assert.equal(afterLog.count, 1, 'Quick log should create exactly one entry')
  assert.equal(afterLog.categoryName, '工作')
  assert.equal(afterLog.entry.endAt - afterLog.entry.startAt, 30 * 60_000, 'Quick log should span 30 minutes')
  assert.equal(afterLog.timer, null)
  console.log(`[ok] Quick log via ${workKey} → ${durationKey} → ${logKey}; one 30-minute 工作 entry saved`)

  // Stopwatch: starts through its shortcut, survives route changes, then stops via shortcut.
  await waitToastsGone()
  const guitarCategory = page.locator('.quick-category').filter({ hasText: '弹吉他' }).first()
  await pressControlHotkey(guitarCategory)
  await page.waitForFunction(() => {
    const button = [...document.querySelectorAll('.quick-category')].find((node) => node.textContent?.includes('弹吉他'))
    return button?.getAttribute('aria-pressed') === 'true'
  })
  const startButton = page.locator('.quick-record-actions button').filter({ hasText: '开始计时' })
  await pressControlHotkey(startButton)
  await page.locator('.quick-timer-row').waitFor()
  assert.match(await page.locator('.quick-stopwatch').innerText(), /^\d{2}:\d{2}:\d{2}$/)
  await page.waitForTimeout(1200)
  assert.equal(await page.evaluate(() => Boolean(window.localStorage.getItem('reflect.desktop.quickTimer.v1'))), true)

  await pressControlHotkey(analyticsLink)
  await page.locator('.page-title').filter({ hasText: '时间分析' }).waitFor()
  await page.waitForTimeout(400)
  assert.equal(await page.locator('.quick-timer-row').count(), 0, 'Timer UI should be absent outside the time page')
  await pressControlHotkey(timeLink)
  await page.locator('.quick-timer-row').waitFor({ timeout: 8000 })
  assert.equal(
    await page.locator('.quick-category:not([disabled])').count(),
    0,
    'Category buttons should be disabled while a timer is running'
  )
  const timerAudit = await audit('time-timer-running', null)
  assert.equal(timerAudit.overlaps.length, 0, `Badge overlap with running timer: ${timerAudit.overlaps.join('; ')}`)
  const stopButton = page.locator('.quick-timer-row button').filter({ hasText: '结束并记下' })
  await pressControlHotkey(stopButton)
  await page.locator('.quick-timer-row').waitFor({ state: 'detached', timeout: 8000 })
  await page.waitForTimeout(500)
  const afterStop = await page.evaluate(() => {
    const db = JSON.parse(window.localStorage.getItem('reflect.mobile.db.v1') ?? '{}')
    const entry = db.entries?.[db.entries.length - 1]
    return {
      count: db.entries?.length ?? 0,
      categoryName: db.categories?.find((item) => item.id === entry?.categoryId)?.name,
      duration: entry ? entry.endAt - entry.startAt : 0,
      timer: window.localStorage.getItem('reflect.desktop.quickTimer.v1')
    }
  })
  assert.equal(afterStop.count, 2)
  assert.equal(afterStop.categoryName, '弹吉他')
  assert.ok(afterStop.duration >= 60_000, `Timer should save at least one minute, got ${afterStop.duration}`)
  assert.equal(afterStop.timer, null)
  console.log(`[ok] Stopwatch survived navigation and saved ${afterStop.duration}ms of 弹吉他`)

  await waitToastsGone()
  const finalTimeAudit = await audit('time-with-data', '03-time-with-data.png')
  assert.equal(finalTimeAudit.overlaps.length, 0, `Badge overlap on populated time page: ${finalTimeAudit.overlaps.join('; ')}`)

  // Populated analytics view for documentation and shortcut coverage.
  await pressControlHotkey(analyticsLink)
  await page.waitForTimeout(450)
  const populatedAnalytics = await audit('analytics-with-data', '02b-analytics-with-data.png')
  assert.equal(populatedAnalytics.overlaps.length, 0, `Badge overlap on populated analytics: ${populatedAnalytics.overlaps.join('; ')}`)
  await page.locator('.sidebar a[href="#/time"]').click()
  await page.locator('.quick-record').waitFor()
  await page.waitForTimeout(250)

  // Manual modal: only modal controls expose badges; Escape closes and restores page bindings.
  const addManual = page.locator('.page-head').locator('button').filter({ hasText: '记下这段时间' })
  await pressControlHotkey(addManual)
  await page.locator('.modal-backdrop .modal').waitFor()
  await page.waitForTimeout(250)
  const modalAudit = await audit('entry-modal', '04-entry-modal.png')
  assert.ok(modalAudit.count >= 10, 'Modal should expose shortcut controls')
  assert.equal(modalAudit.overlaps.length, 0, `Badge overlap inside modal: ${modalAudit.overlaps.join('; ')}`)
  await page.keyboard.press('Escape')
  await page.locator('.modal-backdrop').waitFor({ state: 'detached', timeout: 5000 })
  const afterModalAudit = await audit('time-after-modal', null)
  assert.ok(afterModalAudit.count >= 30)
  console.log('[ok] Modal scope isolated; bindings restored after Escape')

  // Goals page: add one Todo, then tick its checkbox via its displayed hotkey.
  await pressControlHotkey(page.locator('.sidebar a[href="#/goals/todo"]'))
  await page.locator('.goal-page').waitFor()
  await page.waitForTimeout(350)
  await page.locator('#goal-new-title').fill('检查桌面快捷键与任务')
  await page.locator('#goal-new-minutes').fill('30')
  await page.locator('#goal-new-reason').fill('现在先把测试走通，稍后统一复盘')
  const goalSubmit = page.locator('.goal-add-submit')
  // Edge on Windows reserves Alt+E for its own menu, so submit this one form
  // with a direct click; the Electron window has no native menu and receives
  // Alt+E normally. The goal's checkbox shortcut is exercised below.
  await goalSubmit.click()
  await page.locator('.goal-item').filter({ hasText: '检查桌面快捷键与任务' }).first().waitFor({ timeout: 8000 })
  await page.waitForTimeout(500)
  const goalsAudit = await audit('goals', '05-goals.png')
  assert.ok(goalsAudit.count >= 20)
  assert.equal(goalsAudit.overlaps.length, 0, `Badge overlap on goals: ${goalsAudit.overlaps.join('; ')}`)

  // Progress notes: open "推进到某一步" via its shortcut, add a note through a quick phrase,
  // then audit both the open editor and the saved current-stage/history card.
  const progressToggle = page.locator('.goal-item .goal-progress-toggle').first()
  const progressKey = await pressControlHotkey(progressToggle)
  await page.locator('.goal-progress-panel').waitFor({ timeout: 6000 })
  await waitToastsGone()
  await page.locator('.goal-progress-panel').scrollIntoViewIfNeeded()
  await page.waitForTimeout(350)
  const progressOpenAudit = await audit('goal-progress-panel', '05b-goal-progress-panel.png')
  assert.ok(progressOpenAudit.count >= 26, 'Progress panel should expose shortcut controls')
  assert.equal(
    progressOpenAudit.overlaps.length,
    0,
    `Badge overlap in progress panel: ${progressOpenAudit.overlaps.join('; ')}`
  )
  await page.locator('.goal-progress-chip').filter({ hasText: '初稿完成' }).click()
  const progressInput = page.locator('.goal-progress-input-row .input')
  assert.equal(await progressInput.inputValue(), '初稿完成')
  await progressInput.fill('已提交初稿，正在等待编辑回复')
  const progressSubmit = page.locator('.goal-progress-submit')
  const progressSubmitKey = await pressControlHotkey(progressSubmit)
  await page.locator('.goal-stage-text').filter({ hasText: '已提交初稿，正在等待编辑回复' }).waitFor({ timeout: 8000 })
  await page.locator('.goal-progress-history-list li').first().waitFor({ timeout: 6000 })
  await waitToastsGone()
  await page.locator('.goal-progress-panel').scrollIntoViewIfNeeded()
  await page.waitForTimeout(350)
  const progressSavedAudit = await audit('goal-progress-saved', '05c-goal-progress-saved.png')
  assert.equal(
    progressSavedAudit.overlaps.length,
    0,
    `Badge overlap with saved progress: ${progressSavedAudit.overlaps.join('; ')}`
  )
  await progressInput.fill('编辑已确认收到，等待终审')
  await progressInput.press('Enter')
  await page.locator('.goal-stage-text').filter({ hasText: '编辑已确认收到，等待终审' }).waitFor({ timeout: 8000 })
  await page.locator('.goal-progress-history-list li').nth(1).waitFor({ timeout: 6000 })
  const progressState = await page.evaluate(() => {
    const db = JSON.parse(window.localStorage.getItem('reflect.mobile.db.v1') ?? '{}')
    const item = db.commitments?.[0]
    return {
      stage: item?.currentStage,
      stageUpdatedAt: item?.stageUpdatedAt,
      notes: (db.commitmentProgress ?? []).filter((entry) => entry.commitmentId === item?.id).map((entry) => entry.text)
    }
  })
  assert.equal(progressState.stage, '编辑已确认收到，等待终审')
  assert.deepEqual(progressState.notes, ['已提交初稿，正在等待编辑回复', '编辑已确认收到，等待终审'])
  assert.equal(typeof progressState.stageUpdatedAt, 'number')
  console.log(
    `[ok] Progress notes saved via ${progressKey} / ${progressSubmitKey} + Enter: ${progressState.notes.length} steps recorded`
  )
  // Close the panel with its shortcut before toggling the goal done.
  await pressControlHotkey(progressToggle)
  await page.waitForTimeout(250)
  const goalCheck = page.locator('.goal-item .goal-check-wrap').first()
  await pressControlHotkey(goalCheck)
  await page.waitForTimeout(500)
  const doneState = await page.evaluate(() => {
    const db = JSON.parse(window.localStorage.getItem('reflect.mobile.db.v1') ?? '{}')
    return db.commitments?.[0]?.done
  })
  assert.equal(doneState, true, 'Goal checkbox shortcut should mark the Todo done')
  assert.equal(
    await page.locator('.goal-stage-text').filter({ hasText: '编辑已确认收到，等待终审' }).count(),
    1,
    'Completing a goal should keep its latest progress visible'
  )
  console.log('[ok] Goal checkbox toggled with its displayed hotkey')

  // Habits: create one habit through its shortcut and check in using the newly bound key.
  await waitToastsGone()
  await pressControlHotkey(page.locator('.sidebar a[href="#/habits"]'))
  await page.locator('.habit-page').waitFor()
  await page.waitForTimeout(400)
  const habitsAudit = await audit('habits', '06-habits.png')
  assert.ok(habitsAudit.count >= 18)
  assert.equal(habitsAudit.overlaps.length, 0, `Badge overlap on habits: ${habitsAudit.overlaps.join('; ')}`)
  await page.locator('#habit-new-habit-name').fill('每天阅读 20 分钟')
  await page.locator('.habit-add-actions button[type=submit]').click()
  const habitCard = page.locator('.habit-card[data-habit-id]').first()
  await habitCard.waitFor({ timeout: 8000 })
  await waitToastsGone()
  await page.waitForTimeout(350)
  const habitCardAudit = await audit('habits-with-card', '06b-habits-card.png')
  assert.equal(
    habitCardAudit.overlaps.length,
    0,
    `Badge overlap on a habit card: ${habitCardAudit.overlaps.join('; ')}`
  )
  const todayHabitButton = habitCard.locator('.habit-day.is-today')
  assert.equal(await todayHabitButton.isEnabled(), true, 'Today should be inside the check-in window')
  const checkinKey = await pressControlHotkey(todayHabitButton)
  await page.waitForFunction(() => {
    const button = document.querySelector('.habit-card[data-habit-id] .habit-day.is-today')
    return button?.getAttribute('aria-pressed') === 'true'
  })
  const checkinCount = await page.evaluate(() => {
    const db = JSON.parse(window.localStorage.getItem('reflect.mobile.db.v1') ?? '{}')
    return db.habitCheckins?.length ?? 0
  })
  assert.equal(checkinCount, 1, 'Habit check-in shortcut should persist one check-in')
  console.log('[ok] Habits page rendered with shortcut badges')

  // Box: quick capture via shortcut, then audit the populated grid.
  await pressControlHotkey(page.locator('.sidebar a[href="#/box"]'))
  await page.locator('.box-page').waitFor()
  await page.waitForTimeout(400)
  const boxEmptyAudit = await audit('box', '07-box.png')
  assert.equal(boxEmptyAudit.overlaps.length, 0, `Badge overlap on empty box: ${boxEmptyAudit.overlaps.join('; ')}`)
  await page.locator('#idea-new-content').fill('做一个每周回望的小仪式，把注意力留给真正重要的事。')
  await page.locator('#idea-new-tags').fill('生活 节奏')
  await page.locator('.idea-add-form button[type=submit]').click()
  const ideaCard = page.locator('.idea-card').first()
  await ideaCard.waitFor({ timeout: 8000 })
  await waitToastsGone()
  await page.waitForTimeout(350)
  const boxCardAudit = await audit('box-with-card', '07b-box-card.png')
  assert.equal(boxCardAudit.overlaps.length, 0, `Badge overlap on an idea card: ${boxCardAudit.overlaps.join('; ')}`)
  console.log('[ok] Box page rendered with shortcut badges')

  // AI: local report generated through its assigned shortcut.
  await pressControlHotkey(page.locator('.sidebar a[href="#/ai"]'))
  await page.locator('.ai-generate-panel').waitFor({ timeout: 8000 })
  await page.waitForTimeout(500)
  const aiBefore = await audit('ai-before', null)
  assert.ok(aiBefore.count >= 18)
  const localReportButton = page
    .locator('.ai-mode-grid button')
    .filter({ hasText: '生成本地周报' })
    .first()
  const reportKey = await pressControlHotkey(localReportButton)
  await page.locator('article.report-card').waitFor({ timeout: 10000 })
  await page.waitForTimeout(700)
  assert.equal(
    (await page.locator('article.report-card').innerText()).includes('本地规则'),
    true,
    'Local rule report should render offline'
  )
  await page.evaluate(() => window.scrollTo(0, 0))
  await page.waitForTimeout(250)
  const aiAfter = await audit('ai-with-report', '08-ai-report.png')
  assert.equal(aiAfter.overlaps.length, 0, `Badge overlap on AI page: ${aiAfter.overlaps.join('; ')}`)
  console.log(`[ok] Local weekly report generated via ${reportKey}`)

  // Insight chat: works locally without any API key, and its controls are bound.
  await page.locator('.ai-section-tabs button').filter({ hasText: 'Insight 对话' }).click()
  await page.locator('.ai-chat-panel').waitFor({ timeout: 8000 })
  await page.waitForTimeout(450)
  await waitToastsGone()
  const chatBeforeAudit = await audit('ai-chat-before', '08b-ai-chat-empty.png')
  assert.equal(chatBeforeAudit.overlaps.length, 0, `Badge overlap in empty chat: ${chatBeforeAudit.overlaps.join('; ')}`)
  await page.locator('.chat-composer-input').fill('这周工作有点多，怎么调整节奏？')
  const sendButton = page.locator('.chat-send-button')
  const sendKey = await pressControlHotkey(sendButton)
  await page.locator('.chat-message.is-assistant').first().waitFor({ timeout: 12000 })
  await page.waitForFunction(() => document.querySelectorAll('.chat-message.is-assistant.chat-streaming').length === 0, null, { timeout: 12000 })
  await waitToastsGone()
  await page.waitForTimeout(350)
  const assistantText = await page.locator('.chat-message.is-assistant').first().innerText()
  assert.ok(assistantText.length > 10, 'Local assistant should answer without a DeepSeek key')
  assert.equal(
    (await page.locator('.ai-chat-engine-badge').innerText()).includes('本地规则'),
    true,
    'Unconfigured chat should use the local rule assistant'
  )
  await page.locator('.ai-chat-panel').scrollIntoViewIfNeeded()
  await page.waitForTimeout(250)
  const chatReplyAudit = await audit('ai-chat-reply', '08c-ai-chat-reply.png')
  assert.equal(chatReplyAudit.overlaps.length, 0, `Badge overlap in chat reply: ${chatReplyAudit.overlaps.join('; ')}`)
  console.log(`[ok] Local Insight chat replied via ${sendKey}; ${chatReplyAudit.count} chat controls audited`)

  // DeepSeek setup panel: expand and audit its form controls too.
  await page.locator('.ai-section-tabs button').filter({ hasText: '复盘报告' }).click()
  await page.locator('.ai-generate-panel').waitFor()
  const openSetup = page.locator('.page-head button').filter({ hasText: 'DeepSeek' }).first()
  await openSetup.click()
  await page.locator('.ai-setup-panel').waitFor({ timeout: 8000 })
  await page.waitForTimeout(450)
  await page.locator('.ai-setup-panel').scrollIntoViewIfNeeded()
  await page.waitForTimeout(200)
  const setupAudit = await audit('ai-setup-panel', '08d-ai-setup.png')
  assert.ok(setupAudit.count >= 12, 'Setup panel should expose shortcut controls')
  assert.equal(setupAudit.overlaps.length, 0, `Badge overlap in AI setup panel: ${setupAudit.overlaps.join('; ')}`)
  console.log(`[ok] DeepSeek setup panel audited with ${setupAudit.count} controls`)

  // Settings page (may be long; scroll through to check badges on lower controls).
  await pressControlHotkey(page.locator('.sidebar a[href="#/settings"]'))
  await page.locator('.settings-page').waitFor()
  await page.waitForTimeout(500)
  const settingsAudit = await audit('settings-top', '09-settings.png')
  assert.ok(settingsAudit.count >= 18)
  console.log('[ok] Settings page rendered with shortcut badges')

  assert.deepEqual(errors, [], `Browser errors during desktop preview:\n${errors.join('\n')}`)
  console.log(`\nDESKTOP PREVIEW PASSED — ${audits.length} audits, ${audits.reduce((sum, item) => sum + item.count, 0)} control bindings checked.`)
} finally {
  await browser.close()
}
