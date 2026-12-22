export const APP_NAME = 'Reflect'

export const PRESET_CATEGORIES = [
  { id: 'preset-sleep', name: '睡觉', color: '#6C7BD9' },
  { id: 'preset-work', name: '工作', color: '#2F8F9D' },
  { id: 'preset-gaming', name: '打游戏', color: '#E0805A' },
  { id: 'preset-guitar', name: '弹吉他', color: '#D7A33D' },
  { id: 'preset-fitness', name: '健身', color: '#5E9B6F' }
] as const

export const CATEGORY_PALETTE = [
  '#6C7BD9',
  '#2F8F9D',
  '#E0805A',
  '#D7A33D',
  '#5E9B6F',
  '#B36A8E',
  '#8A73C7',
  '#4F8FCB',
  '#C96F4A',
  '#4C9B8A',
  '#B8913A',
  '#7D8790'
] as const

export const UNRECORDED_COLOR = '#DED8CC'

export const HORIZON_SEEDS = [
  {
    key: 'todo',
    name: 'Todo',
    zhName: '短期任务',
    description: '今天或本周就能做完的小事，做完就勾掉。',
    placeholder: '比如：整理本周的时间记录',
    color: '#C96F4A',
    sortOrder: 1
  },
  {
    key: 'task',
    name: 'Task',
    zhName: '中期任务',
    description: '几周到几个月推进的目标，拆小一点，一步一步完成。',
    placeholder: '比如：完成一个个人项目的第一版',
    color: '#3F7F78',
    sortOrder: 2
  },
  {
    key: 'insight',
    name: 'Insight',
    zhName: '长期方向',
    description: '长期想坚持或改变的事。写下它，做到了就打个勾。',
    placeholder: '比如：减少无意识的屏幕时间',
    color: '#7B6AA8',
    sortOrder: 3
  }
] as const

export const LIMITS = {
  categoryName: 20,
  entryNote: 300,
  commitmentTitle: 100,
  commitmentDetails: 1000,
  waitReason: 500,
  progressText: 160,
  estimatedMinutes: 10080,
  habitName: 40,
  ideaContent: 2000,
  ideaTag: 20,
  ideaTags: 8,
  conversationTitle: 60,
  chatMessage: 4000,
  chatContextInsights: 5,
  entryMaxMs: 24 * 60 * 60 * 1000,
  reportDays: 3660
} as const

export const HABIT_COLORS = ['#3F7F78', '#C96F4A', '#6C7BD9', '#D7A33D', '#B36A8E', '#5E9B6F'] as const
export const HABIT_ICONS = ['sparkles', 'book', 'dumbbell', 'music', 'heart', 'sun'] as const

export const REMINDER_DEFAULTS = {
  time: '23:00',
  snoozeMinutes: 10
} as const

export const DEEPSEEK_DEFAULTS = {
  baseUrl: 'https://api.deepseek.com',
  model: 'deepseek-chat'
} as const

/** Model label stored on reports generated on-device without any network call. */
export const LOCAL_REPORT_MODEL = '本地规则' as const
