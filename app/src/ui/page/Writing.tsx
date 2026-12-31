import { type ReactElement, type ReactNode, type RefObject, useEffect, useState } from 'react'
import type { Editor } from '../../page/editor'
import { Icon, IconButton } from '../components/Icon'
import { useFloatingAt } from '../components/useFloatingAt'
import { stepField } from './fields'

type Command = Parameters<Editor['run']>[0]

function Mark({ label, glyph, pressed, onClick }: { label: string; glyph: 'B' | 'I'; pressed: boolean; onClick(): void }) {
  return (
    <button
      type="button"
      className="icon-button"
      aria-label={label}
      aria-pressed={pressed}
      // Keep the selection: a press must not move focus out of the text.
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
    >
      <span className={glyph === 'B' ? 'glyph bold' : 'glyph italic'} aria-hidden="true">
        {glyph}
      </span>
    </button>
  )
}

function Formatting({ editor, active }: { editor: Editor; active: ReturnType<Editor['active']> }) {
  const run = (c: Command) => editor.run(c)
  return (
    <>
      <Mark label="Bold" glyph="B" pressed={active.bold} onClick={() => run('bold')} />
      <Mark label="Italic" glyph="I" pressed={active.italic} onClick={() => run('italic')} />
      <IconButton icon="quote" label="Pull quote" pressed={active.quote} onClick={() => run('quote')} keepFocus />
    </>
  )
}

/**
 * The selection menu: the same rounded bar, floating over the selected words
 * (DESIGN.md, Control).
 */
export function SelectionMenu({
  editor,
  rect,
  active,
  onKeep,
  onChapter,
}: {
  editor: Editor
  rect: DOMRect
  active: ReturnType<Editor['active']>
  onKeep(): void
  /** In a book: § starts a chapter where the selection starts. */
  onChapter?: () => void
}): ReactElement {
  const { ref, style } = useFloatingAt(rect)
  return (
    <div ref={ref} className="bar surface selection-menu" role="toolbar" aria-label="Formatting" style={style}>
      <Formatting editor={editor} active={active} />
      {onChapter ? <IconButton icon="section" label="Start chapter here" onClick={onChapter} keepFocus /> : null}
      <span className="bar-separator" />
      <IconButton icon="keep" label="Keep this moment" onClick={onKeep} keepFocus />
    </div>
  )
}

/**
 * The bar above the phone keyboard: undo, redo, whatever the place being written in adds, then hide
 * keyboard. A phone has no reliable undo of its own (DESIGN.md, Control).
 */
function KeyboardBar({
  onUndo,
  onRedo,
  onHide,
  barRef,
  children,
}: {
  onUndo(): void
  onRedo(): void
  onHide(): void
  barRef: RefObject<HTMLDivElement | null>
  children?: ReactNode
}): ReactElement {
  return (
    <div ref={barRef} className="bar surface writing-bar" role="toolbar" aria-label="Writing" onMouseDown={(e) => e.preventDefault()}>
      <IconButton icon="undo" label="Undo" onClick={onUndo} />
      <IconButton icon="redo" label="Redo" onClick={onRedo} />
      <span className="bar-separator" />
      {children}
      <button type="button" className="icon-button" aria-label="Hide keyboard" onClick={onHide}>
        <Icon name="keyboard" />
      </button>
    </div>
  )
}

/** The bar in the text, with its formatting. */
export function WritingBar({
  editor,
  active,
  barRef,
  onChapter,
}: {
  editor: Editor
  active: ReturnType<Editor['active']>
  barRef: RefObject<HTMLDivElement | null>
  /** In a book: § starts a chapter at the caret. */
  onChapter?: () => void
}): ReactElement {
  return (
    <KeyboardBar onUndo={() => editor.run('undo')} onRedo={() => editor.run('redo')} onHide={() => editor.view.dom.blur()} barRef={barRef}>
      <Formatting editor={editor} active={active} />
      {onChapter ? <IconButton icon="section" label="New chapter" onClick={onChapter} /> : null}
      <span className="bar-separator" />
    </KeyboardBar>
  )
}

/** The bar in a title field, which takes no formatting. */
export function FieldBar({
  field,
  barRef,
  onUndoPast,
}: {
  field: HTMLElement
  barRef: RefObject<HTMLDivElement | null>
  /** Undo with no step left in the field. */
  onUndoPast(): void
}): ReactElement {
  return (
    <KeyboardBar
      onUndo={() => {
        if (!stepField(field, 'undo')) onUndoPast()
      }}
      onRedo={() => stepField(field, 'redo')}
      onHide={() => field.blur()}
      barRef={barRef}
    />
  )
}

/** The tallest the visible height has been at this width. Outlives a page: a chapter can open with the keyboard up. */
let tallest = { width: 0, height: 0 }

/**
 * Whether the on-screen keyboard is up. The keyboard may shrink the window itself (a phone's browser, and
 * Android with `interactive-widget=resizes-content`) or only the part of it on view (iPhone, installed), so
 * it is told by the visible height falling below the tallest it has been at this width. With no touch screen
 * a shorter window is only that. On a laptop with one it is still taken for a keyboard: nothing tells the two
 * apart there, and a keyboard missed is worse. While it is up,
 * `--visible-height` on the root is the height left above it: the page screen takes that height, so the head
 * and the bars stand at its edges by CSS alone and the page scrolls inside it (DESIGN.md, Control). Written
 * on a resize, never on a scroll: nothing follows the scroll frame by frame.
 */
export function useKeyboard(): boolean {
  const [up, setUp] = useState(false)
  useEffect(() => {
    const vv = window.visualViewport
    if (!vv) return
    const root = document.documentElement
    let wasUp = false
    // Installed on iPhone, iOS slides the view up to show the caret behind the keyboard; the screen
    // already ends above it, so it is slid back. A scroll inside the page never moves the view. Only
    // while the keyboard is up, and once as it goes down (iOS may leave the view slid): a pinch zoom
    // moves the view too, and is left where it is.
    const slideBack = (): void => {
      if (vv.offsetTop > 0) window.scrollTo(0, 0)
    }
    const onResize = (): void => {
      const width = root.clientWidth
      // A pinch zoom shrinks the visible height too: measure at scale 1.
      const height = vv.height * vv.scale
      // Either says there is a touch screen: a phone may claim a mouse, for its main pointer or for all of them, and
      // a browser may hide its touch points. (Safari's matchMedia answers nothing to a page being reloaded.)
      const touch = navigator.maxTouchPoints > 0 || matchMedia('(any-pointer: coarse)')?.matches
      if (!touch || width !== tallest.width) tallest = { width, height }
      tallest.height = Math.max(tallest.height, height)
      // A few px of browser chrome is not a keyboard.
      const next = tallest.height - height > 80
      if (next) root.style.setProperty('--visible-height', `${vv.height}px`)
      else root.style.removeProperty('--visible-height')
      if (next || wasUp) slideBack()
      wasUp = next
      setUp(next)
    }
    const onScroll = (): void => {
      if (wasUp) slideBack()
    }
    onResize()
    vv.addEventListener('resize', onResize)
    vv.addEventListener('scroll', onScroll)
    return () => {
      vv.removeEventListener('resize', onResize)
      vv.removeEventListener('scroll', onScroll)
      root.style.removeProperty('--visible-height')
    }
  }, [])
  return up
}
