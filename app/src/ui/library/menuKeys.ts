import type { KeyboardEvent } from 'react'

/** The arrows, Home and End move the focus between a menu's words, round its ends. Whether the key was one of them. */
export function moveInMenu(e: KeyboardEvent<HTMLElement>): boolean {
  const items = [...e.currentTarget.querySelectorAll('button')]
  const at = items.indexOf(document.activeElement as HTMLButtonElement)
  const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key]
  const to = step ? (at + step + items.length) % items.length : e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 : undefined
  if (to === undefined) return false
  e.preventDefault()
  items[to]?.focus()
  return true
}
