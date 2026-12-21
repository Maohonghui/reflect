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
  aiListReports: 'ai:listReports',
  aiGetReport: 'ai:getReport',

  prefsGet: 'prefs:get',
  prefsUpdate: 'prefs:update',
  prefsSnooze: 'prefs:snooze'
} as const
