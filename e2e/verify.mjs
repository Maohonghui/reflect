/**
 * Reflect 端到端验收脚本（真实 Electron 进程 + 本地 mock DeepSeek）。
 * 运行前先 `npm run build`，再 `node e2e/verify.mjs`。
 * 不读取、不覆盖用户真实的 Reflect 数据目录或任何真实 API Key。
 */
import { _electron as electron } from '@playwright/test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdirSync, rmSync } from 'node:fs'
import { resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
const dataRoot = resolve(root, '.e2e-data')
const packagedExe = process.env.REFLECT_E2E_EXE?.trim()
const MOCK_KEY = 'sk-mock-reflect-123456'
const SECRET_NOTE = '今天状态不错，但下午有点疲惫'
const SECRET_DETAILS = '先把桌面收干净，再泡一杯茶'

const cleanEnv = Object.fromEntries(
  Object.entries(process.env).filter(([key]) => !key.startsWith('DEEPSEEK_'))
)

const REPORT = {
  summary: '这段时间你把主要精力给了工作，也为自己留出了弹吉他的时间。',
  observations: [
    {
      title: '工作占据了大部分已记录时间',
      detail: '在认真记录的时间里，工作是最主要的活动，说明你近期有明确的重心。',
      evidence: '工作约 2 小时，占已记录时间约 66.7%。'
    },
    {
      title: '你为兴趣留出了空间',
      detail: '弹吉他虽然时间不长，但已经出现在你的时间账本里。',
      evidence: '弹吉他约 1 小时，占已记录时间约 33.3%。'
    }
  ],
  suggestions: [
    {
      title: '给工作设一个收尾仪式',
      action: '今天结束工作后，先起身走动十分钟，再开始下一件事。',
      reason: '用一个小小的过渡，帮助大脑从工作模式切换到休息模式。'
    },
    {
      title: '把练琴放在固定的时间点',
      action: '明天挑一个 30 分钟的小块，只练一首最喜欢的曲子。',
      reason: '固定的时间点比“有空再练”更容易让兴趣稳定留下来。'
    }
  ],
  reflectionQuestion: '如果明天只能保留一件让你感到充实的小事，你会选择什么？'
}

function startMockDeepSeek() {
  const calls = []
  const server = createServer(async (req, res) => {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const raw = Buffer.concat(chunks).toString('utf8')
    const send = (status, payload) => {
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify(payload))
    }

    if (req.method === 'GET' && req.url === '/v1/models') {
      calls.push({ kind: 'models', auth: req.headers.authorization })
      if (req.headers.authorization !== `Bearer ${MOCK_KEY}`) {
        return send(401, { error: { message: 'mock: bad key' } })
      }
      return send(200, { data: [{ id: 'mock-deepseek-chat' }] })
    }

    if (req.method === 'POST' && req.url === '/v1/chat/completions') {
      const body = JSON.parse(raw)
      calls.push({ kind: 'chat', auth: req.headers.authorization, body })
      if (req.headers.authorization !== `Bearer ${MOCK_KEY}`) {
        return send(401, { error: { message: 'mock: bad key' } })
      }
      return send(200, {
        id: 'mock-completion',
        model: 'mock-deepseek-chat',
        choices: [{ index: 0, message: { role: 'assistant', content: JSON.stringify(REPORT) }, finish_reason: 'stop' }]
      })
    }

    send(404, { error: { message: 'mock: not found' } })
  })

  return new Promise((resolveServer) => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address()
      resolveServer({ server, calls, baseUrl: `http://127.0.0.1:${port}/v1` })
    })
  })
}

async function launch(dataDir, { fresh = true } = {}) {
  if (fresh) rmSync(dataDir, { recursive: true, force: true })
  mkdirSync(dataDir, { recursive: true })
  const env = { ...cleanEnv, REFLECT_DATA_DIR: dataDir }
  const app = await electron.launch(
    packagedExe
      ? { executablePath: resolve(root, packagedExe), args: [], cwd: root, env }
      : { args: ['.'], cwd: root, env }
  )
  const page = await app.firstWindow()
  const errors = []
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`)
  })
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`))
  await page.waitForLoadState('domcontentloaded')
  await page.waitForTimeout(900)
  return { app, page, errors }
}

async function runAiScenario() {
  const mock = await startMockDeepSeek()
  const dataDir = resolve(dataRoot, 'ai')
  let { app, page, errors } = await launch(dataDir)
  try {
    console.log('AI: seeding two entries and one todo privately…')
    await page.evaluate(async ({ secretNote, secretDetails }) => {
      const work = await window.reflect.entries.create({
        categoryId: 'preset-work',
        startAt: new Date(2026, 11, 21, 8, 0).getTime(),
        endAt: new Date(2026, 11, 21, 10, 0).getTime(),
        note: secretNote
      })
      if (!work.ok) throw new Error('seed work failed: ' + JSON.stringify(work))
      const guitar = await window.reflect.entries.create({
        categoryId: 'preset-guitar',
        startAt: new Date(2026, 11, 21, 10, 0).getTime(),
        endAt: new Date(2026, 11, 21, 11, 0).getTime()
      })
      if (!guitar.ok) throw new Error('seed guitar failed: ' + JSON.stringify(guitar))
      const goal = await window.reflect.commitments.create({
        horizonKey: 'todo',
        title: '整理书桌',
        details: secretDetails,
        targetDate: '2026-12-24'
      })
      if (!goal.ok) throw new Error('seed goal failed: ' + JSON.stringify(goal))
    }, { secretNote: SECRET_NOTE, secretDetails: SECRET_DETAILS })

    // Before configuring: the page must show the local-first guide, not crash.
    await page.getByRole('link', { name: /AI 复盘/ }).click()
    await page.getByRole('button', { name: '配置 DeepSeek（可选）' }).waitFor()
    await page.getByRole('button', { name: '生成本地周报' }).waitFor()
    await page.getByRole('button', { name: '配置 DeepSeek（可选）' }).click()
    await page.locator('#ai-setup-title').waitFor()

    // Fill settings through the real form (including advanced base URL).
    await page.locator('details.ai-advanced summary').click()
    await page.getByLabel('DeepSeek API Key').fill(MOCK_KEY)
    await page.getByLabel('Base URL', { exact: true }).fill(mock.baseUrl)
    await page.getByLabel('模型', { exact: true }).fill('mock-deepseek-chat')
    await page.getByRole('button', { name: '保存并启用' }).click()
    await page.getByText(/已连接 · 本地密钥/).waitFor({ timeout: 8_000 })
    await page.getByText(/mock-deepseek-chat · 重启后仍然有效/).waitFor()
    // The panel can be collapsed and re-opened from the page header.
    await page.getByRole('button', { name: '收起 DeepSeek 设置' }).click()
    const toggleSettings = page.getByRole('button', { name: 'DeepSeek 已连接 · 设置', exact: true })
    await toggleSettings.waitFor()
    await toggleSettings.click()
    await page.getByText(/已连接 · 本地密钥/).waitFor()
    console.log('AI: settings saved and status shows connected')

    // Public settings must never expose the raw key.
    const publicSettings = await page.evaluate(() => window.reflect.ai.getSettings())
    assert.equal(publicSettings.ok, true)
    assert.equal(publicSettings.data.configured, true)
    assert.equal(publicSettings.data.source, 'local')
    assert.equal(publicSettings.data.persisted, true)
    assert.equal(JSON.stringify(publicSettings).includes(MOCK_KEY), false)
    assert.equal(publicSettings.data.keyHint?.endsWith('3456'), true)

    // Test connectivity with a real GET /models call using the saved (encrypted) key.
    await page.getByRole('button', { name: '测试连接' }).click()
    await page.getByText(/连接成功 · 延迟 \d+ ms · 可用模型：mock-deepseek-chat/).waitFor()
    assert.equal(mock.calls.some((call) => call.kind === 'models' && call.auth === `Bearer ${MOCK_KEY}`), true)
    console.log('AI: connection test passed against mock /models')

    // Generate with commitments included.
    await page.locator('label.checkbox-row input[type="checkbox"]').check()
    await page.getByRole('button', { name: '用 DeepSeek 复盘' }).click()
    const reportCard = page.locator('article.report-card')
    await reportCard.waitFor({ timeout: 20_000 })
    for (const expected of [
      REPORT.summary,
      REPORT.observations[0].title,
      REPORT.observations[1].title,
      REPORT.suggestions[0].title,
      REPORT.suggestions[0].action,
      REPORT.suggestions[1].title,
      REPORT.reflectionQuestion,
      'mock-deepseek-chat',
      '已参考任务'
    ]) {
      assert.equal((await reportCard.innerText()).includes(expected), true, `report missing: ${expected}`)
    }

    // Verify the actual upstream request: correct endpoint/model/auth/json mode,
    // aggregate snapshot present, task title present, but notes/details never sent.
    const chats = mock.calls.filter((call) => call.kind === 'chat')
    assert.equal(chats.length, 1)
    const chat = chats[0]
    assert.equal(chat.auth, `Bearer ${MOCK_KEY}`)
    assert.equal(chat.body.model, 'mock-deepseek-chat')
    assert.equal(chat.body.stream, false)
    assert.deepEqual(chat.body.response_format, { type: 'json_object' })
    assert.equal('response_format' in chat.body, true)
    const promptText = chat.body.messages.map((message) => String(message.content)).join('\n')
    for (const expected of ['整理书桌', '弹吉他', '工作', '2026-12-24', '"recordedHours": 3']) {
      assert.equal(promptText.includes(expected), true, `prompt missing: ${expected}`)
    }
    for (const forbidden of [MOCK_KEY, SECRET_NOTE, SECRET_DETAILS]) {
      assert.equal(promptText.includes(forbidden), false, `prompt leaked private content: ${forbidden}`)
    }
    console.log('AI: generate passed; upstream request verified (auth/model/json mode, no secret note/details leak)')

    // History item appears with summary and reopens after reload.
    const historyItems = page.locator('.history-item')
    await historyItems.first().waitFor()
    assert.equal(await historyItems.count(), 1)
    assert.equal((await historyItems.first().innerText()).includes('把主要精力给了工作'), true)
    const notices = page.locator('.toast')
    if (await notices.count()) await notices.first().waitFor({ state: 'detached', timeout: 8_000 }).catch(() => {})

    await reportCard.scrollIntoViewIfNeeded()
    await page.waitForTimeout(350)
    await page.screenshot({ path: resolve(root, 'e2e', 'ai-report.png') })
    await reportCard.screenshot({ path: resolve(root, 'e2e', 'ai-report-card.png') })
    await page.reload()
    await page.waitForLoadState('domcontentloaded')
    await page.waitForTimeout(900)
    await page.locator('article.report-card').waitFor({ timeout: 10_000 })
    assert.equal((await page.locator('article.report-card').innerText()).includes(REPORT.observations[0].title), true)
    assert.equal(await page.locator('.history-item').count(), 1)
    console.log('AI: reload restored the latest report and history')

    // Restart the app against the same data directory: report history, settings and
    // encrypted key persistence are verified through the real public API.
    await app.close()
    ;({ app, page, errors } = await launch(dataDir, { fresh: false }))
    const afterRestart = await page.evaluate(async () => {
      const settings = await window.reflect.ai.getSettings()
      const reports = await window.reflect.ai.listReports(30)
      const snapshot = reports.ok && reports.data[0] ? await window.reflect.ai.getReport(reports.data[0].id) : null
      return { settings, reports, snapshot }
    })
    assert.equal(afterRestart.settings.data.configured, true)
    assert.equal(afterRestart.settings.data.source, 'local')
    assert.equal(afterRestart.settings.data.persisted, true)
    assert.equal(afterRestart.reports.data.length, 1)
    assert.equal(afterRestart.snapshot.data.content.summary, REPORT.summary)
    assert.equal(afterRestart.snapshot.data.snapshot.commitments.included, true)
    // A fresh launch opens the time log; navigating to AI auto-opens the persisted report.
    await page.getByRole('link', { name: /AI 复盘/ }).click()
    await page.locator('article.report-card').waitFor({ timeout: 10_000 })
    assert.equal((await page.locator('article.report-card').innerText()).includes(REPORT.reflectionQuestion), true)
    console.log('AI: app restart kept AI settings, report history and encrypted key (public status persisted)')

    if (errors.length) throw new Error('Renderer errors during AI scenario:\n' + errors.join('\n'))
    console.log('AI SCENARIO PASSED')
  } finally {
    await app.close().catch(() => {})
    await new Promise((done) => mock.server.close(done))
  }
}

async function runGoalsScenario() {
  const dataDir = resolve(dataRoot, 'goals')
  const { app, page, errors } = await launch(dataDir)
  try {
    const todoTitle = '整理本周时间记录'
    const editedTitle = '整理并复盘本周时间记录'
    const taskTitle = '学习 TypeScript 高级类型'
    const insightTitle = '建立可持续的创作节奏'

    // Todo
    await page.getByRole('link', { name: /Todo/ }).click()
    await page.waitForURL(/#\/goals\/todo$/)
    await page.getByRole('heading', { name: /短期任务/ }).first().waitFor()
    await page.locator('#goal-new-title').fill(todoTitle)
    await page.getByLabel('新任务目标日期').fill('2026-12-24')
    await page.getByRole('button', { name: '添加补充说明（可选）' }).click()
    await page.locator('#goal-new-details').fill('把每条时间记录补全并写一句总结')
    await page.getByRole('button', { name: '添加', exact: true }).click()
    const todoCheckbox = page.getByRole('checkbox', { name: `完成「${todoTitle}」` })
    await todoCheckbox.waitFor()
    await page.getByLabel('新任务目标日期').waitFor()
    assert.equal(await page.locator('#goal-new-title').inputValue(), '', 'title input should reset after adding')
    // The aria-label flips to "将…恢复为待完成" after completion, so click once and wait for it.
    await todoCheckbox.click()
    await page.getByRole('checkbox', { name: `将「${todoTitle}」恢复为待完成` }).waitFor()
    assert.equal(await page.getByRole('progressbar', { name: '短期任务完成进度' }).getAttribute('aria-valuenow'), '100')

    // Edit
    await page.getByRole('button', { name: `编辑任务「${todoTitle}」` }).click()
    await page.locator('input[id^="edit-title-"]').fill(editedTitle)
    await page.locator('input[id^="edit-date-"]').fill('2026-12-26')
    await page.locator('textarea[id^="edit-details-"]').fill('补全记录，并写下本周的一件小成就')
    await page.getByRole('button', { name: '保存修改' }).click()
    await page.getByRole('checkbox', { name: `将「${editedTitle}」恢复为待完成` }).waitFor()

    // Reopen to verify todo state was not lost by editing.
    const todoState = await page.evaluate(() => window.reflect.commitments.list('todo'))
    assert.equal(todoState.data.length, 1)
    assert.equal(todoState.data[0].title, editedTitle)
    assert.equal(todoState.data[0].done, true)
    assert.equal(todoState.data[0].targetDate, '2026-12-26')
    assert.equal(todoState.data[0].details, '补全记录，并写下本周的一件小成就')
    console.log('GOALS: todo add / complete / edit passed')

    // Task
    await page.getByRole('link', { name: /Task/ }).click()
    await page.waitForURL(/#\/goals\/task$/)
    await page.getByRole('heading', { name: /中期任务/ }).first().waitFor()
    await page.locator('#goal-new-title').fill(taskTitle)
    await page.getByLabel('新任务目标日期').fill('2027-01-15')
    await page.getByRole('button', { name: '添加补充说明（可选）' }).click()
    await page.locator('#goal-new-details').fill('读三章并做笔记')
    await page.getByRole('button', { name: '添加', exact: true }).click()
    await page.getByRole('checkbox', { name: `完成「${taskTitle}」` }).waitFor()

    // Insight
    await page.getByRole('link', { name: /Insight/ }).click()
    await page.waitForURL(/#\/goals\/insight$/)
    await page.getByRole('heading', { name: /长期方向/ }).first().waitFor()
    await page.locator('#goal-new-title').fill(insightTitle)
    await page.getByLabel('新任务目标日期').fill('2027-03-31')
    await page.getByRole('button', { name: '添加补充说明（可选）' }).click()
    await page.locator('#goal-new-details').fill('每周留出两段不被打扰的深度工作时间')
    await page.getByRole('button', { name: '添加', exact: true }).click()
    await page.getByRole('checkbox', { name: `完成「${insightTitle}」` }).waitFor()

    // Horizons are isolated.
    const lists = await page.evaluate(async () => ({
      todo: await window.reflect.commitments.list('todo'),
      task: await window.reflect.commitments.list('task'),
      insight: await window.reflect.commitments.list('insight')
    }))
    assert.deepEqual(lists.todo.data.map((item) => item.title), [editedTitle])
    assert.deepEqual(lists.task.data.map((item) => item.title), [taskTitle])
    assert.deepEqual(lists.insight.data.map((item) => item.title), [insightTitle])
    assert.equal(lists.task.data[0].targetDate, '2027-01-15')
    assert.equal(lists.insight.data[0].details, '每周留出两段不被打扰的深度工作时间')
    console.log('GOALS: task and insight created independently')

    // Complete task, then delete it through the confirmation dialog.
    await page.getByRole('link', { name: /Task/ }).click()
    await page.waitForURL(/#\/goals\/task$/)
    await page.getByRole('checkbox', { name: `完成「${taskTitle}」` }).click()
    await page.getByRole('checkbox', { name: `将「${taskTitle}」恢复为待完成` }).waitFor()
    await page.getByText('目前没有待完成的事项', { exact: false }).waitFor()
    assert.equal(await page.getByRole('progressbar', { name: '中期任务完成进度' }).getAttribute('aria-valuenow'), '100')
    await page.getByRole('button', { name: `删除任务「${taskTitle}」` }).click()
    await page.getByRole('button', { name: '确认删除' }).click()
    await page.getByRole('checkbox', { name: `将「${taskTitle}」恢复为待完成` }).waitFor({ state: 'detached' })
    const afterDelete = await page.evaluate(() => window.reflect.commitments.list('task'))
    assert.equal(afterDelete.data.length, 0)
    console.log('GOALS: complete / confirmed delete passed')

    // Reload: data persisted locally and the Insight page still renders its item.
    await page.reload()
    await page.waitForLoadState('domcontentloaded')
    await page.waitForTimeout(700)
    await page.getByRole('link', { name: /Insight/ }).click()
    await page.getByRole('checkbox', { name: `完成「${insightTitle}」` }).waitFor()
    await page.getByRole('link', { name: /Todo/ }).click()
    await page.getByRole('checkbox', { name: `将「${editedTitle}」恢复为待完成` }).waitFor()
    await page.waitForTimeout(650)
    await page.screenshot({ path: resolve(root, 'e2e', 'goals-todo.png'), fullPage: true })
    console.log('GOALS: reload persistence passed')

    if (errors.length) throw new Error('Renderer errors during goals scenario:\n' + errors.join('\n'))
    console.log('GOALS SCENARIO PASSED')
  } finally {
    await app.close().catch(() => {})
  }
}

rmSync(dataRoot, { recursive: true, force: true })
mkdirSync(dataRoot, { recursive: true })
await runAiScenario()
await runGoalsScenario()
console.log('\nALL E2E VERIFICATION PASSED')
