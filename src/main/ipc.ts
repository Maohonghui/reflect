import { z } from 'zod'
import { CHANNELS } from '@shared/channels'
import {
  addCommitmentProgressInputSchema,
  categoryIdSchema,
  cancelChatInputSchema,
  commitmentIdSchema,
  createCategoryInputSchema,
  createCommitmentInputSchema,
  createEntryInputSchema,
  createHabitInputSchema,
  createIdeaInputSchema,
  entryIdSchema,
  generateReportInputSchema,
  listConversationsInputSchema,
  listIdeasInputSchema,
  listCommitmentsInputSchema,
  listReportsInputSchema,
  rangeQuerySchema,
  renameConversationInputSchema,
  reportIdSchema,
  saveAiSettingsInputSchema,
  sendChatInputSchema,
  snoozeInputSchema,
  updateCategoryInputSchema,
  updateCommitmentInputSchema,
  updateEntryInputSchema,
  updateHabitInputSchema,
  updateIdeaInputSchema,
  toggleHabitCheckinInputSchema,
  updatePrefsInputSchema
} from '@shared/contracts'
import type { AppInfo, Result } from '@shared/types'
import type { AiService } from './modules/ai/ai-service'
import type { AnalyticsService } from './modules/analytics'
import type { CategoryService } from './modules/categories'
import type { CommitmentService } from './modules/commitments'
import type { EntryService } from './modules/entries'
import type { HabitsService } from './modules/habits'
import type { IdeasService } from './modules/ideas'
import type { PreferencesService } from './modules/preferences'
import type { SyncService } from './modules/sync/sync-service'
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
  habits: HabitsService
  ideas: IdeasService
  ai: AiService
  sync: SyncService
  prefs: PreferencesService
  timezone: string
  appInfo: () => AppInfo
  snooze: (minutes: number) => boolean
  onPrefsChanged: () => void
  onRendererReady: () => void
  pickSyncFolder: (defaultPath?: string) => Promise<string | null>
  revealPath: (path: string) => Promise<void>
  pickSyncExportPath: (defaultName: string) => Promise<string | null>
  pickSyncImportPath: () => Promise<string | null>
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
    handler: (raw: unknown, event?: unknown) => T | Promise<T>
  ): void => {
    ipc.handle(channel, async (event, raw) => {
      try {
        const data = await handler(raw, event)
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
  handle(CHANNELS.commitmentsListProgress, (raw) =>
    deps.commitments.listProgress(commitmentIdSchema.parse(raw).id)
  )
  handle(CHANNELS.commitmentsAddProgress, (raw) => {
    const payload = z
      .object({ id: z.string().min(1), input: addCommitmentProgressInputSchema })
      .parse(raw)
    return deps.commitments.addProgress(payload.id, payload.input)
  })

  // ── Habits ───────────────────────────────────────────────────────────────
  handle(CHANNELS.habitsList, () => deps.habits.list())
  handle(CHANNELS.habitsCreate, (raw) => deps.habits.create(createHabitInputSchema.parse(raw)))
  handle(CHANNELS.habitsUpdate, (raw) => {
    const payload = z.object({ id: z.string().min(1), input: updateHabitInputSchema }).parse(raw)
    return deps.habits.update(payload.id, payload.input)
  })
  handle(CHANNELS.habitsRemove, (raw) => deps.habits.remove(commitmentIdSchema.parse(raw).id))
  handle(CHANNELS.habitsListCheckins, () => deps.habits.listCheckins())
  handle(CHANNELS.habitsToggleCheckin, (raw) => {
    const input = toggleHabitCheckinInputSchema.parse(raw)
    return deps.habits.toggleCheckin(input.habitId, input.date)
  })

  // ── Box (ideas) ──────────────────────────────────────────────────────────
  handle(CHANNELS.ideasList, (raw) => deps.ideas.list(listIdeasInputSchema.parse(raw ?? {})))
  handle(CHANNELS.ideasCreate, (raw) => deps.ideas.create(createIdeaInputSchema.parse(raw)))
  handle(CHANNELS.ideasUpdate, (raw) => {
    const payload = z.object({ id: z.string().min(1), input: updateIdeaInputSchema }).parse(raw)
    return deps.ideas.update(payload.id, payload.input)
  })
  handle(CHANNELS.ideasRemove, (raw) => deps.ideas.remove(commitmentIdSchema.parse(raw).id))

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
  handle(CHANNELS.aiGenerateLocalReport, (raw) =>
    deps.ai.generateLocalReport(generateReportInputSchema.parse(raw))
  )
  handle(CHANNELS.aiRemoveReport, (raw) =>
    deps.ai.removeReport(reportIdSchema.parse(raw).id)
  )
  handle(CHANNELS.aiListReports, (raw) => {
    const input = listReportsInputSchema.parse(raw ?? {})
    return deps.ai.listReports(input.limit ?? 30)
  })
  handle(CHANNELS.aiGetReport, (raw) =>
    deps.ai.getReport(reportIdSchema.parse(raw).id)
  )
  handle(CHANNELS.aiChat, (raw, event) => {
    const input = sendChatInputSchema.parse(raw)
    return deps.ai.chat(input, (delta) => {
      const sender = (event as { sender?: { send?: (channel: string, payload: unknown) => void } } | undefined)?.sender
      sender?.send?.(CHANNELS.aiChatDelta, { requestId: input.requestId, delta })
    })
  })
  handle(CHANNELS.aiCancelChat, (raw) => deps.ai.cancelChat(cancelChatInputSchema.parse(raw).requestId))
  handle(CHANNELS.aiListConversations, (raw) => {
    const input = listConversationsInputSchema.parse(raw ?? {})
    return deps.ai.listConversations(input.limit ?? 50)
  })
  handle(CHANNELS.aiGetConversation, (raw) => deps.ai.getConversation(reportIdSchema.parse(raw).id))
  handle(CHANNELS.aiRenameConversation, (raw) =>
    deps.ai.renameConversation(renameConversationInputSchema.parse(raw))
  )
  handle(CHANNELS.aiRemoveConversation, (raw) => deps.ai.removeConversation(reportIdSchema.parse(raw).id))
  handle(CHANNELS.aiRemoveMessage, (raw) => deps.ai.removeMessage(reportIdSchema.parse(raw).id))

  // ── Plaintext folder sync ────────────────────────────────────────────────
  handle(CHANNELS.syncGetStatus, () => deps.sync.getStatus())
  handle(CHANNELS.syncChooseFolder, async () => {
    const current = deps.sync.getStatus().folderPath ?? undefined
    const picked = await deps.pickSyncFolder(current)
    return picked ? deps.sync.setFolder(picked) : null
  })
  handle(CHANNELS.syncSetFolder, (raw) => {
    const { folderPath } = z.object({ folderPath: z.string().min(1).max(1000) }).parse(raw)
    return deps.sync.setFolder(folderPath)
  })
  handle(CHANNELS.syncClearFolder, () => deps.sync.clearFolder())
  handle(CHANNELS.syncOpenFolder, async () => {
    const folder = deps.sync.ensureFolder()
    await deps.revealPath(folder)
    return true
  })
  handle(CHANNELS.syncNow, () => deps.sync.syncNow())
  handle(CHANNELS.syncExportFile, async () => {
    const picked = await deps.pickSyncExportPath(`reflect-sync-${deps.timezone ? new Date().toISOString().slice(0, 10) : ''}.json`)
    return picked ? deps.sync.exportToFile(picked) : null
  })
  handle(CHANNELS.syncImportFile, async () => {
    const picked = await deps.pickSyncImportPath()
    return picked ? deps.sync.importFromFile(picked) : null
  })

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
