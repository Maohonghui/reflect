import type {
  CreateCategoryInput,
  CreateCommitmentInput,
  CreateEntryInput,
  GenerateReportInput,
  SaveAiSettingsInput,
  UpdateCategoryInput,
  UpdateCommitmentInput,
  UpdateEntryInput,
  UpdatePrefsInput
} from './contracts'
import type {
  AiReport,
  AiReportSummary,
  AiSettingsPublic,
  AiTestResult,
  AnalyticsSummary,
  AppInfo,
  Category,
  CategoryRemoveResult,
  Commitment,
  DesktopPrefs,
  EntryListResult,
  Horizon,
  PeriodQuery,
  ReminderEvent,
  Result,
  TimeEntryView
} from './types'

/** The complete surface exposed to the renderer through contextBridge. */
export interface ReflectApi {
  app: {
    info(): Promise<Result<AppInfo>>
    rendererReady(): Promise<Result<boolean>>
    onReminder(listener: (event: ReminderEvent) => void): () => void
  }
  categories: {
    list(): Promise<Result<Category[]>>
    create(input: CreateCategoryInput): Promise<Result<Category>>
    update(id: string, input: UpdateCategoryInput): Promise<Result<Category>>
    remove(id: string): Promise<Result<CategoryRemoveResult>>
  }
  entries: {
    list(query: PeriodQuery): Promise<Result<EntryListResult>>
    create(input: CreateEntryInput): Promise<Result<TimeEntryView>>
    update(id: string, input: UpdateEntryInput): Promise<Result<TimeEntryView>>
    remove(id: string): Promise<Result<{ id: string }>>
  }
  analytics: {
    summary(query: PeriodQuery): Promise<Result<AnalyticsSummary>>
  }
  horizons: {
    list(): Promise<Result<Horizon[]>>
  }
  commitments: {
    list(horizonKey: string): Promise<Result<Commitment[]>>
    create(input: CreateCommitmentInput): Promise<Result<Commitment>>
    update(id: string, input: UpdateCommitmentInput): Promise<Result<Commitment>>
    remove(id: string): Promise<Result<{ id: string }>>
  }
  ai: {
    getSettings(): Promise<Result<AiSettingsPublic>>
    saveSettings(input: SaveAiSettingsInput): Promise<Result<AiSettingsPublic>>
    clearKey(): Promise<Result<AiSettingsPublic>>
    testConnection(): Promise<Result<AiTestResult>>
    generateReport(input: GenerateReportInput): Promise<Result<AiReport>>
    listReports(limit?: number): Promise<Result<AiReportSummary[]>>
    getReport(id: string): Promise<Result<AiReport>>
  }
  prefs: {
    get(): Promise<Result<DesktopPrefs>>
    update(input: UpdatePrefsInput): Promise<Result<DesktopPrefs>>
    snooze(minutes?: number): Promise<Result<{ scheduled: boolean }>>
  }
}
