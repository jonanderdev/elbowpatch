// Saving one open section (docs/decisions/0005, 0010, 0020): its words about a second after typing,
// at most every five; its titles with them; a moment when the writer pauses or leaves. What was typed
// is put aside first, in this page's own place, before the database is asked and at once when the page
// hides or closes, so nothing is lost if the save never ends. Plain TypeScript: useSaving makes one per section.

import { debounced, moments, type Scheduled } from '../../adapters/schedule'
import { pieceAsMarkdown } from '../../domain/export'
import type { Piece, Place, Screen } from '../../domain/model'
import { type Deps, openPiece, renameStored, savePlace, takeMoment, withOpenSection } from '../../domain/pieces'
import { type PageWords, printOf, savePage, type WrittenFrom } from '../../domain/savePage'
import { settledWithin } from '../app/settled'
import { names } from '../stores/names'
import { toSay } from '../stores/toSay'
import { unsaved } from '../stores/unsaved'
import { type GivenName, pageName } from './pageName'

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
  /** The page is hiding or unloading, or the writer goes elsewhere: what was typed and is not stored yet is put aside first (synchronous). */
  journal(): void
  /** The page closes: words typed and not stored yet are put aside, then one last save on what it held as it closed, and nothing more. */
  close(): Promise<void>
  /**
   * Reshapes the section (a chapter starting in it, or going back): `change` runs on the text the page holds, once
   * that is stored and no page closed before this one can still write. A late write would land on the reshaped
   * text and undo it, so a page that has not finished closing refuses it. From then on this page writes nothing,
   * for the text it holds is no longer the section's. False, with everything as it was, when the words could not
   * be stored, an earlier page has not finished, or `change` failed. `change` may also decline, with undefined:
   * nothing went wrong, so nothing is said, and the page goes on as before.
   *
   * `settle`: settles what other pages put aside for the section, first. That can change the text under this page,
   * so what the page holds is then stored once more, by the rule: it stays the text, and the other words are kept.
   */
  reshape(change: (whole: string) => Promise<Piece | undefined>, settle?: () => Promise<void>): Promise<boolean>
  /** A split is running or has run: what this page holds and counts is no longer the section's. */
  sealed(): boolean
  /** Another window writes the piece now. */
  readOnly(): boolean
  /**
   * The piece got a name elsewhere, and the page has it. It is stored there, and no save of this page goes over it
   * from now on. Only a name typed here may have been stored over it, before the page heard: then it is stored once
   * more, by the same rule, the name alone. The text is not written for it, and no moment taken.
   */
  named(title: string): void
  /** The name typed here waits with the library's names too, and may be stored from there: it is no other name to this page. */
  nameWaits(title: string): void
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
  /** The writer's last change here not stored yet, made while this window held the piece. Without one, a page that loses the piece puts no words aside. */
  let typed: { at: number } | null = null
  /** A name given elsewhere, stored once more over one typed here. */
  let naming: Promise<void> = Promise.resolve()
  /** Words this page tried to store and was told were refused: they may have landed all the same (0020). */
  let tried: PageWords[] = []
  /** Each save here in its turn, and the last one known to have landed: an earlier one landing after it writes nothing. */
  let tries = 0
  let landed = 0
  /** This page, among all that put words aside: its entry is its own, and no other page's is ever touched from here. */
  const page = unsaved.opened()
  /** What this page's entry holds, while it has one. */
  let aside: { held: Held; at: number } | null = null
  /** The words of a save under way: it may land, whatever becomes of this page. */
  let trying: PageWords | null = null
  /** What the page held as it closed: its fields are gone by the time its last save reads them. */
  let heldAtClose: Held | null = null

  /** A subtitle typed here that the book did not take, having a newer one than it was written from (0020). */
  let notTaken: string | null = null
  /** What the page holds. A subtitle the book did not take is not this page's to store, as if it had no field, until another is typed. */
  const reads = (): Held => {
    const held = heldAtClose ?? o.read()
    if (held.subtitle !== notTaken) notTaken = null
    return notTaken === null ? held : { ...held, subtitle: null }
  }

  const essay = o.piece.kind === 'essay'
  /** The piece's name, an essay's title or a book's or a journal's: it goes by the rule by itself, apart from the words and titles. */
  const name = pageName(essay ? o.stored.title : o.stored.bookTitle)
  const nameIn = (h: Held): string | null => (essay ? h.title : h.bookTitle)
  const nameChanged = (h: Held): boolean => name.changed(nameIn(h) ?? name.from()[0]!)
  const titleChanged = (h: Held): boolean => (essay ? nameChanged(h) : h.title !== null && h.title !== stored.title)

  const changed = (h: Held): boolean =>
    h.markdown !== stored.markdown || titleChanged(h) || nameChanged(h) || (h.subtitle !== null && h.subtitle !== stored.subtitle)

  /** The words and titles a save goes by (0020). The piece's name is not one of them. */
  const wordsOf = (h: { markdown: string; title: string | null; subtitle: string | null }): PageWords => ({
    words: h.markdown,
    ...(o.piece.kind === 'book' && h.title !== null ? { title: h.title } : {}),
    ...(h.subtitle !== null ? { subtitle: h.subtitle } : {}),
  })

  /** What a save of `h` is written from, as far as this page knows: what it read or last stored, with the titles it has a field for. */
  const storedFor = (h: Held): PageWords =>
    wordsOf({ ...stored, title: h.title === null ? null : stored.title, subtitle: h.subtitle === null ? null : stored.subtitle })
  const printed = ({ words, ...titles }: PageWords): WrittenFrom => ({ print: printOf(words), ...titles })

  /**
   * Puts what the page holds aside, in this page's own place, with what it was written from: what the page read or
   * last stored, each try it was told was refused, and a save under way, since any of those may be what is stored.
   */
  function putAside(h: Held, at: number, refused = failed): void {
    const { words: _, ...titles } = wordsOf(h)
    unsaved.put(
      page,
      {
        piece,
        pieceId: o.piece.id,
        sectionId: o.sectionId,
        name: pieceAsMarkdown(piece, []).name,
        markdown: h.markdown,
        title: titleChanged(h) ? h.title : null,
        bookTitle: !essay && nameChanged(h) ? h.bookTitle : null,
        nameFrom: name.from(),
        subtitle: h.subtitle !== null && h.subtitle !== stored.subtitle ? h.subtitle : null,
        titles,
        from: [storedFor(h), ...tried, ...(trying ? [trying] : [])].map(printed),
        ...(refused ? { refused: true } : {}),
      },
      at,
    )
    aside = { held: h, at }
  }

  /** These words are stored, or kept as a moment: this page's entry goes, unless it holds others since. True if it went by this. */
  function settled(h: Held): boolean {
    if (!aside || !sameHeld(aside.held, h)) return false
    let went = false
    for (const u of unsaved.of(o.sectionId)) if (u.page === page && unsaved.settled(u)) went = true
    aside = null
    return went
  }

  /** A name was given elsewhere: it stands in place of this page's own in all the page still holds. */
  function hears(title: string): GivenName {
    const under = (h: Held): Held => (nameIn(h) === null ? h : { ...h, ...(essay ? { title } : { bookTitle: title }) })
    piece = { ...piece, title }
    if (heldAtClose) heldAtClose = under(heldAtClose)
    if (aside) aside = { ...aside, held: under(aside.held) }
    return name.given(title)
  }

  async function saveWords(): Promise<void> {
    if (sealed) return
    const { deps, sectionId } = o
    // Read everything before the first await: the page may close while this runs.
    const held = reads()
    const pages = o.pages()
    const typedThen = typed
    if (o.readOnly()) {
      // Another window writes this piece now, and nothing is saved here, whatever asked for it. Words typed before
      // it took over are put aside: whoever holds the piece settles them, as the text or a kept moment (0020).
      if (typed && changed(held)) putAside(held, typed.at)
      typed = null
      return
    }
    // Before the database is asked: the save may never end. Not once closed: what it held then is put aside already.
    if (typed && !closed) putAside(held, typed.at)
    const holds = wordsOf(held)
    const itsName = nameIn(held)
    const nameTry = itsName === null ? undefined : name.trying(itsName)
    const mine = ++tries
    trying = holds
    try {
      // One transaction, which holds the rule: these words replace only what they were written from (0020).
      const saved = await savePage(deps, {
        draft: piece,
        sectionId,
        holds,
        // Only the titles this page has a field for: the others are not its to compare.
        from: [storedFor(held), ...tried],
        ...(nameTry ? { name: nameTry.asked } : {}),
        ...(pages ? { pages } : {}),
        // A page closed since, or one whose window lost the piece, never goes over what is stored.
        open: () => !closed && !sealed && !o.readOnly(),
        replaced: () => landed > mine,
      })
      landed = Math.max(landed, mine)
      if (saved.stored) {
        stored.markdown = held.markdown
        // A journal day's title is its date, never written here.
        if (holds.title !== undefined) stored.title = holds.title
        if (held.subtitle !== null) {
          // The book's own, where a chapter that had left kept it over this page's.
          stored.subtitle = saved.piece?.subtitle ?? ''
          if (stored.subtitle !== held.subtitle) notTaken = held.subtitle
        }
        tried = []
      }
      // Stored, or kept as a moment: either way these words wait for nothing more. Not a try replaced since, which wrote nothing.
      if (saved.stored || saved.kept) {
        // Another name was there, which this page had not heard of. The one typed here goes over it with the next save,
        // written from it then, unless it is heard of meanwhile. A page that writes no more leaves the piece as it is.
        let went = false
        const writes = !closed && !sealed && !o.readOnly()
        if (saved.piece && nameTry?.found(saved.piece.title, writes)) {
          journal()
          save.touch()
        } else {
          if (typed === typedThen) typed = null
          // Only these words: newer ones put aside meanwhile stay.
          went = settled(held)
        }
        // Said by whichever page shows the section, or the book, next.
        toSay.add(piece.id, sectionId, saved, went)
      }
      if (saved.piece) {
        // A chapter or a day saved while still empty is not stored: it stays in the draft, or its first words would not join.
        // A chapter that has left the book is not one of those: the draft never brings it back, only something new does (0020).
        if (saved.stored) piece = withOpenSection(saved.piece, piece, sectionId)
        o.onStored(saved.piece)
      }
      if (failed) {
        failed = false
        o.onFailed(false)
      }
    } catch (error) {
      // Refused, as far as this page is told: they may be stored all the same, and are then no other words to it.
      if (!tried.some((t) => t.words === holds.words && t.title === holds.title && t.subtitle === holds.subtitle)) tried.push(holds)
      // The words stay; say so, and keep trying while this page is open (0010). What is put aside now says it was
      // refused, and what else it may have been written from. A closed page hands it on and never writes again.
      if (aside) putAside(aside.held, aside.at, true)
      if (!closed) {
        failed = true
        o.onFailed(true)
        clearTimeout(retry)
        retry = setTimeout(() => save.touch(), 5000)
      }
      throw error
    } finally {
      if (trying === holds) trying = null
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

  /** Stores a name given elsewhere once more, where one typed here went over it, and tries again while the page is open. */
  async function giveAgain(title: string, given: GivenName): Promise<void> {
    for (;;) {
      const last = closed
      try {
        return await renameStored(o.deps, o.piece.id, (there) => (given.still() && given.over.includes(there) ? title : undefined))
      } catch {
        if (last) return
        await new Promise((r) => setTimeout(r, 5000))
      }
    }
  }

  const save: Scheduled = debounced(saveWords, 1000, 5000)
  const moment: Scheduled = moments(keepMoment)

  const flush = async (): Promise<void> => {
    moment.touch()
    await moment.flush()
  }

  /** Only what was typed and is not stored yet: a text that reads differently from how it is stored has no save to clear it again. */
  const journal = (): void => {
    if (closed || sealed || o.readOnly() || !typed) return
    putAside(reads(), typed.at)
  }
  /** While a save hangs, what is typed is still put aside, a second after typing as a save would. */
  const soon: Scheduled = debounced(async () => journal(), 1000, 5000)

  return {
    touch(): void {
      if (!o.readOnly()) typed = { at: Date.now() }
      soon.touch()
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
    journal,
    close(): Promise<void> {
      clearTimeout(retry)
      soon.cancel()
      // From here on nothing else puts its words aside as the tab closes, and the last save may never end.
      journal()
      // Its fields go with the page: the last save stores what they held now.
      heldAtClose = reads()
      // Its entry, if it leaves one, is for whoever settles words put aside.
      unsaved.closed(page)
      // Nor does it hear of a name given since, but for this: its last saves, and what they put aside, then leave the name alone.
      const unheard = names.onGiven((k) => k.piece.id === o.piece.id && hears(k.title))
      const last = Promise.all([flush(), naming])
        .then(() => {})
        .finally(() => {
          unheard()
          save.cancel()
          moment.cancel()
        })
      closed = true
      return last
    },
    sealed: () => sealed,
    readOnly: () => o.readOnly(),
    named(title): void {
      const given = hears(title)
      if (given.over.length > 0) naming = giveAgain(title, given)
      // What is put aside has the older one.
      if (aside) putAside(aside.held, aside.at)
      if (typed) save.touch()
    },
    nameWaits: name.waits,
    async reshape(change, settle): Promise<boolean> {
      if (closed || sealed || o.readOnly()) return false
      const others = unsaved.toSettle(o.sectionId).some((u) => u.page !== page)
      if (others) await settle?.()
      if (closed || sealed || o.readOnly()) return false
      // Text read differently from how it is stored counts as a change too: it is stored first. So is the page's
      // text when words settled just now may have taken its place.
      if (changed(reads()) || (others && settle)) save.touch()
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
      const held = reads()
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
        // These words are stored.
        settled(held)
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

const sameHeld = (a: Held, b: Held): boolean => a.markdown === b.markdown && a.title === b.title && a.bookTitle === b.bookTitle && a.subtitle === b.subtitle
