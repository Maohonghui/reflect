import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import type { ReflectApi } from '../shared/api'
import { CHANNELS } from '../shared/channels'
import type { AiChatDeltaEvent, ReminderEvent, Result } from '../shared/types'

function invoke<T>(channel: string, payload?: unknown): Promise<Result<T>> {
  return ipcRenderer.invoke(channel, payload) as Promise<Result<T>>
}

const api: ReflectApi = {
  app: {
    info: () => invoke(CHANNELS.appInfo),
    rendererReady: () => invoke(CHANNELS.appRendererReady),
    onReminder: (listener: (event: ReminderEvent) => void) => {
      const wrapped = (_event: IpcRendererEvent, payload: ReminderEvent): void => {
        listener(payload)
      }
      ipcRenderer.on(CHANNELS.reminderFire, wrapped)
      return () => {
        ipcRenderer.removeListener(CHANNELS.reminderFire, wrapped)
      }
    }
  },
  categories: {
    list: () => invoke(CHANNELS.categoriesList),
    create: (input) => invoke(CHANNELS.categoriesCreate, input),
    update: (id, input) => invoke(CHANNELS.categoriesUpdate, { id, input }),
    remove: (id) => invoke(CHANNELS.categoriesRemove, { id })
  },
  entries: {
    list: (query) => invoke(CHANNELS.entriesList, query),
    create: (input) => invoke(CHANNELS.entriesCreate, input),
    update: (id, input) => invoke(CHANNELS.entriesUpdate, { id, input }),
    remove: (id) => invoke(CHANNELS.entriesRemove, { id })
  },
  analytics: {
    summary: (query) => invoke(CHANNELS.analyticsSummary, query)
  },
  horizons: {
    list: () => invoke(CHANNELS.horizonsList)
  },
  commitments: {
    list: (horizonKey) => invoke(CHANNELS.commitmentsList, { horizonKey }),
    create: (input) => invoke(CHANNELS.commitmentsCreate, input),
    update: (id, input) => invoke(CHANNELS.commitmentsUpdate, { id, input }),
    remove: (id) => invoke(CHANNELS.commitmentsRemove, { id }),
    listProgress: (id) => invoke(CHANNELS.commitmentsListProgress, { id }),
    addProgress: (id, input) => invoke(CHANNELS.commitmentsAddProgress, { id, input })
  },
  habits: {
    list: () => invoke(CHANNELS.habitsList),
    create: (input) => invoke(CHANNELS.habitsCreate, input),
    update: (id, input) => invoke(CHANNELS.habitsUpdate, { id, input }),
    remove: (id) => invoke(CHANNELS.habitsRemove, { id }),
    listCheckins: () => invoke(CHANNELS.habitsListCheckins),
    toggleCheckin: (input) => invoke(CHANNELS.habitsToggleCheckin, input)
  },
  ideas: {
    list: (input) => invoke(CHANNELS.ideasList, input ?? {}),
    create: (input) => invoke(CHANNELS.ideasCreate, input),
    update: (id, input) => invoke(CHANNELS.ideasUpdate, { id, input }),
    remove: (id) => invoke(CHANNELS.ideasRemove, { id })
  },
  ai: {
    getSettings: () => invoke(CHANNELS.aiGetSettings),
    saveSettings: (input) => invoke(CHANNELS.aiSaveSettings, input),
    clearKey: () => invoke(CHANNELS.aiClearKey),
    testConnection: () => invoke(CHANNELS.aiTestConnection),
    generateReport: (input) => invoke(CHANNELS.aiGenerateReport, input),
    generateLocalReport: (input) => invoke(CHANNELS.aiGenerateLocalReport, input),
    removeReport: (id) => invoke(CHANNELS.aiRemoveReport, { id }),
    listReports: (limit) => invoke(CHANNELS.aiListReports, limit === undefined ? {} : { limit }),
    getReport: (id) => invoke(CHANNELS.aiGetReport, { id }),
    chat: (input, onDelta) => {
      const wrapped = (_event: IpcRendererEvent, payload: AiChatDeltaEvent): void => {
        if (payload.requestId === input.requestId) onDelta(payload.delta)
      }
      ipcRenderer.on(CHANNELS.aiChatDelta, wrapped)
      return invoke<import('../shared/types').AiChatReply>(CHANNELS.aiChat, input).finally(() => {
        ipcRenderer.removeListener(CHANNELS.aiChatDelta, wrapped)
      })
    },
    cancelChat: (requestId) => invoke(CHANNELS.aiCancelChat, { requestId }),
    listConversations: (limit) => invoke(CHANNELS.aiListConversations, limit === undefined ? {} : { limit }),
    getConversation: (id) => invoke(CHANNELS.aiGetConversation, { id }),
    renameConversation: (input) => invoke(CHANNELS.aiRenameConversation, input),
    removeConversation: (id) => invoke(CHANNELS.aiRemoveConversation, { id }),
    removeMessage: (id) => invoke(CHANNELS.aiRemoveMessage, { id })
  },
  sync: {
    getStatus: () => invoke(CHANNELS.syncGetStatus),
    chooseFolder: () => invoke(CHANNELS.syncChooseFolder),
    setFolder: (folderPath) => invoke(CHANNELS.syncSetFolder, { folderPath }),
    clearFolder: () => invoke(CHANNELS.syncClearFolder),
    openFolder: () => invoke(CHANNELS.syncOpenFolder),
    now: () => invoke(CHANNELS.syncNow),
    exportFile: () => invoke(CHANNELS.syncExportFile),
    importFile: () => invoke(CHANNELS.syncImportFile)
  },
  prefs: {
    get: () => invoke(CHANNELS.prefsGet),
    update: (input) => invoke(CHANNELS.prefsUpdate, input),
    snooze: (minutes) =>
      invoke(CHANNELS.prefsSnooze, minutes === undefined ? {} : { minutes })
  }
}

contextBridge.exposeInMainWorld('reflect', api)
