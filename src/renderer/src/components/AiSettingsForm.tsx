import { useEffect, useId, useState, type FormEvent } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { CheckCircle2, Eye, EyeOff, KeyRound, ShieldCheck, Trash2, TriangleAlert } from 'lucide-react'
import { DEEPSEEK_DEFAULTS } from '@shared/constants'
import type { SaveAiSettingsInput } from '@shared/contracts'
import type { AiTestResult } from '@shared/types'
import { getErrorMessage, unwrap } from '../lib/api'
import { isMobileRuntime } from '../lib/mobile-api'
import { ConfirmDialog } from './ConfirmDialog'
import { useToast } from './Toast'

export function AiSettingsForm(): React.JSX.Element {
  const queryClient = useQueryClient()
  const { toast } = useToast()
  const uid = useId()
  const isMobile = isMobileRuntime()
  const settingsQuery = useQuery({
    queryKey: ['ai', 'settings'],
    queryFn: async () => unwrap(window.reflect.ai.getSettings())
  })
  const settings = settingsQuery.data

  const [apiKey, setApiKey] = useState('')
  const [revealKey, setRevealKey] = useState(false)
  const [baseUrl, setBaseUrl] = useState<string>(DEEPSEEK_DEFAULTS.baseUrl)
  const [model, setModel] = useState<string>(DEEPSEEK_DEFAULTS.model)
  const [saving, setSaving] = useState(false)
  const [testing, setTesting] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const [testResult, setTestResult] = useState<AiTestResult | null>(null)
  const [confirmClear, setConfirmClear] = useState(false)
  const [clearing, setClearing] = useState(false)

  const serverBaseUrl = settings?.baseUrl
  const serverModel = settings?.model
  useEffect(() => {
    if (serverBaseUrl !== undefined) setBaseUrl(serverBaseUrl)
  }, [serverBaseUrl])
  useEffect(() => {
    if (serverModel !== undefined) setModel(serverModel)
  }, [serverModel])

  if (settingsQuery.isLoading) {
    return (
      <div className="ai-settings-loading" aria-busy="true">
        <div className="skeleton skeleton-line skeleton-line-wide" />
        <div className="skeleton skeleton-input" />
        <div className="skeleton skeleton-input" />
      </div>
    )
  }

  if (settingsQuery.isError || !settings) {
    return (
      <div className="form-error" role="alert">
        <TriangleAlert size={16} aria-hidden="true" />
        <span>AI 设置暂时没加载出来：{getErrorMessage(settingsQuery.error)}</span>
        <button
          type="button"
          className="btn btn-soft btn-xs"
          onClick={() => void settingsQuery.refetch()}
        >
          重试
        </button>
      </div>
    )
  }

  const configured = settings.configured
  const busy = saving || testing || clearing
  const sourceLabel =
    settings.source === 'env' ? '环境变量 DEEPSEEK_API_KEY' : settings.source === 'local' ? '本地密钥' : '未配置'

  const handleSave = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault()
    if (busy) return
    setFormError(null)
    setTestResult(null)

    const trimmedKey = apiKey.trim()
    const trimmedBaseUrl = baseUrl.trim().replace(/\/+$/, '')
    const trimmedModel = model.trim()

    if (!configured && !trimmedKey) {
      setFormError('请先填写 DeepSeek API Key。')
      return
    }
    if (!trimmedBaseUrl) {
      setFormError('Base URL 不能为空。')
      return
    }
    try {
      const parsed = new URL(trimmedBaseUrl)
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        setFormError('Base URL 应该以 http:// 或 https:// 开头。')
        return
      }
    } catch {
      setFormError('Base URL 格式不正确，请检查后重试。')
      return
    }
    if (!trimmedModel) {
      setFormError('模型名称不能为空。')
      return
    }

    const input: SaveAiSettingsInput = {}
    if (trimmedKey) input.apiKey = trimmedKey
    if (trimmedBaseUrl !== settings.baseUrl) input.baseUrl = trimmedBaseUrl
    if (trimmedModel !== settings.model) input.model = trimmedModel
    if (Object.keys(input).length === 0) {
      setFormError('还没有改动需要保存。填写新的 API Key 或调整高级设置后再试。')
      return
    }

    setSaving(true)
    try {
      const saved = await unwrap(window.reflect.ai.saveSettings(input))
      await queryClient.invalidateQueries({ queryKey: ['ai', 'settings'] })
      setApiKey('')
      setRevealKey(false)
      setFormError(null)
      if (saved.source === 'env' && trimmedKey) {
        toast('已保存本地设置；当前优先使用环境变量中的 DEEPSEEK_API_KEY。', 'info')
      } else {
        toast(configured ? 'AI 设置已更新。' : 'DeepSeek 已连接，可以开始 AI 复盘了。')
      }
    } catch (error) {
      setFormError(getErrorMessage(error))
    } finally {
      setSaving(false)
    }
  }

  const handleTest = async (): Promise<void> => {
    if (busy || !settings.configured) return
    setFormError(null)
    setTestResult(null)
    setTesting(true)
    try {
      const result = await unwrap(window.reflect.ai.testConnection())
      setTestResult(result)
      toast('连接成功，DeepSeek 已就绪。')
    } catch (error) {
      setFormError(getErrorMessage(error))
    } finally {
      setTesting(false)
    }
  }

  const handleClear = async (): Promise<void> => {
    if (clearing) return
    setClearing(true)
    setFormError(null)
    setTestResult(null)
    try {
      const next = await unwrap(window.reflect.ai.clearKey())
      await queryClient.invalidateQueries({ queryKey: ['ai', 'settings'] })
      setApiKey('')
      setConfirmClear(false)
      toast(
        next.source === 'env'
          ? '本地密钥已清除，仍在优先使用环境变量中的密钥。'
          : isMobile
            ? '已从 Android 安全存储中清除 API Key，之后使用离线本地规则。'
            : '本地密钥已清除，对话和复盘会使用离线本地规则。',
        'info'
      )
    } catch (error) {
      setFormError(getErrorMessage(error))
      setConfirmClear(false)
    } finally {
      setClearing(false)
    }
  }

  return (
    <div className="ai-settings">
      <div className={`ai-settings-status ${configured ? 'is-ready' : 'is-empty'}`}>
        <span className="ai-status-icon" aria-hidden="true">
          {configured ? <ShieldCheck size={19} /> : <KeyRound size={19} />}
        </span>
        <div className="ai-status-copy">
          <strong>{configured ? `已连接 · ${sourceLabel}` : '还没有配置 DeepSeek API Key'}</strong>
          <span>
            {configured
              ? `${settings.keyHint ?? '密钥已隐藏'} · 模型 ${settings.model} · ${
                  settings.persisted
                    ? isMobile
                      ? '重启后仍然有效（Android Keystore 加密）'
                      : '重启后仍然有效'
                    : '仅本次运行有效'
                }`
              : isMobile
                ? '填入 API Key 后即可直接在手机上调用 DeepSeek。不填也可以继续使用离线本地规则。'
                : '填入 API Key 后即可生成 DeepSeek 复盘与对话。不填也可以使用离线本地规则。'}
          </span>
        </div>
      </div>

      {settings.warning ? (
        <div className="ai-warning" role="status">
          <TriangleAlert size={15} aria-hidden="true" />
          <span>{settings.warning}</span>
        </div>
      ) : null}

      <form className="ai-settings-form" onSubmit={(event) => void handleSave(event)} noValidate>
        <div className="field">
          <label className="field-label" htmlFor={`${uid}-key`}>
            DeepSeek API Key
          </label>
          <div className="input-with-action">
            <input
              id={`${uid}-key`}
              className="input"
              type={revealKey ? 'text' : 'password'}
              value={apiKey}
              onChange={(event) => setApiKey(event.target.value)}
              placeholder={
                configured ? `留空保留当前密钥${settings.keyHint ? `（${settings.keyHint}）` : ''}` : 'sk-…'
              }
              autoComplete="off"
              spellCheck={false}
              disabled={busy}
            />
            <button
              type="button"
              className="input-action"
              aria-label={revealKey ? '隐藏 API Key' : '显示 API Key'}
              title={revealKey ? '隐藏' : '显示'}
              onClick={() => setRevealKey((value) => !value)}
              disabled={busy}
            >
              {revealKey ? <EyeOff size={17} aria-hidden="true" /> : <Eye size={17} aria-hidden="true" />}
            </button>
          </div>
          <p className="field-hint">
            {isMobile
              ? '密钥由 Android Keystore（AES-GCM）加密后保存在应用私有存储，不会写入 localStorage、MobileDb 或明文同步文件，也不会发送给 DeepSeek 以外的任何地方。'
              : '密钥会通过 Windows 安全存储加密保存，不会出现在复盘内容或明文同步文件里，也不会发送给 DeepSeek 以外的任何地方。'}
          </p>
        </div>

        <details className="ai-advanced">
          <summary>高级设置 · 接口地址与模型</summary>
          <div className="ai-advanced-grid">
            <div className="field">
              <label className="field-label" htmlFor={`${uid}-base-url`}>
                Base URL
              </label>
              <input
                id={`${uid}-base-url`}
                className="input"
                type="url"
                value={baseUrl}
                onChange={(event) => setBaseUrl(event.target.value)}
                placeholder={DEEPSEEK_DEFAULTS.baseUrl}
                spellCheck={false}
                disabled={busy}
              />
            </div>
            <div className="field">
              <label className="field-label" htmlFor={`${uid}-model`}>
                模型
              </label>
              <input
                id={`${uid}-model`}
                className="input"
                type="text"
                value={model}
                onChange={(event) => setModel(event.target.value)}
                placeholder={DEEPSEEK_DEFAULTS.model}
                spellCheck={false}
                disabled={busy}
              />
            </div>
          </div>
          <p className="field-hint">
            默认使用 DeepSeek 官方地址和 deepseek-chat。也支持兼容 OpenAI Chat Completions 的其他端点。
          </p>
        </details>

        {formError ? (
          <div className="form-error" role="alert">
            <TriangleAlert size={16} aria-hidden="true" />
            <span>{formError}</span>
          </div>
        ) : null}
        {testResult ? (
          <div className="form-success" role="status">
            <CheckCircle2 size={16} aria-hidden="true" />
            <span>
              连接成功 · 延迟 {testResult.latencyMs} ms
              {testResult.models.length > 0 ? ` · 可用模型：${testResult.models.join('、')}` : ''}
            </span>
          </div>
        ) : null}

        <div className="ai-settings-actions">
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {saving ? '保存中…' : configured ? '保存修改' : '保存并启用'}
          </button>
          <button
            type="button"
            className="btn btn-soft"
            onClick={() => void handleTest()}
            disabled={busy || !configured}
            title={configured ? '用已保存的设置测试连接' : '请先保存 API Key'}
          >
            {testing ? '测试中…' : '测试连接'}
          </button>
          {settings.source === 'local' ? (
            <button
              type="button"
              className="btn btn-ghost btn-danger-text"
              onClick={() => setConfirmClear(true)}
              disabled={busy}
            >
              <Trash2 size={15} aria-hidden="true" />
              清除密钥
            </button>
          ) : null}
        </div>
      </form>

      <ConfirmDialog
        open={confirmClear}
        title="清除本地 API Key？"
        description="清除后，Reflect 将无法再调用 DeepSeek；对话与复盘会自动改用离线本地规则。已经生成的复盘仍会保留，你可以随时重新填入密钥。"
        confirmLabel="确认清除"
        loading={clearing}
        onConfirm={() => void handleClear()}
        onCancel={() => {
          if (!clearing) setConfirmClear(false)
        }}
      />
    </div>
  )
}
