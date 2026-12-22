/**
 * Desktop shortcut vocabulary.
 *
 * Every shortcut contains Alt, so ordinary typing in inputs is never captured.
 * The first 36 controls on a screen get the short Alt+1..9/0, Alt+A..Z row;
 * larger screens spill into Ctrl+Alt+... and finally Ctrl+Alt+Shift+... .
 * The ordering is deterministic and follows DOM order (sidebar first, then page).
 */

const BASE_TOKENS = [
  '1',
  '2',
  '3',
  '4',
  '5',
  '6',
  '7',
  '8',
  '9',
  '0',
  ...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('')
]

const F_TOKENS = ['F1', 'F2', 'F3', 'F4', 'F5', 'F6', 'F7', 'F8', 'F9', 'F10', 'F11', 'F12']

export interface ShortcutTier {
  prefix: string
  modifiers: Array<'ctrl' | 'alt' | 'shift'>
  tokens: string[]
}

export const SHORTCUT_TIERS: readonly ShortcutTier[] = [
  { prefix: 'Alt', modifiers: ['alt'], tokens: BASE_TOKENS },
  { prefix: 'Ctrl+Alt', modifiers: ['ctrl', 'alt'], tokens: BASE_TOKENS },
  { prefix: 'Ctrl+Alt+Shift', modifiers: ['ctrl', 'alt', 'shift'], tokens: BASE_TOKENS },
  { prefix: 'Ctrl+Alt+Shift', modifiers: ['ctrl', 'alt', 'shift'], tokens: F_TOKENS }
]

function buildTable(): string[] {
  return SHORTCUT_TIERS.flatMap((tier) => tier.tokens.map((token) => `${tier.prefix}+${token}`))
}

/** All bindings in assignment order. 120 slots is far beyond a realistic visible screen. */
export const HOTKEY_TABLE: readonly string[] = buildTable()

export function hotkeyForIndex(index: number): string | null {
  return HOTKEY_TABLE[index] ?? null
}

/** Turn a physical key code into the token used by shortcut badges. */
export function shortcutTokenFromCode(code: string): string | null {
  const digit = /^Digit([0-9])$/.exec(code)
  if (digit) return digit[1] ?? null
  const key = /^Key([A-Z])$/.exec(code)
  if (key) return key[1] ?? null
  const fn = /^F([1-9]|1[0-2])$/.exec(code)
  if (fn) return `F${fn[1] ?? ''}`
  return null
}

/**
 * Resolve a real keyboard event to a badge label. Uses `event.code` so the
 * binding stays stable when Shift or Alt changes the produced character.
 */
export function hotkeyFromKeyboardEvent(event: KeyboardEvent): string | null {
  if (event.metaKey || event.isComposing) return null
  if (typeof event.getModifierState === 'function' && event.getModifierState('AltGraph')) return null
  const token = shortcutTokenFromCode(event.code)
  if (!token) return null
  if (!event.altKey) return null
  const parts: string[] = []
  if (event.ctrlKey) parts.push('Ctrl')
  parts.push('Alt')
  if (event.shiftKey) parts.push('Shift')
  parts.push(token)
  return parts.join('+')
}
