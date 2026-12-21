import { z } from 'zod'
import { CHANNELS } from '@shared/channels'
import {
  categoryIdSchema,
  commitmentIdSchema,
  createCategoryInputSchema,
  createCommitmentInputSchema,
  createEntryInputSchema,
  entryIdSchema,
  generateReportInputSchema,
  listCommitmentsInputSchema,
  listReportsInputSchema,
  rangeQuerySchema,
  reportIdSchema,
  saveAiSettingsInputSchema,
  snoozeInputSchema,
  updateCategoryInputSchema,
  updateCommitmentInputSchema,
  updateEntryInputSchema,
  updatePrefsInputSchema
} from '@shared/contracts'
import type { AppInfo, Result } from '@shared/types'
import type { AiService } from './modules/ai/ai-service'
import type { AnalyticsService } from './modules/analytics'
import type { CategoryService } from './modules/categories'
import type { CommitmentService } from './modules/commitments'
import type { EntryService } from './modules/entries'
import type { PreferencesService } from './modules/preferences'
import { toErrorPayload } from './errors'

export interface IpcHandlerLike {
  handle(
    channel: string,
    listener: (event: unknown, ...args: unknown[]) => unknown
  ): void
}

export interface IpcDependencies {
  categories: CategoryService
  entries: EntryService
  analytics: AnalyticsService
  commitments: CommitmentService
  ai: AiService
  prefs: PreferencesService
  timezone: string
  appInfo: () => AppInfo
  snooze: (minutes: number) => boolean
  onPrefsChanged: () => void
  onRendererReady: () => void
}

const categoryUpdateEnvelope = z.object({
  id: z.string().min(1),
  input: updateCategoryInputSchema
})
const entryUpdateEnvelope = z.object({
  id: z.string().min(1),
  input: updateEntryInputSchema
})
const commitmentUpdateEnvelope = z.object({
  id: z.string().min(1),
  input: updateCommitmentInputSchema
})

export function registerIpcHandlers(ipc: IpcHandlerLike, deps: IpcDependencies): void {
  const handle = <T>(
    channel: string,
    handler: (raw: unknown) => T | Promise<T>
  ): void => {
    ipc.handle(channel, async (_event, raw) => {
      try {
        const data = await handler(raw)
        return { ok: true, data } satisfies Result<T>
      } catch (error) {
        return { ok: false, error: toErrorPayload(error) } satisfies Result<T>
      }
    })
  }

  // ── App ──────────────────────────────────────────────────────────────────
  handle(CHANNELS.appInfo, () => deps.appInfo())
  handle(CHANNELS.appRendererReady, () => {
    deps.onRendererReady()
    return true
  })

  // ── Categories ───────────────────────────────────────────────────────────
  handle(CHANNELS.categoriesList, () => deps.categories.list())
  handle(CHANNELS.categoriesCreate, (raw) =>
    deps.categories.create(createCategoryInputSchema.parse(raw))
  )
  handle(CHANNELS.categoriesUpdate, (raw) => {
    const payload = categoryUpdateEnvelope.parse(raw)
    return deps.categories.update(payload.id, payload.input)
  })
  handle(CHANNELS.categoriesRemove, (raw) =>
    deps.categories.remove(categoryIdSchema.parse(raw).id)
  )

  // ── Entries ──────────────────────────────────────────────────────────────
  handle(CHANNELS.entriesList, (raw) => {
    const query = rangeQuerySchema.parse(raw)
    return deps.entries.listByRange({ ...query, timezone: deps.timezone })
  })
  handle(CHANNELS.entriesCreate, (raw) =>
    deps.entries.create(createEntryInputSchema.parse(raw))
  )
  handle(CHANNELS.entriesUpdate, (raw) => {
    const payload = entryUpdateEnvelope.parse(raw)
    return deps.entries.update(payload.id, payload.input)
  })
  handle(CHANNELS.entriesRemove, (raw) =>
    deps.entries.remove(entryIdSchema.parse(raw).id)
  )

  // ── Analytics ────────────────────────────────────────────────────────────
  handle(CHANNELS.analyticsSummary, (raw) =>
    deps.analytics.summary(rangeQuerySchema.parse(raw))
  )

  // ── Commitments ──────────────────────────────────────────────────────────
  handle(CHANNELS.horizonsList, () => deps.commitments.listHorizons())
  handle(CHANNELS.commitmentsList, (raw) =>
    deps.commitments.list(listCommitmentsInputSchema.parse(raw).horizonKey)
  )
  handle(CHANNELS.commitmentsCreate, (raw) =>
    deps.commitments.create(createCommitmentInputSchema.parse(raw))
  )
  handle(CHANNELS.commitmentsUpdate, (raw) => {
    const payload = commitmentUpdateEnvelope.parse(raw)
    return deps.commitments.update(payload.id, payload.input)
  })
  handle(CHANNELS.commitmentsRemove, (raw) =>
    deps.commitments.remove(commitmentIdSchema.parse(raw).id)
  )

  // ── AI ───────────────────────────────────────────────────────────────────
  handle(CHANNELS.aiGetSettings, () => deps.ai.getSettings())
  handle(CHANNELS.aiSaveSettings, (raw) =>
    deps.ai.saveSettings(saveAiSettingsInputSchema.parse(raw))
  )
  handle(CHANNELS.aiClearKey, () => deps.ai.clearLocalKey())
  handle(CHANNELS.aiTestConnection, () => deps.ai.testConnection())
  handle(CHANNELS.aiGenerateReport, (raw) =>
    deps.ai.generateReport(generateReportInputSchema.parse(raw))
  )
  handle(CHANNELS.aiListReports, (raw) => {
    const input = listReportsInputSchema.parse(raw ?? {})
    return deps.ai.listReports(input.limit ?? 30)
  })
  handle(CHANNELS.aiGetReport, (raw) =>
    deps.ai.getReport(reportIdSchema.parse(raw).id)
  )

  // ── Preferences ──────────────────────────────────────────────────────────
  handle(CHANNELS.prefsGet, () => deps.prefs.get())
  handle(CHANNELS.prefsUpdate, (raw) => {
    const input = updatePrefsInputSchema.parse(raw)
    const result = deps.prefs.update(input)
    deps.onPrefsChanged()
    return result
  })
  handle(CHANNELS.prefsSnooze, (raw) => {
    const input = snoozeInputSchema.parse(raw ?? {})
    return { scheduled: deps.snooze(input.minutes ?? 10) }
  })
}
