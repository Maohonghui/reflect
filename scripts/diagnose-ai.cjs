/*
 * Read-only AI connection diagnostic for Reflect.
 *
 * Run with Reflect's bundled Electron runtime so Windows DPAPI (safeStorage)
 * can decrypt the locally stored key exactly as the application does:
 *
 *   .\node_modules\electron\dist\electron.exe scripts\diagnose-ai.cjs
 *   .\node_modules\electron\dist\electron.exe scripts\diagnose-ai.cjs --data-dir C:\path\to\data
 *
 * The API key is never printed or written anywhere by this script.
 */
const { app, safeStorage } = require('electron')
const { DatabaseSync } = require('node:sqlite')
const { existsSync } = require('node:fs')
const path = require('node:path')

function argument(name) {
  const index = process.argv.indexOf(name)
  return index >= 0 ? process.argv[index + 1] : undefined
}

function short(text, max = 180) {
  return String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, max)
}

function fail(message) {
  const error = new Error(message)
  error.userFacing = true
  throw error
}

async function safeText(response) {
  try {
    return await response.text()
  } catch {
    return ''
  }
}

// Mirror the production app's userData location so safeStorage and the
// default database path resolve to %APPDATA%\Reflect.
app.setPath('userData', path.join(app.getPath('appData'), 'Reflect'))

app.whenReady().then(async () => {
  let exitCode = 0
  try {
    const dataDir = argument('--data-dir') || path.join(app.getPath('userData'), 'data')
    const dbPath = path.join(dataDir, 'reflect.db')
    if (!existsSync(dbPath)) fail(`Database not found: ${dbPath}`)

    const db = new DatabaseSync(dbPath, { readOnly: true })
    const read = (key) => {
      const row = db.prepare('SELECT value FROM app_settings WHERE key = ?').get(key)
      return typeof row?.value === 'string' ? row.value : undefined
    }

    const encrypted = read('ai.apiKeyEnc')
    let apiKey = process.env.DEEPSEEK_API_KEY?.trim() || ''
    let source = apiKey ? 'env' : 'local'
    if (!apiKey) {
      if (!encrypted) fail('No API key is configured in the application or DEEPSEEK_API_KEY.')
      if (!safeStorage.isEncryptionAvailable()) fail('Windows safeStorage is not available for this user.')
      try {
        apiKey = safeStorage.decryptString(Buffer.from(encrypted, 'base64')).trim()
      } catch {
        fail('The stored API key could not be decrypted. Re-enter it in Reflect settings.')
      }
    }
    if (!apiKey) fail('The configured API key is empty.')

    const baseUrl = (read('ai.baseUrl') || process.env.DEEPSEEK_BASE_URL || 'https://api.deepseek.com').replace(/\/+$/, '')
    const model = read('ai.model') || process.env.DEEPSEEK_MODEL || 'deepseek-chat'
    console.log(`CONFIG source=${source} baseUrl=${baseUrl} model=${model}`)

    // 1. Model listing (same request as the in-app "test connection" button).
    let started = Date.now()
    let response = await fetch(`${baseUrl}/models`, {
      headers: { Authorization: `Bearer ${apiKey}`, Accept: 'application/json' },
      signal: AbortSignal.timeout(15_000)
    })
    let latency = Date.now() - started
    let body = await safeText(response)
    if (!response.ok) {
      console.log(`MODELS FAIL http=${response.status} latencyMs=${latency} body=${short(body)}`)
      exitCode = 1
    } else {
      let payload
      try {
        payload = JSON.parse(body)
      } catch {
        fail('The /models response was not valid JSON.')
      }
      const ids = Array.isArray(payload?.data)
        ? payload.data.map((entry) => entry?.id).filter((id) => typeof id === 'string')
        : []
      console.log(`MODELS OK http=${response.status} latencyMs=${latency} count=${ids.length} ids=${ids.slice(0, 8).join(',')}`)

      // 2. Tiny real chat completion to prove the configured model can generate.
      started = Date.now()
      response = await fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          model,
          messages: [
            { role: 'system', content: 'You are a connectivity probe. Reply briefly.' },
            { role: 'user', content: '只回复四个字：连接正常' }
          ],
          max_tokens: 24,
          temperature: 0,
          stream: false
        }),
        signal: AbortSignal.timeout(45_000)
      })
      latency = Date.now() - started
      body = await safeText(response)
      if (!response.ok) {
        console.log(`CHAT FAIL http=${response.status} latencyMs=${latency} body=${short(body)}`)
        exitCode = 1
      } else {
        let payload
        try {
          payload = JSON.parse(body)
        } catch {
          fail('The /chat/completions response was not valid JSON.')
        }
        const content = payload?.choices?.[0]?.message?.content
        if (typeof content !== 'string' || !content.trim()) fail('The model returned an empty message.')
        console.log(`CHAT OK http=${response.status} latencyMs=${latency} model=${payload?.model || '(not reported)'} reply=${short(content)}`)
        if (payload?.usage) {
          console.log(`USAGE promptTokens=${payload.usage.prompt_tokens ?? '?'} completionTokens=${payload.usage.completion_tokens ?? '?'} totalTokens=${payload.usage.total_tokens ?? '?'}`)
        }
      }
    }
    db.close()
  } catch (error) {
    const message = error?.name === 'TimeoutError'
      ? 'Request timed out. Check network connectivity.'
      : error?.userFacing ? error.message : `Unexpected failure (${error?.name || 'Error'}): ${short(error?.message)}`
    console.error(`DIAGNOSTIC ERROR: ${message}`)
    exitCode = 1
  } finally {
    app.exit(exitCode)
  }
})
