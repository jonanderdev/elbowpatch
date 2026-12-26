import { useEffect, useRef } from 'react'

/** How long a finger stays on a piece to hold it, in ms, and how far it may wander meanwhile, in px: a finger is never quite still. */
const HOLD_MS = 500
const WANDER = 10

interface Press {
  onClick(): void
  onContextMenu(e: Event): void
  onKeyDown(e: KeyboardEvent): void
  onPointerDown(e: PointerEvent): void
  onPointerMove(e: PointerEvent): void
  onPointerUp(): void
  onPointerCancel(): void
}

/**
 * What a press on a piece does. A click opens it. Holding it with a finger, a right-click, the menu key and Shift + F10
 * ask for its menu, and the press that held it never opens it too (DESIGN.md, The piece menu).
 */
export function usePress(onOpen: () => void, onMenu: () => void): Press {
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const from = useRef({ x: 0, y: 0 })
  // Whether the press going on has held the piece. Forgotten as the next one starts: not every browser ends a hold with a click.
  const held = useRef(false)
  const rest = (): void => clearTimeout(timer.current)
  useEffect(() => () => clearTimeout(timer.current), [])
  return {
    onClick: () => {
      if (held.current) held.current = false
      else onOpen()
    },
    onContextMenu: (e) => {
      e.preventDefault()
      rest()
      onMenu()
    },
    onKeyDown: (e) => {
      held.current = false
      if (e.key !== 'ContextMenu' && !(e.shiftKey && e.key === 'F10')) return
      e.preventDefault()
      onMenu()
    },
    onPointerDown: (e) => {
      rest()
      held.current = false
      if (e.pointerType !== 'touch') return
      from.current = { x: e.clientX, y: e.clientY }
      timer.current = setTimeout(() => {
        held.current = true
        onMenu()
      }, HOLD_MS)
    },
    onPointerMove: (e) => {
      if (Math.hypot(e.clientX - from.current.x, e.clientY - from.current.y) > WANDER) rest()
    },
    onPointerUp: rest,
    onPointerCancel: rest,
  }
}
