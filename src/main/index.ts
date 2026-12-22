import { join } from 'node:path'
import { existsSync, mkdirSync } from 'node:fs'
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  nativeImage,
  powerMonitor,
  safeStorage,
  shell,
  Tray
} from 'electron'
import type { OpenDialogOptions, SaveDialogOptions } from 'electron'
import { CHANNELS } from '@shared/channels'
import { getTodayKey } from '@shared/date'
import type { AppInfo, ReminderEvent } from '@shared/types'
import { openDatabase } from './db/connection'
import { registerIpcHandlers } from './ipc'
import { AiService } from './modules/ai/ai-service'
import { DeepSeekClient } from './modules/ai/deepseek'
import { AnalyticsService } from './modules/analytics'
import { CategoryService } from './modules/categories'
import { CommitmentService } from './modules/commitments'
import { EntryService } from './modules/entries'
import { HabitsService } from './modules/habits'
import { IdeasService } from './modules/ideas'
import { PreferencesService, type AutoLaunchAdapter } from './modules/preferences'
import { ReminderScheduler } from './modules/reminders'
import { SettingsStore } from './modules/settings-store'
import { SyncService } from './modules/sync/sync-service'
import type { SecretStore } from './security/secret-store'

app.setName('Reflect')
app.setPath('userData', join(app.getPath('appData'), 'Reflect'))
// Needed so the in-app chime can play when a reminder surfaces the window.
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required')

const gotSingleInstanceLock = app.requestSingleInstanceLock()

let mainWindow: BrowserWindow | null = null
let tray: Tray | null = null
let scheduler: ReminderScheduler | null = null
let database: ReturnType<typeof openDatabase> | null = null
let isQuitting = false
let rendererReady = false
let pendingReminder: ReminderEvent | null = null
let lastPresentedDate = getTodayKey()

function resourcePath(name: string): string {
  return app.isPackaged ? join(process.resourcesPath, name) : join(app.getAppPath(), 'build', name)
}

function appInfo(): AppInfo {
  return {
    version: app.getVersion(),
    isPackaged: app.isPackaged,
    platform: process.platform
  }
}

function showMainWindow(): void {
  if (!mainWindow || mainWindow.isDestroyed()) return
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.show()
  mainWindow.focus()
  lastPresentedDate = getTodayKey()
}

function deliverReminder(event: ReminderEvent): void {
  showMainWindow()
  if (!mainWindow || mainWindow.webContents.isDestroyed()) return
  if (rendererReady) {
    mainWindow.webContents.send(CHANNELS.reminderFire, event)
  } else {
    pendingReminder = event
  }
}

function flushPendingReminder(): void {
  if (!pendingReminder || !mainWindow || mainWindow.webContents.isDestroyed()) return
  const event = pendingReminder
  pendingReminder = null
  mainWindow.webContents.send(CHANNELS.reminderFire, event)
}

function createMainWindow(): BrowserWindow {
  const iconPath = resourcePath('icon.png')
  const window = new BrowserWindow({
    width: 1320,
    height: 860,
    minWidth: 1060,
    minHeight: 700,
    show: false,
    title: 'Reflect',
    backgroundColor: '#F6F1E7',
    autoHideMenuBar: true,
    icon: existsSync(iconPath) ? iconPath : undefined,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      spellcheck: false
    }
  })
  window.setMenuBarVisibility(false)
  window.once('ready-to-show', () => {
    if (!isQuitting) window.show()
  })
  window.on('close', (event) => {
    if (!isQuitting) {
      event.preventDefault()
      window.hide()
    }
  })
  window.on('session-end', () => {
    isQuitting = true
  })
  window.webContents.on('did-start-loading', () => {
    rendererReady = false
  })
  window.webContents.on('will-navigate', (event) => {
    // The UI is a single HashRouter page; block any external navigation.
    event.preventDefault()
  })
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.webContents.on('will-attach-webview', (event) => {
    event.preventDefault()
  })

  const devUrl = process.env.ELECTRON_RENDERER_URL
  if (!app.isPackaged && devUrl) {
    void window.loadURL(devUrl)
  } else {
    void window.loadFile(join(__dirname, '../renderer/index.html'))
  }
  return window
}

function createTray(): void {
  const trayPath = resourcePath('tray.png')
  const image = existsSync(trayPath)
    ? nativeImage.createFromPath(trayPath)
    : nativeImage.createEmpty()
  tray = new Tray(image)
  tray.setToolTip('Reflect · 看见自己的时间')
  tray.setContextMenu(
    Menu.buildFromTemplate([
      {
        label: '打开 Reflect',
        click: () => showMainWindow()
      },
      { type: 'separator' },
      {
        label: '退出 Reflect',
        click: () => {
          isQuitting = true
          app.quit()
        }
      }
    ])
  )
  tray.on('click', () => showMainWindow())
  tray.on('double-click', () => showMainWindow())
}

function createElectronAutoLaunch(allowSystemChanges = true): AutoLaunchAdapter {
  const devArgs = [app.getAppPath()]
  return {
    isEnabled() {
      if (!allowSystemChanges) return false
      const settings = app.isPackaged
        ? app.getLoginItemSettings()
        : app.getLoginItemSettings({ path: process.execPath, args: devArgs })
      return settings.openAtLogin
    },
    setEnabled(enabled: boolean) {
      if (!allowSystemChanges) return
      if (app.isPackaged) {
        app.setLoginItemSettings({ openAtLogin: enabled })
      } else {
        app.setLoginItemSettings({
          openAtLogin: enabled,
          path: process.execPath,
          args: devArgs
        })
      }
    }
  }
}

function createSecretStore(): SecretStore {
  return {
    isAvailable() {
      try {
        return safeStorage.isEncryptionAvailable()
      } catch {
        return false
      }
    },
    encryptString(plain) {
      return safeStorage.encryptString(plain).toString('base64')
    },
    decryptString(payload) {
      return safeStorage.decryptString(Buffer.from(payload, 'base64'))
    }
  }
}

async function bootstrap(): Promise<void> {
  app.setAppUserModelId('com.reflect.daily')
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Shanghai'
  const isolatedDataDir = process.env.REFLECT_DATA_DIR?.trim()
  const dataDir = isolatedDataDir || join(app.getPath('userData'), 'data')
  mkdirSync(dataDir, { recursive: true })
  const db = openDatabase(join(dataDir, 'reflect.db'))
  database = db

  const store = new SettingsStore(db)
  const categories = new CategoryService(db)
  const entries = new EntryService(db, timezone)
  const analytics = new AnalyticsService(db, timezone)
  const commitments = new CommitmentService(db)
  const habits = new HabitsService(db, Date.now, timezone)
  const ideas = new IdeasService(db)
  const sync = new SyncService(db, store)
  // Isolated data directories are a development/test hook; never let them change
  // the operating system's login-item settings on first run.
  const manageSystemIntegration = app.isPackaged && !isolatedDataDir
  const prefs = new PreferencesService(
    store,
    createElectronAutoLaunch(manageSystemIntegration),
    manageSystemIntegration
  )
  prefs.initializeAutoLaunch()

  const ai = new AiService(
    db,
    store,
    createSecretStore(),
    new DeepSeekClient(),
    analytics,
    commitments,
    {
      apiKey: process.env.DEEPSEEK_API_KEY,
      baseUrl: process.env.DEEPSEEK_BASE_URL,
      model: process.env.DEEPSEEK_MODEL
    },
    Date.now,
    timezone
  )

  scheduler = new ReminderScheduler({
    now: Date.now,
    getPrefs: () => prefs.get(),
    getLastTriggeredDate: () => store.get('reminder.lastTriggeredDate'),
    setLastTriggeredDate: (dateKey) => store.set('reminder.lastTriggeredDate', dateKey),
    onFire: (event) => deliverReminder(event)
  })

  registerIpcHandlers(ipcMain, {
    categories,
    entries,
    analytics,
    commitments,
    habits,
    ideas,
    ai,
    sync,
    prefs,
    timezone,
    appInfo,
    snooze: (minutes) => scheduler?.snooze(minutes) ?? false,
    onPrefsChanged: () => {
      if (!prefs.get().reminderEnabled) scheduler?.cancelSnooze()
    },
    onRendererReady: () => {
      rendererReady = true
      flushPendingReminder()
    },
    pickSyncFolder: async (defaultPath) => {
      const fallback = join(app.getPath('documents'), 'ReflectSync')
      mkdirSync(fallback, { recursive: true })
      const options: OpenDialogOptions = {
        title: '选择同步文件夹（建议放在网盘同步目录）',
        defaultPath: defaultPath || fallback,
        properties: ['openDirectory', 'createDirectory']
      }
      const result = mainWindow
        ? await dialog.showOpenDialog(mainWindow, options)
        : await dialog.showOpenDialog(options)
      return result.canceled ? null : (result.filePaths[0] ?? null)
    },
    revealPath: async (path) => {
      const failure = await shell.openPath(path)
      if (failure) throw new Error(failure)
    },
    pickSyncExportPath: async (defaultName) => {
      const folder = sync.getStatus().folderPath || app.getPath('documents')
      const options: SaveDialogOptions = {
        title: '导出明文同步文件',
        defaultPath: join(folder, defaultName),
        filters: [{ name: '时笺同步文件', extensions: ['json'] }]
      }
      const result = mainWindow
        ? await dialog.showSaveDialog(mainWindow, options)
        : await dialog.showSaveDialog(options)
      return result.canceled || !result.filePath ? null : result.filePath
    },
    pickSyncImportPath: async () => {
      const folder = sync.getStatus().folderPath || app.getPath('documents')
      const options: OpenDialogOptions = {
        title: '导入明文同步文件',
        defaultPath: folder,
        properties: ['openFile'],
        filters: [{ name: '时笺同步文件', extensions: ['json'] }]
      }
      const result = mainWindow
        ? await dialog.showOpenDialog(mainWindow, options)
        : await dialog.showOpenDialog(options)
      return result.canceled ? null : (result.filePaths[0] ?? null)
    }
  })

  mainWindow = createMainWindow()
  createTray()
  scheduler.start()

  const handleWakeOrUnlock = (): void => {
    scheduler?.tick()
    const today = getTodayKey()
    if (lastPresentedDate !== today) {
      lastPresentedDate = today
      if (!mainWindow?.isVisible()) showMainWindow()
    }
  }
  powerMonitor.on('resume', handleWakeOrUnlock)
  powerMonitor.on('unlock-screen', handleWakeOrUnlock)
}

if (!gotSingleInstanceLock) {
  app.quit()
} else {
  app.on('second-instance', () => showMainWindow())

  app.whenReady().then(async () => {
    try {
      await bootstrap()
    } catch (error) {
      console.error('[reflect] failed to start:', error)
      dialog.showErrorBox('Reflect 启动失败', '无法初始化本地数据，请查看日志或重新安装。')
      isQuitting = true
      app.quit()
    }
  })

  app.on('before-quit', () => {
    isQuitting = true
    scheduler?.stop()
    scheduler = null
  })

  app.on('will-quit', () => {
    try {
      database?.close()
    } catch {
      // already closed
    }
    database = null
    tray?.destroy()
    tray = null
  })

  // Keep the tray app alive when the window is closed/hidden.
  app.on('window-all-closed', () => undefined)
}
