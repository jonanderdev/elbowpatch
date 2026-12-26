// Saving one open section (docs/decisions/0005, 0010): its words about a second after typing,
// at most every five; its titles when they changed; a moment when the writer pauses or leaves;
// and, when a save fails or the page hides, the words not stored yet into the unsaved journal,
// so nothing is lost. Plain TypeScript: useSaving makes one per section.

import { debounced, moments, type Scheduled } from '../../adapters/schedule'
import { pieceAsMarkdown } from '../../domain/export'
import type { Piece, Place, Screen } from '../../domain/model'
import {
  type Deps,
  openPiece,
  rename,
  renameSection,
  renameStored,
  savePages,
  savePlace,
  setSubtitle,
  takeMoment,
  withOpenSection,
  write,
} from '../../domain/pieces'
import { settledWithin } from '../app/settled'
import { names } from '../stores/names'
import { type Unsaved, unsaved } from '../stores/unsaved'

/** What the page holds now. A title is null when the page has no such field. */
export interface Held {
  markdown: string
  title: string | null
  bookTitle: string | null
  subtitle: string | null
}

/** What is stored now, so only changes are written. */
export interface Stored {
  markdown: string
  title: string
  bookTitle: string
  subtitle: string
}

export interface SavingOptions {
  deps: Deps
  piece: Piece
  sectionId: string
  stored: Stored
  read(): Held
  /** Another window writes the piece: nothing is written here. */
  readOnly(): boolean
  /** The writer's place, when they moved since the last moment. */
  place(): Place | undefined
  /** The section's page count as laid out now, and on which screen's page; null before it is laid out. */
  pages(): { screen: Screen; count: number } | null
  onStored(piece: Piece): void
  onFailed(failed: boolean): void
  /** The pages closed before this one: settled once none of them can write any more. */
  closing(): Promise<void>
}

export interface Saving {
  /** The writer changed something: save soon, and keep a moment when they pause. */
  touch(): void
  /** Leaving, hiding, closing: save now and keep a moment (0005). */
  flush(): Promise<void>
  /** "Keep this moment": a moment now, kept for good (0005). False when nothing could be kept. */
  keep(): Promise<boolean>
  /** The page is hiding or unloading: what is not stored yet goes to the journal first (synchronous). */
  journal(): void
  /** The page closes: one last save on what it holds now, then nothing more. */
  close(): Promise<void>
  /**
   * Reshapes the section (a chapter starting in it, or going back): `change` runs on the text the page holds, once
   * that is stored and no page closed before this one can still write. A late write would land on the reshaped
   * text and undo it, so a page that has not finished closing refuses it. From then on this page writes nothing,
   * for the text it holds is no longer the section's. False, with everything as it was, when the words could not
   * be stored, an earlier page has not finished, or `change` failed. `change` may also decline, with undefined:
   * nothing went wrong, so nothing is said, and the page goes on as before.
   */
  reshape(change: (whole: string) => Promise<Piece | undefined>): Promise<boolean>
  /** A split is running or has run: what this page holds and counts is no longer the section's. */
  sealed(): boolean
  /** Another window writes the piece now. */
  readOnly(): boolean
  /**
   * The piece got a name elsewhere, and the page has it. It is stored there, but a save of this page may have written
   * an older one over it before hearing of it: so it is stored once more, the name alone. The text is not written for
   * it, and no moment taken. A page another window writes stores nothing.
   */
  named(title: string): void
  /** The name typed here may be stored from elsewhere too, at any step of the typing: the next save writes it whatever this page last stored. */
  nameInDoubt(): void
}

/** How long a split waits for the words to be stored, and earlier pages to finish, before leaving the text as it is. */
const SPLIT_WAIT = 1500

export function createSaving(o: SavingOptions): Saving {
  const stored: Stored = { ...o.stored }
  let piece = o.piece
  let failed = false
  let closed = false
  /** A split is running or has run: what the page holds must never be written again. */
  let sealed = false
  let retry: ReturnType<typeof setTimeout> | undefined
  /** How often the stored name came into doubt, and how much of that a save has settled since. */
  let doubts = 0
  let settledDoubts = 0
  /** The writer's last change here not stored yet, made while this window held the piece. Without one, a page that loses the piece puts no words aside. */
  let typed: { at: number } | null = null
  /** The last name given elsewhere, on its way to storage. */
  let naming: Promise<void> = Promise.resolve()
  let givenLast: string | null = null

  const essay = o.piece.kind === 'essay'
  const titleChanged = (h: Held): boolean => h.title !== null && (h.title !== stored.title || (essay && doubts > settledDoubts))
  const bookTitleChanged = (h: Held): boolean => h.bookTitle !== null && (h.bookTitle !== stored.bookTitle || (!essay && doubts > settledDoubts))

  const changed = (h: Held): boolean =>
    h.markdown !== stored.markdown || titleChanged(h) || bookTitleChanged(h) || (h.subtitle !== null && h.subtitle !== stored.subtitle)

  /** What the journal keeps for this section: the words, and a title only when it changed. */
  const entry = (h: Held): Omit<Unsaved, 'at'> => ({
    piece,
    pieceId: o.piece.id,
    sectionId: o.sectionId,
    name: pieceAsMarkdown(piece, []).name,
    markdown: h.markdown,
    title: titleChanged(h) ? h.title : null,
    bookTitle: bookTitleChanged(h) ? h.bookTitle : null,
    subtitle: h.subtitle !== null && h.subtitle !== stored.subtitle ? h.subtitle : null,
  })

  async function saveWords(): Promise<void> {
    if (sealed) return
    const { deps, sectionId } = o
    // Read everything before the first await: the page may close while this runs.
    const since = Date.now()
    const held = o.read()
    const pages = o.pages()
    const doubtsThen = doubts
    const typedThen = typed
    // What changed is settled here too: a name given while this runs is no change of the title read above.
    const newTitle = titleChanged(held)
    const newBookTitle = bookTitleChanged(held)
    const waiting = entry(held)
    if (o.readOnly()) {
      // Another window writes this piece now, and nothing is saved here, whatever asked for it. Only words typed
      // before it took over wait, with Save a copy: dated as typed, they never go over what it wrote since.
      if (typed && changed(held)) unsaved.keep(waiting, typed.at, typed.at)
      typed = null
      return
    }
    // What a failure leaves unsaved is dated from when this save began, or from its own write inside the transaction:
    // never from when this window got round to it, for another may have taken the piece and written since.
    let at = since
    let wrote = since
    const clock = {
      now: () => {
        wrote = deps.clock.now()
        return wrote
      },
    }
    try {
      await write({ ...deps, clock }, piece, sectionId, held.markdown)
      at = wrote + 1
      stored.markdown = held.markdown
      // A journal day's title is its date, never written here (its title is null).
      if (held.title !== null && newTitle) {
        if (piece.kind === 'essay') await rename(deps, piece, held.title)
        else await renameSection(deps, piece, sectionId, held.title)
        stored.title = held.title
      }
      if (held.bookTitle !== null && newBookTitle) {
        await rename(deps, piece, held.bookTitle)
        stored.bookTitle = held.bookTitle
      }
      settledDoubts = doubtsThen
      if (held.subtitle !== null && held.subtitle !== stored.subtitle) {
        await setSubtitle(deps, piece, held.subtitle)
        stored.subtitle = held.subtitle
      }
      // A new piece or chapter is stored by its first words or title: its pages are kept from then on.
      if (pages) await savePages(deps, piece.id, pages.screen, sectionId, pages.count)
      if (typed === typedThen) typed = null
      // Clears only these words: newer ones kept meanwhile (the page hid) stay.
      unsaved.saved(sectionId, held.markdown, held.title)
      const found = await openPiece(deps, o.piece.id)
      if (found) {
        // A journal renamed on a day still empty: the day stays in the draft, or its first words would not join.
        piece = found.piece.kind === 'journal' ? withOpenSection(found.piece, piece, sectionId) : found.piece
        o.onStored(found.piece)
      }
      if (failed) {
        failed = false
        o.onFailed(false)
      }
    } catch (error) {
      // The words stay; say so, and keep trying while this page is open (0010).
      // A closed page hands them on and never writes again.
      // The titles have a date of their own: the piece may have been renamed meanwhile, which is no reason to drop them.
      unsaved.keep({ ...waiting, titlesAt: Date.now() }, since, at)
      if (!closed) {
        failed = true
        o.onFailed(true)
        clearTimeout(retry)
        retry = setTimeout(() => save.touch(), 5000)
      }
      throw error
    }
  }

  async function keepMoment(): Promise<void> {
    await save.flush().catch(() => {})
    if (failed || sealed || o.readOnly()) return
    await takeMoment(o.deps, o.piece.id).catch(() => {})
    // A split may have started during the moment: the place has gone to the new chapter.
    if (sealed) return
    const place = o.place()
    if (place) await savePlace(o.deps, o.piece.id, place).catch(() => {})
    const found = await openPiece(o.deps, o.piece.id).catch(() => undefined)
    if (found) o.onStored(found.piece)
  }

  /** What the page takes to be the stored name. */
  function believe(title: string): void {
    if (essay) stored.title = title
    else stored.bookTitle = title
  }

  /** Stores a name given elsewhere once more, after every save here that may carry an older one. */
  async function storeName(title: string, closing: Promise<void>): Promise<void> {
    await Promise.all([save.flush().catch(() => {}), settledWithin(closing, SPLIT_WAIT)])
    // Another window took the piece meanwhile: a name typed there may be the newer one.
    if (o.readOnly()) return
    // Another came since, given or typed here: that one is stored in its turn.
    const held = o.read()
    const shown = essay ? held.title : held.bookTitle
    if (givenLast !== title || (shown !== null && shown !== title)) return
    believe(title)
    // Refused, it waits with the other names, unless a newer one does.
    await renameStored(o.deps, o.piece.id, () => title).catch(() => {
      if (!names.get(o.piece.id)) names.keep(piece, title)
    })
  }

  const save: Scheduled = debounced(saveWords, 1000, 5000)
  const moment: Scheduled = moments(keepMoment)

  const flush = async (): Promise<void> => {
    moment.touch()
    await moment.flush()
  }

  return {
    touch(): void {
      if (!o.readOnly()) typed = { at: Date.now() }
      save.touch()
      moment.touch()
    },
    flush,
    async keep(): Promise<boolean> {
      await save.flush().catch(() => {})
      if (failed || sealed || o.readOnly()) return false
      return takeMoment(o.deps, o.piece.id, { kept: true }).then(
        () => true,
        () => false,
      )
    },
    journal(): void {
      if (closed || sealed || o.readOnly()) return
      const held = o.read()
      if (changed(held)) unsaved.keep(entry(held))
    },
    close(): Promise<void> {
      clearTimeout(retry)
      const last = Promise.all([flush(), naming])
        .then(() => {})
        .finally(() => {
          save.cancel()
          moment.cancel()
        })
      closed = true
      return last
    },
    sealed: () => sealed,
    readOnly: () => o.readOnly(),
    named(title): void {
      piece = { ...piece, title }
      givenLast = title
      believe(title)
      if (!closed && !sealed && !o.readOnly()) naming = storeName(title, o.closing())
    },
    nameInDoubt(): void {
      doubts++
    },
    async reshape(change): Promise<boolean> {
      if (closed || sealed || o.readOnly()) return false
      // Text read differently from how it is stored counts as a change too: it is stored first.
      if (changed(o.read())) save.touch()
      const [closedBehind, stored] = await Promise.all([
        settledWithin(o.closing(), SPLIT_WAIT),
        Promise.race([
          save.flush().then(
            () => true,
            () => false,
          ),
          new Promise<boolean>((r) => setTimeout(() => r(false), SPLIT_WAIT)),
        ]),
      ])
      const held = o.read()
      // `sealed`: another reshaping got here first, while this one waited.
      if (!closedBehind || !stored || closed || sealed || o.readOnly() || changed(held)) return false
      // No await between the check above and this: nothing can be typed or saved in between.
      sealed = true
      clearTimeout(retry)
      save.cancel()
      moment.cancel()
      try {
        const piece = await change(held.markdown)
        if (!piece) {
          sealed = false
          save.touch()
          moment.touch()
          return false
        }
        // These words are stored. Different ones kept earlier stay for Save a copy: older than the split, they never replay.
        unsaved.saved(o.sectionId, held.markdown, held.title)
        o.onStored(piece)
        // The closing moment. A crash before it is recovered from the working copies.
        void takeMoment(o.deps, o.piece.id).catch(() => {})
        return true
      } catch {
        sealed = false
        failed = true
        o.onFailed(true)
        retry = setTimeout(() => save.touch(), 5000)
        return false
      }
    },
  }
}
