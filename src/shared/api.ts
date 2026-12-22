import type {
  AddCommitmentProgressInput,
  CreateCategoryInput,
  CreateCommitmentInput,
  CreateHabitInput,
  CreateIdeaInput,
  CreateEntryInput,
  GenerateReportInput,
  ListIdeasInput,
  RenameConversationInput,
  SendChatInput,
  SaveAiSettingsInput,
  ToggleHabitCheckinInput,
  UpdateCategoryInput,
  UpdateCommitmentInput,
  UpdateEntryInput,
  UpdateHabitInput,
  UpdateIdeaInput,
  UpdatePrefsInput
} from './contracts'
import type {
  AiChatReply,
  AiConversation,
  AiConversationDetail,
  AiConversationSummary,
  AiReport,
  AiReportSummary,
  AiSettingsPublic,
  AiTestResult,
  AnalyticsSummary,
  AppInfo,
  Category,
  CategoryRemoveResult,
  Commitment,
  CommitmentProgress,
  CommitmentProgressResult,
  DesktopPrefs,
  EntryListResult,
  ExportResult,
  Horizon,
  Habit,
  HabitCheckin,
  HabitCheckinResult,
  Idea,
  ImportResult,
  PeriodQuery,
  ReminderEvent,
  Result,
  SyncResult,
  SyncStatus,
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
    listProgress(id: string): Promise<Result<CommitmentProgress[]>>
    addProgress(id: string, input: AddCommitmentProgressInput): Promise<Result<CommitmentProgressResult>>
  }
  habits: {
    list(): Promise<Result<Habit[]>>
    create(input: CreateHabitInput): Promise<Result<Habit>>
    update(id: string, input: UpdateHabitInput): Promise<Result<Habit>>
    remove(id: string): Promise<Result<{ id: string }>>
    listCheckins(): Promise<Result<HabitCheckin[]>>
    toggleCheckin(input: ToggleHabitCheckinInput): Promise<Result<HabitCheckinResult>>
  }
  ideas: {
    list(input?: ListIdeasInput): Promise<Result<Idea[]>>
    create(input: CreateIdeaInput): Promise<Result<Idea>>
    update(id: string, input: UpdateIdeaInput): Promise<Result<Idea>>
    remove(id: string): Promise<Result<{ id: string }>>
  }
  ai: {
    getSettings(): Promise<Result<AiSettingsPublic>>
    saveSettings(input: SaveAiSettingsInput): Promise<Result<AiSettingsPublic>>
    clearKey(): Promise<Result<AiSettingsPublic>>
    testConnection(): Promise<Result<AiTestResult>>
    generateReport(input: GenerateReportInput): Promise<Result<AiReport>>
    generateLocalReport(input: GenerateReportInput): Promise<Result<AiReport>>
    removeReport(id: string): Promise<Result<{ id: string }>>
    listReports(limit?: number): Promise<Result<AiReportSummary[]>>
    getReport(id: string): Promise<Result<AiReport>>
    chat(input: SendChatInput, onDelta: (delta: string) => void): Promise<Result<AiChatReply>>
    cancelChat(requestId: string): Promise<Result<{ cancelled: boolean }>>
    listConversations(limit?: number): Promise<Result<AiConversationSummary[]>>
    getConversation(id: string): Promise<Result<AiConversationDetail>>
    renameConversation(input: RenameConversationInput): Promise<Result<AiConversation>>
    removeConversation(id: string): Promise<Result<{ id: string; deletedMessageIds: string[] }>>
    removeMessage(id: string): Promise<Result<{ id: string; deletedIds: string[] }>>
  }
  sync: {
    getStatus(): Promise<Result<SyncStatus>>
    chooseFolder(): Promise<Result<SyncStatus | null>>
    setFolder(folderPath: string): Promise<Result<SyncStatus>>
    clearFolder(): Promise<Result<SyncStatus>>
    openFolder(): Promise<Result<boolean>>
    now(): Promise<Result<SyncResult>>
    exportFile(): Promise<Result<ExportResult | null>>
    importFile(): Promise<Result<ImportResult | null>>
  }
  prefs: {
    get(): Promise<Result<DesktopPrefs>>
    update(input: UpdatePrefsInput): Promise<Result<DesktopPrefs>>
    snooze(minutes?: number): Promise<Result<{ scheduled: boolean }>>
  }
}
