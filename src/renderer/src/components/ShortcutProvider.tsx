import { useEffect, type ReactNode } from 'react'
import { isMobileRuntime } from '../lib/mobile-api'
import { hotkeyForIndex, hotkeyFromKeyboardEvent } from '../lib/shortcuts'

/**
 * Scans the currently active surface (the top-most modal, or the whole window)
 * and gives every visible clickable option a deterministic Alt-based shortcut.
 * The shortcut is written into a real, absolutely positioned <kbd> badge so it
 * stays visible even on icon-only buttons, without changing accessible names.
 */

const CANDIDATE_SELECTOR = [
  'button',
  'a[href]',
  '[role="button"]',
  '[role="tab"]',
  'summary',
  'label.goal-check-wrap',
  'label.checkbox-row'
].join(', ')

interface BadgeBinding {
  combo: string
  badge: HTMLElement
}

function activeScope(): ParentNode {
  const modals = document.querySelectorAll<HTMLElement>('.modal-backdrop')
  const topModal = modals[modals.length - 1]
  if (topModal) return topModal
  return document
}

function isUsableControl(element: HTMLElement): boolean {
  if (element.closest('[inert]')) return false
  if (element.getClientRects().length === 0) return false
  const style = window.getComputedStyle(element)
  if (style.display === 'none' || style.visibility === 'hidden') return false
  return true
}

function isDisabledControl(element: HTMLElement): boolean {
  return element.matches(':disabled, [aria-disabled="true"]')
}

function collectControls(scope: ParentNode): HTMLElement[] {
  const controls: HTMLElement[] = []
  scope.querySelectorAll<HTMLElement>(CANDIDATE_SELECTOR).forEach((element) => {
    if (element.matches('label.checkbox-row, label.goal-check-wrap')) {
      if (!element.querySelector('input[type="checkbox"]')) return
    }
    if (!isUsableControl(element)) return
    controls.push(element)
  })
  return controls
}

export function ShortcutProvider({ children }: { children: ReactNode }): React.JSX.Element {
  useEffect(() => {
    if (isMobileRuntime()) return

    const bindings = new Map<HTMLElement, BadgeBinding>()
    let byCombo = new Map<string, HTMLElement>()
    let timer: number | null = null
    let disposed = false

    const clearBinding = (element: HTMLElement): void => {
      const binding = bindings.get(element)
      if (!binding) return
      binding.badge.remove()
      element.classList.remove('has-hotkey')
      delete element.dataset.hotkey
      element.removeAttribute('aria-keyshortcuts')
      bindings.delete(element)
    }

    const scan = (): void => {
      timer = null
      if (disposed) return
      const scope = activeScope()
      const controls = collectControls(scope)
      const next = new Set(controls)

      for (const element of [...bindings.keys()]) {
        if (!next.has(element)) clearBinding(element)
      }

      byCombo = new Map()
      controls.forEach((element, index) => {
        const combo = hotkeyForIndex(index)
        if (!combo) {
          clearBinding(element)
          return
        }
        let binding = bindings.get(element)
        if (!binding) {
          const badge = document.createElement('kbd')
          badge.className = 'hotkey-badge'
          badge.dataset.hotkeyBadge = ''
          badge.setAttribute('aria-hidden', 'true')
          badge.textContent = combo
          binding = { combo, badge }
          bindings.set(element, binding)
        } else if (binding.combo !== combo) {
          binding.combo = combo
          binding.badge.textContent = combo
        }

        if (!element.classList.contains('has-hotkey')) element.classList.add('has-hotkey')
        if (element.dataset.hotkey !== combo) element.dataset.hotkey = combo
        if (element.getAttribute('aria-keyshortcuts') !== combo) {
          element.setAttribute('aria-keyshortcuts', combo)
        }
        // Keep the badge as the last child. A re-render can replace a button's
        // React-managed children, in which case the observer brings it back.
        if (binding.badge.parentNode !== element || element.lastElementChild !== binding.badge) {
          element.appendChild(binding.badge)
        }
        byCombo.set(combo, element)
      })
    }

    const scheduleScan = (): void => {
      if (disposed || timer !== null) return
      // A macrotask lets React finish a commit and also avoids running scans
      // from inside MutationObserver's microtask checkpoint.
      timer = window.setTimeout(scan, 0)
    }

    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.defaultPrevented || event.repeat) return
      const combo = hotkeyFromKeyboardEvent(event)
      if (!combo) return
      const element = byCombo.get(combo)
      if (!element) return
      const scope = activeScope()
      if (!element.isConnected || !scope.contains(element)) return
      if (!isUsableControl(element) || isDisabledControl(element)) return

      event.preventDefault()
      event.stopPropagation()
      element.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
      if (typeof element.focus === 'function') element.focus({ preventScroll: true })
      element.click()
    }

    const observer = new MutationObserver((records) => {
      // Ignore purely decorative changes such as a badge's own text updates.
      const meaningful = records.some(
        (record) =>
          record.type === 'childList' ||
          record.attributeName === 'disabled' ||
          record.attributeName === 'aria-disabled' ||
          record.attributeName === 'hidden' ||
          record.attributeName === 'open' ||
          record.attributeName === 'class' ||
          record.attributeName === 'style'
      )
      if (meaningful) scheduleScan()
    })

    observer.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['disabled', 'aria-disabled', 'hidden', 'open', 'class', 'style']
    })
    window.addEventListener('keydown', handleKeyDown, true)
    window.addEventListener('resize', scheduleScan)
    scheduleScan()

    return () => {
      disposed = true
      if (timer !== null) window.clearTimeout(timer)
      observer.disconnect()
      window.removeEventListener('keydown', handleKeyDown, true)
      window.removeEventListener('resize', scheduleScan)
      for (const element of [...bindings.keys()]) clearBinding(element)
    }
  }, [])

  return <>{children}</>
}
