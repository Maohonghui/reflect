export const CHANNELS = {
  appInfo: 'app:info',
  appRendererReady: 'app:rendererReady',
  reminderFire: 'reminder:fire',

  categoriesList: 'categories:list',
  categoriesCreate: 'categories:create',
  categoriesUpdate: 'categories:update',
  categoriesRemove: 'categories:remove',

  entriesList: 'entries:list',
  entriesCreate: 'entries:create',
  entriesUpdate: 'entries:update',
  entriesRemove: 'entries:remove',

  analyticsSummary: 'analytics:summary',

  horizonsList: 'horizons:list',
  commitmentsList: 'commitments:list',
  commitmentsCreate: 'commitments:create',
  commitmentsUpdate: 'commitments:update',
  commitmentsRemove: 'commitments:remove',

  aiGetSettings: 'ai:getSettings',
  aiSaveSettings: 'ai:saveSettings',
  aiClearKey: 'ai:clearKey',
  aiTestConnection: 'ai:testConnection',
  aiGenerateReport: 'ai:generateReport',
  aiGenerateLocalReport: 'ai:generateLocalReport',
  aiRemoveReport: 'ai:removeReport',
  aiListReports: 'ai:listReports',
  aiGetReport: 'ai:getReport',

  syncGetStatus: 'sync:getStatus',
  syncChooseFolder: 'sync:chooseFolder',
  syncSetFolder: 'sync:setFolder',
  syncClearFolder: 'sync:clearFolder',
  syncOpenFolder: 'sync:openFolder',
  syncNow: 'sync:now',
  syncExportFile: 'sync:exportFile',
  syncImportFile: 'sync:importFile',

  prefsGet: 'prefs:get',
  prefsUpdate: 'prefs:update',
  prefsSnooze: 'prefs:snooze'
} as const
