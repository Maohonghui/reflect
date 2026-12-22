// @vitest-environment jsdom
import { useState } from 'react'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { ShortcutProvider } from '../src/renderer/src/components/ShortcutProvider'
import {
  HOTKEY_TABLE,
  hotkeyForIndex,
  hotkeyFromKeyboardEvent,
  shortcutTokenFromCode
} from '../src/renderer/src/lib/shortcuts'

function enableDesktopMode(): void {
  ;(window as unknown as { __REFLECT_E2E_DESKTOP__: boolean }).__REFLECT_E2E_DESKTOP__ = true
}

beforeAll(() => {
  // jsdom has no layout engine. Give every attached element one synthetic rect;
  // `hidden` and inline display:none still produce no rects for visibility tests.
  Object.defineProperty(HTMLElement.prototype, 'getClientRects', {
    configurable: true,
    value: function getClientRects(this: HTMLElement): DOMRectList {
      if (this.hidden) return [] as unknown as DOMRectList
      return [{}] as unknown as DOMRectList
    }
  })
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
    configurable: true,
    value: function scrollIntoView(): void {}
  })
})

afterEach(() => {
  delete (window as unknown as { __REFLECT_E2E_DESKTOP__?: boolean }).__REFLECT_E2E_DESKTOP__
  vi.restoreAllMocks()
})

describe('shortcut vocabulary', () => {
  it('builds a unique, desktop-sized table starting with Alt+1..9, Alt+0, Alt+A', () => {
    expect(HOTKEY_TABLE.length).toBe(120)
    expect(new Set(HOTKEY_TABLE).size).toBe(HOTKEY_TABLE.length)
    expect(HOTKEY_TABLE.slice(0, 12)).toEqual([
      'Alt+1',
      'Alt+2',
      'Alt+3',
      'Alt+4',
      'Alt+5',
      'Alt+6',
      'Alt+7',
      'Alt+8',
      'Alt+9',
      'Alt+0',
      'Alt+A',
      'Alt+B'
    ])
    expect(HOTKEY_TABLE[35]).toBe('Alt+Z')
    expect(HOTKEY_TABLE[36]).toBe('Ctrl+Alt+1')
    expect(HOTKEY_TABLE[72]).toBe('Ctrl+Alt+Shift+1')
    expect(HOTKEY_TABLE[108]).toBe('Ctrl+Alt+Shift+F1')
    expect(hotkeyForIndex(1000)).toBeNull()
  })

  it('maps physical key codes and modifiers to badge labels', () => {
    expect(shortcutTokenFromCode('Digit7')).toBe('7')
    expect(shortcutTokenFromCode('KeyQ')).toBe('Q')
    expect(shortcutTokenFromCode('F12')).toBe('F12')
    expect(shortcutTokenFromCode('Slash')).toBeNull()

    const event = (init: KeyboardEventInit): KeyboardEvent => new KeyboardEvent('keydown', init)
    expect(hotkeyFromKeyboardEvent(event({ code: 'Digit1', key: '1', altKey: true }))).toBe('Alt+1')
    expect(hotkeyFromKeyboardEvent(event({ code: 'KeyA', key: 'a', altKey: true, ctrlKey: true }))).toBe(
      'Ctrl+Alt+A'
    )
    expect(
      hotkeyFromKeyboardEvent(
        event({ code: 'F6', key: 'F6', altKey: true, ctrlKey: true, shiftKey: true })
      )
    ).toBe('Ctrl+Alt+Shift+F6')
    // Plain typing and non-Alt chords never resolve, so forms stay unaffected.
    expect(hotkeyFromKeyboardEvent(event({ code: 'KeyA', key: 'a' }))).toBeNull()
    expect(hotkeyFromKeyboardEvent(event({ code: 'KeyA', key: 'a', ctrlKey: true }))).toBeNull()
    expect(hotkeyFromKeyboardEvent(event({ code: 'KeyA', key: 'a', altKey: true, metaKey: true }))).toBeNull()
  })
})

describe('ShortcutProvider', () => {
  it('badges visible controls in DOM order and clicks buttons, checkboxes and summaries', async () => {
    enableDesktopMode()
    const onAlpha = vi.fn()
    const onBeta = vi.fn()
    const onSummary = vi.fn((event: React.MouseEvent) => event.preventDefault())

    const { container } = render(
      <ShortcutProvider>
        <button type="button" onClick={onAlpha}>
          Alpha
        </button>
        <label className="checkbox-row">
          <input type="checkbox" aria-label="每周回顾" />
          Check me
        </label>
        <button type="button" disabled onClick={onBeta}>
          Disabled
        </button>
        <details>
          <summary onClick={onSummary}>More options</summary>
        </details>
      </ShortcutProvider>
    )

    const alpha = screen.getByRole('button', { name: 'Alpha' })
    const checkbox = screen.getByRole('checkbox', { name: '每周回顾' })
    const label = container.querySelector('label.checkbox-row') as HTMLElement
    const disabled = screen.getByRole('button', { name: 'Disabled' })
    const summary = container.querySelector('summary') as HTMLElement

    await waitFor(() => expect(alpha.dataset.hotkey).toBe('Alt+1'))
    expect(label.dataset.hotkey).toBe('Alt+2')
    expect(disabled.dataset.hotkey).toBe('Alt+3')
    expect(summary.dataset.hotkey).toBe('Alt+4')
    expect(alpha.querySelector('.hotkey-badge')?.textContent).toBe('Alt+1')
    expect(alpha.getAttribute('aria-keyshortcuts')).toBe('Alt+1')
    expect(alpha.querySelector('.hotkey-badge')?.getAttribute('aria-hidden')).toBe('true')
    // Badge text is hidden from the accessible name.
    expect(alpha).toHaveAccessibleName('Alpha')

    fireEvent.keyDown(window, { key: '1', code: 'Digit1', altKey: true })
    expect(onAlpha).toHaveBeenCalledTimes(1)

    expect(checkbox).not.toBeChecked()
    fireEvent.keyDown(window, { key: '2', code: 'Digit2', altKey: true })
    expect(checkbox).toBeChecked()

    // A disabled control keeps its slot but cannot fire.
    fireEvent.keyDown(window, { key: '3', code: 'Digit3', altKey: true })
    expect(onBeta).not.toHaveBeenCalled()

    fireEvent.keyDown(window, { key: '4', code: 'Digit4', altKey: true })
    expect(onSummary).toHaveBeenCalledTimes(1)

    // Repeating a held key must not fire the action twice.
    fireEvent.keyDown(window, { key: '1', code: 'Digit1', altKey: true, repeat: true })
    expect(onAlpha).toHaveBeenCalledTimes(1)
  })

  it('spills past 36 controls into Ctrl+Alt shortcuts', async () => {
    enableDesktopMode()
    const onLast = vi.fn()
    render(
      <ShortcutProvider>
        {Array.from({ length: 37 }, (_, index) => (
          <button key={index} type="button" onClick={index === 36 ? onLast : undefined}>
            Item {index + 1}
          </button>
        ))}
      </ShortcutProvider>
    )

    const last = screen.getByRole('button', { name: 'Item 37' })
    await waitFor(() => expect(last.dataset.hotkey).toBe('Ctrl+Alt+1'))
    expect(last.querySelector('.hotkey-badge')?.textContent).toBe('Ctrl+Alt+1')

    fireEvent.keyDown(window, { key: '1', code: 'Digit1', altKey: true, ctrlKey: true })
    expect(onLast).toHaveBeenCalledTimes(1)
  })

  it('only activates controls inside the top-most modal and restores the page after it closes', async () => {
    enableDesktopMode()
    const onOutside = vi.fn()
    const onInside = vi.fn()

    const build = (modalOpen: boolean): React.JSX.Element => (
      <ShortcutProvider>
        <button type="button" onClick={onOutside}>
          Outside
        </button>
        {modalOpen ? (
          <div className="modal-backdrop">
            <div className="modal">
              <button type="button" onClick={onInside}>
                Inside
              </button>
            </div>
          </div>
        ) : null}
      </ShortcutProvider>
    )

    const { rerender } = render(build(true))
    const outside = screen.getByRole('button', { name: 'Outside' })
    const inside = screen.getByRole('button', { name: 'Inside' })
    await waitFor(() => expect(inside.dataset.hotkey).toBe('Alt+1'))
    expect(outside.dataset.hotkey).toBeUndefined()
    expect(outside.querySelector('.hotkey-badge')).toBeNull()

    fireEvent.keyDown(window, { key: '1', code: 'Digit1', altKey: true })
    expect(onInside).toHaveBeenCalledTimes(1)
    expect(onOutside).not.toHaveBeenCalled()

    rerender(build(false))
    await waitFor(() => expect(outside.dataset.hotkey).toBe('Alt+1'))
    fireEvent.keyDown(window, { key: '1', code: 'Digit1', altKey: true })
    expect(onOutside).toHaveBeenCalledTimes(1)
  })

  it('keeps the badge attached when React re-renders a button label', async () => {
    enableDesktopMode()
    function Counter(): React.JSX.Element {
      const [count, setCount] = useState(0)
      return (
        <button type="button" onClick={() => setCount((value) => value + 1)}>
          Count {count}
        </button>
      )
    }
    render(
      <ShortcutProvider>
        <Counter />
      </ShortcutProvider>
    )
    const button = screen.getByRole('button', { name: 'Count 0' })
    await waitFor(() => expect(button.dataset.hotkey).toBe('Alt+1'))

    fireEvent.keyDown(window, { key: '1', code: 'Digit1', altKey: true })
    await waitFor(() => expect(button).toHaveTextContent('Count 1'))
    await waitFor(() => expect(button.querySelector('.hotkey-badge')?.textContent).toBe('Alt+1'))
    // Clicking through the restored badge still works after the re-render.
    fireEvent.keyDown(window, { key: '1', code: 'Digit1', altKey: true })
    await waitFor(() => expect(button).toHaveTextContent('Count 2'))
  })

  it('does nothing in mobile runtime', async () => {
    render(
      <ShortcutProvider>
        <button type="button">Alpha</button>
      </ShortcutProvider>
    )
    await new Promise((resolve) => window.setTimeout(resolve, 30))
    const alpha = screen.getByRole('button', { name: 'Alpha' })
    expect(alpha.dataset.hotkey).toBeUndefined()
    expect(alpha.querySelector('.hotkey-badge')).toBeNull()
  })
})
