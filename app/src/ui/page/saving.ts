// Saving one open section (docs/decisions/0005, 0010, 0020): its words about a second after typing,
// at most every five; its titles with them; a moment when the writer pauses or leaves. What was typed
// is put aside first, in this page's own place, before the database is asked and at once when the page
// hides or closes, so nothing is lost if the save never ends. One that takes 5 seconds counts as refused, and is
// tried again beside it, further and further apart. A save takes what the page holds only once the store gets to it: so
// those that wait hold no text, whichever is first stores the newest words, and the others then find none. The piece's
// name goes by itself, in pageName.ts, and is taken in the same instant. Plain TypeScript: useSaving makes one per section.

import { debounced, moments, type Scheduled } from '../../adapters/schedule'
import { fileName } from '../../domain/export'
import type { Piece, Place, Screen } from '../../domain/model'
import { type Deps, openPiece, savePlace, takeMoment, withOpenSection } from '../../domain/pieces'
import { type PageSave, type PageSaved, type PageWords, printOf, savePage, type WrittenFrom } from '../../domain/savePage'
import { inTime, STUCK, settledWithin } from '../app/settled'
import { names } from '../stores/names'
import { toSay } from '../stores/toSay'
import { nameIn as nameAside, saveOf, type Unsaved, unsaved } from '../stores/unsaved'
import { type NameTry, pageName } from './pageName'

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
  /** `day`: the page's words were stored as this day's, which the journal lists under another id than the page's (0020). */
  onStored(piece: Piece, day?: string): void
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
   * `settle`: given for a split alone. It settles what other pages put aside for the section, first. That, or a round
   * before it, can have changed the text under this page, so what the page holds is then stored once more, typed or not,
   * by the rule: it stays the text, and the other words are kept. Without it, only what waits here is stored, and
   * `change` refuses where the text stored is not the page's.
   *
   * `leaves`: the section leaves the book by this. When what waits here was stored over other words, kept as a moment,
   * that declines: the page says so, and the section stays, for the writer to find them.
   */
  reshape(change: (whole: string) => Promise<Piece | undefined>, settle?: () => Promise<void>, leaves?: boolean): Promise<boolean>
  /**
   * Another window writes the piece now, and this page knows it. Its last words are put aside, and it lets go of them
   * for good: the window that writes settles them, as it does a closed page's (0020). Writing again in place, it goes
   * on as a new page would, and never takes them back. Nothing happens on a page with nothing put aside.
   */
  lost(): void
  /** A split is running or has run: what this page holds and counts is no longer the section's. */
  sealed(): boolean
  /** Another window writes the piece now. */
  readOnly(): boolean
  /**
   * The piece got a name elsewhere, and the page has it. It is stored there, never from here, and no save of this page
   * goes over it from now on, but with a name typed here since.
   */
  named(title: string): void
  /** A name is typed here, at each step of the typing: whichever of them is stored, it is no other name to this page. */
  nameTyped(title: string): void
}

/** How long a split waits for the words to be stored, and earlier pages to finish, before leaving the text as it is. */
const SPLIT_WAIT = 1500

/** The longest a page waits between two tries while a save of it is stuck. */
const RARELY = 60_000

/** One save of the page, from when it is asked to when it ends. */
interface Try {
  /** Its place in the order they were asked. */
  asked: number
  /** Its place in the order the store got to them, which is the order they land in; 0 until then. */
  turn: number
  /** What it stores: what the page held then. Nothing, when nothing waited. */
  took: { held: Held; holds: PageWords; name: NameTry | undefined; typed: { at: number } | null } | null
  /** It settled what the page had let go of, as anyone may: the name that was put aside under. */
  settles: string | null
  /** Settles once it has ended, however it did. */
  gone: Promise<void>
}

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
  /** The saves not ended yet, stuck ones too. */
  const under = new Set<Try>()
  /** How many were asked. */
  let asked = 0
  /** How many the store has got to, and the newest of those known to have landed: the answer of one before it says nothing any more. */
  let reached = 0
  let landed = 0
  /** Words the store was given and this page was not told are stored: they may be all the same (0020). By their fingerprint. */
  let tried: { turn: number; words: WrittenFrom }[] = []
  /** While a save is stuck, no other is asked before this, whatever is typed: it will take that along. */
  let nextAt = 0
  let gap = STUCK
  /** What was last stored, or kept as a moment beside the text: it waits for nothing more, though the piece may have another name, or the section other words. */
  let done: Held | null = null
  /** Words of this page that were kept as a moment, and are said to be. */
  let saidKept: Held | null = null
  /** How many saves were asked as the page last found a name it had not heard of: none of those goes over it (0020). */
  let askedAsFound = 0
  /** What another page put aside may have become the text under this one: for a split, what this page holds is stored once more, changed or not. */
  let again = false
  /** How many of this page's saves found other words, and both were kept. */
  let foundOthers = 0
  /** This page, among all that put words aside: its entry is its own, and no other page's is ever touched from here. */
  let page = unsaved.opened()
  /** What this page's entry holds, while it has one. */
  let aside: { held: Held; at: number } | null = null
  /** What the page had put aside as it lost the piece, and the name it did so under: that entry is anyone's to settle. */
  let left: { page: string; held: Held } | null = null
  /** The name that went with it, until the page writes again: from then on it is no longer this page's own. */
  let leftName: string | null = null
  /** What the page held as it closed, and its page count: its fields are gone by the time its last save reads them. */
  let atClose: { held: Held; pages: ReturnType<SavingOptions['pages']> } | null = null

  /** A subtitle typed here that the book did not take, having a newer one than it was written from (0020). */
  let notTaken: string | null = null
  /** What the page holds. A subtitle the book did not take is not this page's to store, as if it had no field, until another is typed. */
  const reads = (): Held => {
    const held = atClose?.held ?? o.read()
    if (held.subtitle !== notTaken) notTaken = null
    return notTaken === null ? held : { ...held, subtitle: null }
  }

  const essay = o.piece.kind === 'essay'
  /** The piece's name, an essay's title or a book's or a journal's: it goes by the rule by itself, apart from the words and titles. */
  const name = pageName(essay ? o.stored.title : o.stored.bookTitle)
  const nameIn = (h: Held): string | null => (essay ? h.title : h.bookTitle)
  const named = (h: Held, title: string): Held => (nameIn(h) === null ? h : { ...h, ...(essay ? { title } : { bookTitle: title }) })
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

  /** Whether anything of what the page holds waits to be stored. */
  const waits = (h: Held): boolean => typed !== null || again || (changed(h) && !(done && sameHeld(done, h)))

  /**
   * Puts what the page holds aside, in this page's own place, with what it was written from: what the page read or
   * last stored, and each text the store was given since, for any of those may be what is stored.
   */
  function putAside(h: Held, at: number, refused = failed): void {
    const { words: _, ...titles } = wordsOf(h)
    // What its file is called if the entry is damaged: it holds this section alone, under the names typed here.
    const title = titles.title ?? piece.sections.find((s) => s.sectionId === o.sectionId)?.title ?? ''
    const called = { ...piece, title: (essay ? h.title : h.bookTitle) ?? piece.title }
    unsaved.put(
      page,
      {
        piece,
        pieceId: o.piece.id,
        sectionId: o.sectionId,
        name: fileName(called, [{ sectionId: o.sectionId, title, content: '' }], 'md', false),
        markdown: h.markdown,
        title: titleChanged(h) ? h.title : null,
        bookTitle: !essay && nameChanged(h) ? h.bookTitle : null,
        nameFrom: name.from(),
        subtitle: h.subtitle !== null && h.subtitle !== stored.subtitle ? h.subtitle : null,
        titles,
        from: [printed(storedFor(h)), ...tried.map((t) => t.words)],
        ...(refused ? { refused: true } : {}),
      },
      at,
    )
    aside = { held: h, at }
  }

  const entryOf = (name: string): Unsaved | undefined => unsaved.of(o.sectionId).find((u) => u.page === name)

  /**
   * These words are stored, or kept as a moment: this page's entry goes, unless it holds others since. True if it went
   * by this. `withName`: the save had their name too. One let go of that has a name still waits for it otherwise.
   */
  function settled(h: Held, withName: boolean): boolean {
    if (aside && sameHeld(aside.held, h)) {
      const u = entryOf(page)
      aside = null
      return !!u && unsaved.settled(u)
    }
    const u = left && sameHeld(left.held, h) ? entryOf(left.page) : undefined
    return !!u && (withName || nameAside(u) === undefined) && unsaved.settled(u)
  }

  /** What this page let go of, while it is without the piece: its saves still under way settle that, or, once it has gone, write nothing. */
  const letGo = (): { waits: Unsaved | undefined } | null => (left && o.readOnly() ? { waits: entryOf(left.page) } : null)

  /** The writer changes something here, in the window that writes the piece: a name let go of is not this page's own any more. */
  function writesAgain(): void {
    if (leftName !== null) name.given(leftName)
    leftName = null
  }

  /** A name was given elsewhere: it stands in place of this page's own in all the page still holds. */
  function hears(title: string): void {
    piece = { ...piece, title }
    if (atClose) atClose = { ...atClose, held: named(atClose.held, title) }
    if (aside) aside = { ...aside, held: named(aside.held, title) }
    if (done) done = named(done, title)
    leftName = null
    name.given(title)
  }

  /** What was put aside under this name no longer has the piece's: a newer one was given. Its words still wait. */
  function unnamed(name: string): void {
    const u = entryOf(name)
    if (u) unsaved.unnamed(u)
  }

  /** Whether a save may still write: the store has not got to it, and something waits, or it has, and no later one is known to have landed. */
  const canWrite = (t: Try): boolean => {
    if (t.turn > 0) return t.turn > landed
    const gone = letGo()
    return !sealed && (gone ? !!gone.waits : waits(reads()))
  }
  /** Settles once no save here can write any more. */
  async function writesNoMore(): Promise<void> {
    for (let still = [...under].filter(canWrite); still.length > 0; still = [...under].filter(canWrite)) await Promise.race(still.map((t) => t.gone))
  }

  /** The store has got to a save, inside its transaction: what it stores is what the page holds now. */
  function take(t: Try): PageSave | undefined {
    t.turn = ++reached
    t.took = null
    t.settles = null
    if (sealed) return undefined
    const gone = letGo()
    if (gone) {
      if (!gone.waits) return undefined
      t.settles = left!.page
      return saveOf(gone.waits)
    }
    const held = reads()
    if (!waits(held)) return undefined
    // Typed since it was last put aside, and stored now: what is put aside must not be older than what is stored.
    if (typed && !closed && !(aside && sameHeld(aside.held, held))) putAside(held, typed.at)
    const holds = wordsOf(held)
    // The name and what it was written from are taken with the words. Not by a save asked before the page found another
    // name there: it may hear of that one yet.
    const itsName = nameIn(held)
    const nameTry = itsName === null || t.asked <= askedAsFound ? undefined : name.trying(itsName)
    const pages = atClose ? atClose.pages : o.pages()
    // Only the titles this page has a field for: the others are not its to compare.
    const from = [storedFor(held), ...tried.map((t) => t.words)]
    const words = printed(holds)
    tried = [...tried.filter((t) => !samePrint(t.words, words)), { turn: t.turn, words }]
    t.took = { held, holds, name: nameTry, typed }
    return {
      draft: piece,
      sectionId: o.sectionId,
      holds,
      from,
      ...(nameTry ? { name: nameTry.asked } : {}),
      ...(pages ? { pages } : {}),
      // A page closed since, or one whose window lost the piece, never goes over what is stored.
      open: () => !closed && !sealed && !o.readOnly(),
    }
  }

  /** A save has landed, in time or long after. */
  function answered(mine: Try, saved: PageSaved, late: boolean): void {
    const { turn, took } = mine
    if (saved.kept) foundOthers++
    if (mine.settles) {
      landed = Math.max(landed, turn)
      const u = entryOf(mine.settles)
      toSay.add(piece.id, o.sectionId, saved, !!u && (saved.stored || saved.kept !== undefined) && unsaved.settled(u))
      if (saved.piece) o.onStored(saved.piece, saved.stored ? saved.day : undefined)
      return
    }
    // A later one is known to have landed: this says what was stored before that, and only what it kept is still news,
    // unless a later one found these same words of its own kept, and said so.
    if (turn < landed) {
      if (took && (saved.stored || !(saidKept && sameHeld(saidKept, took.held)))) toSay.add(piece.id, o.sectionId, saved, false)
      return
    }
    landed = turn
    clearTimeout(retry)
    // Storage works. One asked after this comes next, and takes whatever is typed until then: no other is asked beside
    // it, unless it is stuck in its turn. One asked before this is stuck alone, and holds up nothing.
    const next = [...under].some((t) => t.turn === 0 && t.asked > mine.asked)
    gap = STUCK
    nextAt = next ? Date.now() + gap : 0
    if (took) {
      const { held, holds } = took
      if (saved.stored) {
        stored.markdown = held.markdown
        // A journal day's title is its date, never written here.
        if (holds.title !== undefined) stored.title = holds.title
        if (held.subtitle !== null) {
          // The book's own, where a chapter that had left kept it over this page's.
          stored.subtitle = saved.piece?.subtitle ?? ''
          if (stored.subtitle !== held.subtitle) notTaken = held.subtitle
        }
        tried = tried.filter((t) => t.turn > turn)
        again = false
      }
      // Stored, or kept as a moment: either way these words wait for nothing more.
      if (saved.stored || saved.kept) {
        // Another name was there, which this page had not heard of. The one typed here goes over it with a save asked a
        // second from now, written from it then, unless it is heard of meanwhile. A page that writes no more leaves
        // the piece as it is.
        let went = false
        const writes = !closed && !sealed && !o.readOnly()
        if (saved.piece && took.name?.found(saved.piece.title, writes)) askedAsFound = asked
        // A save that left the name alone answers for the words only, closed or not: the name still waits, put aside.
        if ((writes || !took.name) && nameChanged(reads()) && mine.asked <= askedAsFound) {
          if (writes) {
            journal()
            save.touch()
          }
        } else {
          // As it is by now, if a name was given meanwhile.
          const now = took.name?.overtaken() ? named(held, name.from()[0]!) : held
          done = now
          if (typed === took.typed) typed = null
          // Only these words: newer ones put aside meanwhile stay.
          went = settled(now, !!took.name)
        }
        // Said by whichever page shows the section, or the book, next.
        if (toSay.add(piece.id, o.sectionId, saved, went) && !saved.stored) saidKept = held
      }
      if (saved.piece) {
        // A chapter or a day saved while still empty is not stored: it stays in the draft, or its first words would not join.
        // A chapter that has left the book is not one of those: the draft never brings it back, only something new does (0020).
        if (saved.stored) piece = withOpenSection(saved.piece, piece, o.sectionId)
        o.onStored(saved.piece, saved.stored ? saved.day : undefined)
      }
    }
    const more = !closed && !sealed && waits(reads())
    if (more && next) retry = setTimeout(() => save.touch(), gap)
    else if (more && late) save.touch()
    // One in time says so at once: what was typed since is an ordinary save. After a late one, the line goes only if nothing newer waits.
    if (more && late) return
    if (late && !closed && !sealed) save.cancel()
    said(false)
  }

  /**
   * The words stay; the page says so, and tries again while it is open (0010). What is put aside now says it was
   * refused, and what else it may have been written from. A closed page hands it on and asks no more.
   */
  function refused(tryAfter: number): void {
    // Not once somebody settled them, as a closed page's may be by now.
    if (aside && !unsaved.of(o.sectionId).some((u) => u.page === page)) aside = null
    if (aside) putAside(aside.held, aside.at, true)
    if (closed) return
    said(true)
    clearTimeout(retry)
    retry = setTimeout(() => save.touch(), tryAfter)
  }

  async function saveWords(): Promise<void> {
    if (sealed) return
    // Read before the first await: the page may close while this runs.
    const held = reads()
    if (o.readOnly()) {
      // Another window writes this piece now, and nothing is saved here, whatever asked for it. Words typed before
      // it took over are put aside: whoever holds the piece settles them, as the text or a kept moment (0020).
      putLastAside(held)
      return
    }
    if (!waits(held)) {
      said(false)
      return
    }
    // Before the database is asked: the save may never end. Not once closed: what it held then is put aside already.
    if (typed && !closed) putAside(held, typed.at)
    if (under.size > 0 && Date.now() < nextAt) {
      // One under way will take these words, or another is asked later. Said already, there is nothing to wait for here.
      if (!failed && (await inTime(Promise.race([...under].map((t) => t.gone))))) return saveWords()
      if (!failed && waits(reads())) refused(Math.max(0, nextAt - Date.now()))
      throw new Error('A save is stuck, and another is asked later.')
    }

    let late = false
    const mine: Try = { asked: ++asked, turn: 0, took: null, settles: null, gone: Promise.resolve() }
    // One transaction, which holds the rule: these words replace only what they were written from (0020).
    const landing = savePage(o.deps, { pieceId: o.piece.id, reached: () => take(mine) }).then((saved) => answered(mine, saved, late))
    under.add(mine)
    mine.gone = landing.catch(() => {}).then(() => void under.delete(mine))
    try {
      if (!(await inTime(landing))) {
        late = true
        throw new Error('The save is stuck.')
      }
      await landing
    } catch (error) {
      // Not when another try has stored what the page holds meanwhile: then nothing waits.
      if (!waits(reads())) return
      refused(late ? gap : STUCK)
      if (late && !closed) {
        nextAt = Date.now() + gap
        gap = Math.min(gap * 2, RARELY)
      }
      throw error
    }
  }

  /** What was typed before another window took over. Typed back to what is stored, it still replaces older words put aside. */
  function putLastAside(held: Held): void {
    if (typed && (changed(held) || aside)) putAside(held, typed.at)
    typed = null
  }

  /** The page says that it can't save, or no longer. */
  function said(now: boolean): void {
    if (failed === now) return
    failed = now
    o.onFailed(now)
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

  const save: Scheduled = debounced(saveWords, 1000, 5000)
  const moment: Scheduled = moments(keepMoment)

  const flush = async (): Promise<void> => {
    // Asked for: tried now, though a save is stuck.
    nextAt = 0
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
      if (!o.readOnly()) {
        writesAgain()
        typed = { at: Date.now() }
      }
      soon.touch()
      save.touch()
      moment.touch()
    },
    flush,
    async keep(): Promise<boolean> {
      nextAt = 0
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
      atClose = { held: reads(), pages: o.pages() }
      // Its entry, if it leaves one, is for whoever settles words put aside.
      unsaved.closed(page)
      // Done only once nothing here can write any more. A stuck save still can, unless nothing waits for it to store.
      // Nor does it hear of a name given since, but for this: its last saves, and what they put aside, then leave the name alone.
      const unheard = names.onGiven((k) => {
        if (k.piece.id !== o.piece.id) return
        hears(k.title)
        unnamed(page)
      })
      const last = flush()
        .then(writesNoMore)
        .finally(() => {
          unheard()
          save.cancel()
          moment.cancel()
        })
      closed = true
      return last
    },
    lost(): void {
      if (closed || sealed || !o.readOnly()) return
      putLastAside(reads())
      if (!aside || !entryOf(page)) return
      const { held } = aside
      left = { page, held }
      leftName = nameChanged(held) ? nameIn(held) : null
      // Nothing waits for this page any more. Whoever settles these words may make them the text: they are its own.
      done = held
      tried = [...tried, { turn: ++reached, words: printed(wordsOf(held)) }]
      aside = null
      clearTimeout(retry)
      // Should it write again, it does not wait for the saves stuck until now.
      nextAt = 0
      gap = STUCK
      unsaved.closed(page)
      page = unsaved.opened()
      said(false)
    },
    sealed: () => sealed,
    readOnly: () => o.readOnly(),
    named(title): void {
      hears(title)
      // What is put aside has the older one.
      if (aside) putAside(aside.held, aside.at)
      if (left) unnamed(left.page)
    },
    nameTyped(title): void {
      writesAgain()
      name.typed(title)
    },
    async reshape(change, settle, leaves): Promise<boolean> {
      if (closed || sealed || o.readOnly()) return false
      if (unsaved.toSettle(o.sectionId).some((u) => u.page !== page)) await settle?.()
      if (closed || sealed || o.readOnly()) return false
      // Text read differently from how it is stored counts as a change too: it is stored first. So is the page's text
      // for a split, typed or not: words settled just now or in a round before, which this page is not told of, may
      // have taken its place. Not for a section that leaves the book, where those would then be out of sight.
      if (settle || changed(reads())) again = true
      if (again) save.touch()
      nextAt = 0
      const foundBefore = foundOthers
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
      if (!closedBehind || !stored || closed || sealed || o.readOnly() || changed(held) || (leaves && foundOthers > foundBefore)) {
        // Asked for the split alone: a save still stuck must not store this page's text once more long after.
        again = false
        return false
      }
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
        settled(held, true)
        o.onStored(piece)
        // The closing moment. A crash before it is recovered from the working copies.
        void takeMoment(o.deps, o.piece.id).catch(() => {})
        return true
      } catch {
        sealed = false
        said(true)
        retry = setTimeout(() => save.touch(), 5000)
        return false
      }
    },
  }
}

const sameHeld = (a: Held, b: Held): boolean => a.markdown === b.markdown && a.title === b.title && a.bookTitle === b.bookTitle && a.subtitle === b.subtitle
const samePrint = (a: WrittenFrom, b: WrittenFrom): boolean =>
  'print' in a && 'print' in b && a.print === b.print && a.title === b.title && a.subtitle === b.subtitle
