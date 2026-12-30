import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { Piece, Place, Screen } from '../../domain/model'
import type { Deps } from '../../domain/pieces'
import type { Editor } from '../../page/editor'
import { closingAfter } from '../app/settled'
import { keptFor, type Opened, type TitleRefs, titleOf } from './fields'
import { createSaving, type Held, type Saving } from './saving'

interface Options {
  deps: Deps
  opened: Opened
  /** The editor as it is when a save runs. */
  editor(): Editor | null
  titles: TitleRefs
  /** A newer name than its field shows, held back by a composition there: it is the one to save. */
  givenName(): string | null
  readOnly: boolean
  /** Another window writes the piece. Not so while this one waits to learn who does, though it reads only. */
  elsewhere: boolean
  /** The writer's place, when they moved since the last moment. */
  place(): Place | undefined
  /** The section's page count as laid out now, and on which screen's page. */
  pages(): { screen: Screen; count: number } | null
  onStored(piece: Piece, day?: string): void
  /** Lets the app ask the page to save now, before another window takes the piece. */
  flushRef: { current: (() => Promise<void>) | null }
  /** Lets the app reshape what the page holds (a bring back), once it is stored and held still (see `Saving.reshape`). */
  reshapeRef: { current: Saving['reshape'] | null }
  /** The closing pages' last saves, so the app lets go of the piece, and the text is reshaped, only after them. */
  closingRef: { current: Promise<void> }
}

/**
 * Saving for the open section (see saving.ts). Made when the page opens and closed with it; on
 * hiding or closing the window, the words not stored yet are put aside first. Declare it
 * before useEditor: its last save, as the page closes, reads the editor's text.
 */
export function useSaving({
  deps,
  opened,
  editor,
  titles,
  givenName,
  readOnly,
  elsewhere,
  place,
  pages,
  onStored,
  flushRef,
  reshapeRef,
  closingRef,
}: Options): {
  saving: Saving | null
  failed: boolean
} {
  const [saving, setSaving] = useState<Saving | null>(null)
  const [failed, setFailed] = useState(false)
  // Read when a save runs, long after this render.
  const now = useRef({ editor, titles, givenName, readOnly, place, pages, onStored })
  now.current = { editor, titles, givenName, readOnly, place, pages, onStored }
  const first = useRef({ deps, opened, flushRef, reshapeRef, closingRef })

  useLayoutEffect(() => {
    const { deps, opened, flushRef, reshapeRef, closingRef } = first.current
    const { piece, sectionId } = opened
    const read = (): Held => {
      const f = now.current.titles
      const given = now.current.givenName()
      return {
        markdown: now.current.editor()?.markdown() ?? opened.content,
        // A journal day's title is its date: never read back from the page.
        title: piece.kind === 'journal' ? null : ((piece.kind === 'essay' ? given : null) ?? f.title.current?.textContent ?? null),
        bookTitle: f.bookTitle.current ? (given ?? f.bookTitle.current.textContent ?? '') : null,
        subtitle: f.subtitle.current ? (f.subtitle.current.textContent ?? '') : null,
      }
    }
    const s = createSaving({
      deps,
      piece,
      sectionId,
      stored: { markdown: opened.content, title: titleOf(opened), bookTitle: piece.title, subtitle: piece.subtitle ?? '' },
      read,
      readOnly: () => now.current.readOnly,
      place: () => now.current.place(),
      pages: () => now.current.pages(),
      onStored: (p, day) => now.current.onStored(p, day),
      onFailed: setFailed,
      closing: () => closingRef.current,
    })
    // Words kept for this section and newer than what is stored start the page: save them.
    if (keptFor(opened)) s.touch()
    setSaving(s)
    flushRef.current = () => s.flush()
    reshapeRef.current = (change) => s.reshape(change)
    return () => {
      flushRef.current = null
      reshapeRef.current = null
      closingRef.current = closingAfter(closingRef.current, s.close())
    }
    // One saving per page, made when it opens: the page is remounted for each section.
  }, [])

  // The piece was lost to another window: this page's last words are that one's to settle (0020). Before anything else
  // can be typed, for the editor is not editable from this render on.
  useLayoutEffect(() => {
    if (elsewhere) saving?.lost()
  }, [saving, elsewhere])

  // Hiding or closing the window: the database may not finish, so they are put aside first (0020).
  useEffect(() => {
    if (!saving) return
    const leave = (): void => {
      saving.journal()
      void saving.flush()
    }
    const onVisibility = (): void => {
      if (document.visibilityState === 'hidden') leave()
    }
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('pagehide', leave)
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('pagehide', leave)
    }
  }, [saving])

  return { saving, failed }
}
