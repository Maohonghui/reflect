import { REMINDER_DEFAULTS } from '@shared/constants'
import type { UpdatePrefsInput } from '@shared/contracts'
import type { DesktopPrefs } from '@shared/types'
import type { SettingsStore } from './settings-store'

export interface AutoLaunchAdapter {
  isEnabled(): boolean
  setEnabled(enabled: boolean): void
}

const KEY_AUTO_LAUNCH = 'prefs.autoLaunch'
const KEY_REMINDER_ENABLED = 'prefs.reminderEnabled'
const KEY_REMINDER_TIME = 'prefs.reminderTime'
const KEY_SOUND_ENABLED = 'prefs.soundEnabled'

export class PreferencesService {
  constructor(
    private readonly store: SettingsStore,
    private readonly autoLaunch: AutoLaunchAdapter,
    private readonly isPackaged: boolean
  ) {}

  /**
   * Installed builds enable "start at login" on first run. Development runs
   * never write the registry unless the user explicitly flips the switch.
   */
  initializeAutoLaunch(): void {
    if (!this.isPackaged) return
    if (this.store.has(KEY_AUTO_LAUNCH)) return
    try {
      this.autoLaunch.setEnabled(true)
      this.store.set(KEY_AUTO_LAUNCH, 'true')
    } catch (error) {
      console.error('[reflect] failed to enable launch at login on first run:', error)
    }
  }

  get(): DesktopPrefs {
    const storedAuto = this.store.get(KEY_AUTO_LAUNCH)
    const autoLaunch = storedAuto === undefined ? this.isPackaged : storedAuto === 'true'
    let loginItemEnabled = false
    try {
      loginItemEnabled = this.autoLaunch.isEnabled()
    } catch (error) {
      console.error('[reflect] failed to read launch-at-login state:', error)
    }
    return {
      autoLaunch,
      loginItemEnabled,
      reminderEnabled: this.store.getBoolean(KEY_REMINDER_ENABLED, true),
      reminderTime: this.store.get(KEY_REMINDER_TIME) ?? REMINDER_DEFAULTS.time,
      soundEnabled: this.store.getBoolean(KEY_SOUND_ENABLED, true)
    }
  }

  update(input: UpdatePrefsInput): DesktopPrefs {
    // Apply the OS-level change first so a failure cannot leave a stored
    // preference claiming something the system did not accept.
    if (input.autoLaunch !== undefined) {
      this.autoLaunch.setEnabled(input.autoLaunch)
      this.store.set(KEY_AUTO_LAUNCH, String(input.autoLaunch))
    }
    if (input.reminderEnabled !== undefined) {
      this.store.set(KEY_REMINDER_ENABLED, String(input.reminderEnabled))
    }
    if (input.reminderTime !== undefined) {
      this.store.set(KEY_REMINDER_TIME, input.reminderTime)
    }
    if (input.soundEnabled !== undefined) {
      this.store.set(KEY_SOUND_ENABLED, String(input.soundEnabled))
    }
    return this.get()
  }
}
