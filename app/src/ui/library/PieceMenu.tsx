import { type ReactElement, type RefObject, useLayoutEffect, useRef } from 'react'
import { IconButton } from '../components/Icon'

/** How much a held piece grows on a phone, as drawn; the same number as in the styles, [data-menu]. */
const GROWS = 1.05
/** From the menu to the piece: over a held one, over one on desktop, and under the open one. */
const ABOVE_HELD = 8
const ABOVE = 12
const UNDER = 8
/** The menu keeps this far from the window's edges; on a phone its left one is the text's own margin. */
const EDGE = 16
const PHONE_LEFT = 24
/** The tooltip over the menu, and the room between the two: on desktop the menu leaves that much at the window's top. */
const TOOLTIP = 33 + 8
/** Drawn mostly left of its word: its end stands this far past the word's. */
const TOOLTIP_PAST = 4.7
/** On a phone the head's line ends at 54px: a held piece and its menu stand clear of it. */
const HEAD = 62
/** A line of words is cut once the menu reaches this far into it: before that it only meets the room round its letters. */
const CUT = 3
/** The words a phone's menu may cut across. */
const WORDS = '.library-words, .open-name, .open-place, .piece-caption > span, .library-line'

/**
 * The piece menu (DESIGN.md, The library): Rename, Export, Put away, then close, over a closed piece and under the open
 * one. On a phone everything but the piece goes quiet while it is open: the library makes the rest inert, and here lies
 * the page colour over it, which takes every press and only closes the menu.
 */
export function PieceMenu(props: {
  id: string
  /** The piece's name, which is the menu's. */
  name: string
  phone: boolean
  scroller: RefObject<HTMLElement | null>
  onClose(): void
  onRename(): void
  onExport(): void
  onPutAway(): void
}): ReactElement {
  const { id, phone, scroller } = props
  const menu = useRef<HTMLDivElement>(null)
  // As it is now, for the listeners below, which stay while the menu is open.
  const onClose = useRef(props.onClose)
  onClose.current = props.onClose
  // Whether the press on the quiet rest began there: the one that held the piece ends there too.
  const pressed = useRef(false)

  // Before paint, so it never shows in the wrong place.
  useLayoutEffect(() => {
    const [bar, library] = [menu.current, scroller.current]
    const piece = library?.querySelector<HTMLElement>(`[data-piece="${id}"]`)
    if (!bar || !library || !piece) return
    let cut: Element[] = []
    const put = (): void => {
      for (const words of cut) words.removeAttribute('data-cut')
      if (phone) intoView(library, piece, bar)
      const { x, y } = placeOf(library, piece, bar, phone)
      const window = library.getBoundingClientRect()
      bar.style.left = `${x - window.left}px`
      bar.style.top = `${y - window.top + library.scrollTop}px`
      const [tip, word] = [bar.querySelector<HTMLElement>('.tooltip')!, bar.querySelector('.tooltip-anchor')!.getBoundingClientRect()]
      const over = Math.min(word.right + TOOLTIP_PAST, library.clientWidth - EDGE) - tip.offsetWidth
      tip.style.left = `${Math.max(EDGE, over) - word.left}px`
      cut = phone ? [...library.querySelectorAll(WORDS)].filter((words) => cuts(bar, words)) : []
      for (const words of cut) words.setAttribute('data-cut', '')
    }
    put()
    window.addEventListener('resize', put)
    return () => {
      window.removeEventListener('resize', put)
      for (const words of cut) words.removeAttribute('data-cut')
    }
  }, [id, phone, scroller])

  // Once it has its place, and before anything else can be pressed.
  // biome-ignore lint/correctness/useExhaustiveDependencies: another piece's menu starts at its first word.
  useLayoutEffect(() => menu.current?.querySelector('button')?.focus({ preventScroll: true }), [id])

  // In place as the menu shows, not a moment after: a quick Escape counts.
  useLayoutEffect(() => {
    const away = (e: Event): void => {
      if (!menu.current?.contains(e.target as Node)) onClose.current()
    }
    const esc = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose.current()
    }
    // On a phone the quiet rest takes the press instead, whole, so that it does nothing else.
    if (!phone) document.addEventListener('pointerdown', away)
    window.addEventListener('keydown', esc)
    return () => {
      document.removeEventListener('pointerdown', away)
      window.removeEventListener('keydown', esc)
    }
  }, [phone])

  return (
    <>
      {phone && (
        <div
          className="library-quiet"
          aria-hidden="true"
          onPointerDown={() => {
            pressed.current = true
          }}
          onClick={() => pressed.current && props.onClose()}
          onContextMenu={(e) => e.preventDefault()}
        />
      )}
      <div
        ref={menu}
        className="bar surface piece-menu"
        role="menu"
        aria-label={props.name}
        onKeyDown={(e) => {
          const items = [...menu.current!.querySelectorAll('button')]
          const at = items.indexOf(document.activeElement as HTMLButtonElement)
          const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key]
          const to = step ? (at + step + items.length) % items.length : e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 : undefined
          if (to !== undefined) {
            e.preventDefault()
            items[to]?.focus()
          } else if (e.key === 'Tab' && at === (e.shiftKey ? 0 : items.length - 1)) {
            // Tabbing out closes it, back to its piece: on a phone there is nowhere else to go.
            e.preventDefault()
            props.onClose()
          }
        }}
      >
        <button type="button" role="menuitem" className="menu-item" onClick={props.onRename}>
          Rename
        </button>
        <button type="button" role="menuitem" className="menu-item" onClick={props.onExport}>
          Export
        </button>
        <span className="tooltip-anchor">
          <button type="button" role="menuitem" className="menu-item" aria-describedby={`away-${id}`} onClick={props.onPutAway}>
            Put away
          </button>
          <span role="tooltip" id={`away-${id}`} className="tooltip surface">
            Hidden for 30 days. Bring it back from Settings.
          </span>
        </span>
        <span className="bar-separator" />
        <IconButton icon="close" label="Close" onClick={props.onClose} />
      </div>
    </>
  )
}

/** The piece's object as it stands, before it grows: it grows from its middle, which stays. */
function atRest(piece: HTMLElement): { left: number; right: number; top: number; bottom: number } {
  const object = piece.querySelector('.object, .open-book, .open-essay')!
  const now = object.getBoundingClientRect()
  const { width, height } = getComputedStyle(object)
  const [x, y] = [now.left + now.width / 2, now.top + now.height / 2]
  const [w, h] = [Number.parseFloat(width) / 2, Number.parseFloat(height) / 2]
  return { left: x - w, right: x + w, top: y - h, bottom: y + h }
}

/** Where the menu stands in the window: centred on its piece as far as the edges let it. */
function placeOf(library: HTMLElement, piece: HTMLElement, bar: HTMLElement, phone: boolean): { x: number; y: number } {
  const object = atRest(piece)
  const grows = phone ? ((object.bottom - object.top) * (GROWS - 1)) / 2 : 0
  const { width, height } = bar.getBoundingClientRect()
  const centred = (object.left + object.right - width) / 2
  const x = Math.max(phone ? PHONE_LEFT : EDGE, Math.min(library.clientWidth - EDGE - width, centred))
  const y = piece.matches('.open-piece') ? object.bottom + grows + UNDER : object.top - grows - (phone ? ABOVE_HELD : ABOVE) - height
  if (phone) return { x, y }
  return { x, y: Math.max(EDGE + TOOLTIP, Math.min(library.clientHeight - EDGE - height, y)) }
}

/** Scrolls until the piece shows whole, with its menu: along its row, and up or down clear of the head and the foot. */
function intoView(library: HTMLElement, piece: HTMLElement, bar: HTMLElement): void {
  const row = piece.closest('.in-row')
  if (row) {
    const { left, right } = piece.getBoundingClientRect()
    row.scrollLeft += left < PHONE_LEFT ? left - PHONE_LEFT : Math.max(0, right - (library.clientWidth - PHONE_LEFT))
  }
  const { y } = placeOf(library, piece, bar, true)
  const object = atRest(piece)
  const open = piece.matches('.open-piece')
  const top = open ? object.top - ((object.bottom - object.top) * (GROWS - 1)) / 2 : y
  const bottom = open ? y + bar.offsetHeight : piece.getBoundingClientRect().bottom
  // Where both do not fit, the top does.
  const over = Math.min(bottom - (library.clientHeight - EDGE), top - HEAD)
  if (top < HEAD) library.scrollTop += top - HEAD
  else if (over > 0) library.scrollTop += over
}

function cuts(bar: HTMLElement, words: Element): boolean {
  const [a, b] = [bar.getBoundingClientRect(), words.getBoundingClientRect()]
  return a.left < b.right && a.right > b.left && a.top < b.bottom - CUT && a.bottom > b.top + CUT
}
