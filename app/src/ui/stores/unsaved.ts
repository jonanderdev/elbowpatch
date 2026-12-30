import { useSyncExternalStore } from 'react'
import { pieceAsMarkdown } from '../../domain/export'
import type { Piece } from '../../domain/model'
import { sectionIn } from '../../domain/pieces'
import type { PageName, PageSave, WrittenFrom } from '../../domain/savePage'

// Words typed and not stored yet, put aside outside the page that holds them (0010, 0020): before each save, and
// synchronously when the page hides or closes, since the database may not finish then. Each page has an entry of its
// own in localStorage, read fresh every time, so no page or window ever writes over another's words. An entry says
// what its words were written from, and goes once they are stored or kept as a moment: by its page's own save, or by
// whoever settles it through the same rule (app/settle.ts). Until then a page opening the section can start from it.
//
// A page still open is told apart by a Web Lock it holds from opening to closing, which the browser lets go if its
// window dies: its entry is left to it, in any window. A page that lost the piece lets go of it sooner, once its last
// words are put aside. Without Web Locks no page counts as open elsewhere, as no
// window counts as writing elsewhere (adapters/writer-lock.ts).

/** What a page has put aside. */
export interface PutAside {
  /** The piece as the page knew it, so a piece never stored yet can be written from this alone. */
  piece: Piece
  pieceId: string
  sectionId: string
  /** The file name for Save a copy. */
  name: string
  markdown: string
  /** Only when the title changed and is not stored yet. */
  title: string | null
  /** A book's own title, when it changed on its title page and is not stored yet. */
  bookTitle?: string | null
  /** What the piece's name was written from, as `savePage` asks it. Left out by the version before. */
  nameFrom?: string[]
  /** A book's subtitle, likewise. */
  subtitle?: string | null
  /** The titles its page has a field for, as it holds them, changed or not: what its save would compare (0020). */
  titles?: { title?: string; subtitle?: string }
  /**
   * What the words were written from: first what the page read or last stored, then each try of its own that may
   * have landed. Left out by the version before, which kept one entry for each section and went by dates.
   */
  from?: WrittenFrom[]
  /** Its page was told that storage refused these words: the library says so, in every window. */
  refused?: boolean
}

export interface Unsaved extends PutAside {
  /** When the words were typed. It decides the order entries are tried in, and nothing else. */
  at: number
  /** The page that put them aside. Left out by the version before. */
  page?: string
  /** Where the entry waits: its page's alone. */
  key: string
  /** The entry as it was read: it is removed only while it still reads so. */
  raw: string
  /**
   * Its draft is not a piece that could be stored with this section in it: nothing writes from it, no page starts
   * from it, and it stays where it is. Its words can still be saved as a copy.
   */
  odd?: true
}

const PREFIX = 'elbowpatch.unsaved.'
// Private windows can refuse localStorage, and it can be full: then entries live only in memory, for Save a copy.
// What is here is newer than what localStorage has in the same place, which is the last it took from the same page.
const memory = new Map<string, string>()
/** Entries as last read, by their key: a long text is not parsed again while it reads the same. */
const parsed = new Map<string, Unsaved>()
/** The pages open in this window, which settle their own entries by saving, and what lets go of each one's lock. */
const open = new Set<string>()
/** Every page this window has opened: one closed here is never taken for one open elsewhere while its lock is let go. */
const here = new Set<string>()
const letGo = new Map<string, () => void>()
const LOCK = 'elbowpatch.page.'
const locks = (): LockManager | undefined => (typeof navigator === 'undefined' ? undefined : (navigator as Navigator & { locks?: LockManager }).locks)
/** What this window knows of an entry: that storage refused to settle it, or that a copy was saved. */
const failed = new Set<string>()
const copied = new Set<string>()
const listeners = new Set<() => void>()
let snapshot = read()

const KINDS: unknown[] = ['book', 'journal', 'essay'] satisfies Piece['kind'][]

/**
 * Whether a draft could be stored as it is, with the section in it: a piece never stored is written from its entry's
 * draft alone (0020), and one without a title, or that does not list the section, would break the library or leave
 * the words where no chapter lists them.
 */
function storable(piece: unknown, sectionId: string): piece is Piece {
  const p = piece as Partial<Piece> | null
  if (typeof p !== 'object' || p === null || typeof p.id !== 'string' || !KINDS.includes(p.kind) || typeof p.title !== 'string') return false
  if (typeof p.lang !== 'string' || typeof p.createdAt !== 'number' || typeof p.updatedAt !== 'number' || !Array.isArray(p.sections)) return false
  const chapters: unknown[] = p.sections
  const listed = (c: unknown): c is Piece['sections'][number] =>
    typeof c === 'object' && c !== null && typeof (c as { sectionId?: unknown }).sectionId === 'string' && typeof (c as { title?: unknown }).title === 'string'
  return chapters.every(listed) && chapters.some((c) => listed(c) && c.sectionId === sectionId)
}

/**
 * What an entry says, or nothing when its words cannot be read: it is then left where it is, and hides no other.
 * One whose words can be read and whose draft could not be stored is `odd`, the one place that is decided.
 */
function entryIn(key: string, raw: string | null): Unsaved | undefined {
  if (raw === null) return undefined
  const known = parsed.get(key)
  if (known?.raw === raw) return known
  try {
    const entry = JSON.parse(raw) as Partial<Unsaved> | null
    if (typeof entry?.sectionId !== 'string' || typeof entry.markdown !== 'string') return undefined
    const draft: unknown = entry.piece
    const sound = storable(draft, entry.sectionId)
    const pieceId = sound ? draft.id : typeof entry.pieceId === 'string' ? entry.pieceId : ''
    const read = {
      ...entry,
      pieceId,
      title: entry.title ?? null,
      at: typeof entry.at === 'number' ? entry.at : 0,
      key,
      raw,
      ...(sound ? {} : { odd: true }),
    } as Unsaved
    parsed.set(key, read)
    return read
  } catch {
    return undefined
  }
}

/** Every entry that can be read, the newest first. */
function read(): Unsaved[] {
  const raws = new Map<string, string>()
  try {
    // From the end, so that one another window removes meanwhile makes none be missed.
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const key = localStorage.key(i)
      if (key?.startsWith(PREFIX)) raws.set(key, localStorage.getItem(key) ?? '')
    }
  } catch {}
  // Over what localStorage still has there: the older words of the same page, which it could not replace.
  for (const [key, raw] of memory) raws.set(key, raw)
  for (const key of parsed.keys()) if (!raws.has(key)) parsed.delete(key)
  const out: Unsaved[] = []
  for (const [key, raw] of raws) {
    const entry = entryIn(key, raw)
    if (entry) out.push(entry)
  }
  return out.sort((a, b) => b.at - a.at || (a.key < b.key ? -1 : 1))
}

function changed(): void {
  snapshot = read()
  // Nothing waits there any more, whichever window settled it.
  for (const marks of [failed, copied]) for (const mark of marks) if (!snapshot.some((u) => u.key === keyOf(mark))) marks.delete(mark)
  for (const l of listeners) l()
}

/** A mark is for the words as they were then: newer ones put aside in the same place are said again. */
const markOf = (u: Unsaved): string => `${u.key} ${u.at} ${u.markdown.length}`
const keyOf = (mark: string): string => mark.slice(0, mark.indexOf(' '))

function write(key: string, raw: string): void {
  try {
    localStorage.setItem(key, raw)
    memory.delete(key)
  } catch {
    // Refused or full: the words stay in memory, and Save a copy still works. What localStorage has there stays
    // too, for a window that dies: older words of this page are better than none.
    memory.set(key, raw)
  }
}

/** An entry without the piece's name typed on its page: its words, and its chapter's title, still wait. */
function nameless({ key, raw: _, ...entry }: Unsaved): void {
  write(key, JSON.stringify(entry.piece.kind === 'essay' ? { ...entry, title: null } : { ...entry, bookTitle: null }))
}

// Another window put words aside, or settled some.
if (typeof window !== 'undefined') window.addEventListener('storage', (e) => e.key?.startsWith(PREFIX) && changed())

export const unsaved = {
  /** A page opens in this window: the name it puts words aside under, which no other page has. Its entry is its own to settle until it closes. */
  opened(page: string = `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`): string {
    open.add(page)
    here.add(page)
    // Held until the page closes. Closed before it was granted, it is let go at once.
    void locks()
      ?.request(LOCK + page, {}, () => (open.has(page) ? new Promise<void>((release) => letGo.set(page, release)) : undefined))
      .catch(() => {})
    return page
  },
  /** The page closes, or has lost the piece and let go of what it put aside: that is anyone's to settle from here on. */
  closed(page: string): void {
    open.delete(page)
    letGo.get(page)?.()
    letGo.delete(page)
  },
  /** The pages still open in other windows: what they put aside is left to them. */
  async openElsewhere(): Promise<ReadonlySet<string>> {
    try {
      const held = (await locks()?.query())?.held ?? []
      return new Set(held.flatMap(({ name }) => (name?.startsWith(LOCK) && !here.has(name.slice(LOCK.length)) ? [name.slice(LOCK.length)] : [])))
    } catch {
      return new Set()
    }
  },
  /** Whether a page open in this window put it aside: its own save settles it. */
  ofOpenPage: (u: Unsaved): boolean => u.page !== undefined && open.has(u.page),
  /** Puts a page's words aside, in its own place: what it put there before is replaced, and nothing else is touched. */
  put(page: string, u: PutAside, at: number = Date.now()): void {
    const key = `${PREFIX}${u.sectionId}.${page}`
    const entry = { ...u, at, page }
    const raw = JSON.stringify(entry)
    // As it would be read, odd or not, without parsing a long text again.
    parsed.set(key, { ...entry, key, raw, ...(storable(u.piece, u.sectionId) ? {} : { odd: true }) })
    write(key, raw)
    changed()
  },
  /**
   * These words are stored now, or kept as a moment: their entry goes. Only while it still reads as it did, so words
   * its page put there since stay. True if it went.
   */
  settled(u: Pick<Unsaved, 'key' | 'raw'>): boolean {
    let gone = false
    // With them goes what localStorage could not replace in their place: older words of the same page.
    const newest = memory.get(u.key) === u.raw
    if (newest) gone = memory.delete(u.key)
    try {
      if (newest ? localStorage.getItem(u.key) !== null : localStorage.getItem(u.key) === u.raw) {
        localStorage.removeItem(u.key)
        gone = true
      }
    } catch {}
    if (gone) changed()
    return gone
  },
  /** Storage refused to settle it, in this window: the library says so. */
  failed(u: Unsaved): void {
    if (failed.has(markOf(u))) return
    failed.add(markOf(u))
    changed()
  },
  /** The writer saved a copy of it in this window: it is no longer said here, and still waits to be stored. */
  copied(u: Unsaved): void {
    copied.add(markOf(u))
    changed()
  },
  /**
   * Whether the library says these words cannot be saved: their page was told so, or settling them was refused
   * here, or the version before left them, or they are odd. Never an entry in the ordinary second before its save lands.
   */
  said: (u: Unsaved): boolean => (u.refused === true || u.from === undefined || u.odd === true || failed.has(markOf(u))) && !copied.has(markOf(u)),
  /**
   * The library gave the piece a newer name than any that waits here: only the words, and its chapters' titles, still
   * wait. The rule keeps an older one from going over it, but not once the piece is given back the name that one was
   * written from. An entry of a page still open, in any window, is left to it: it hears of the name by itself.
   */
  async renamed(piece: Pick<Piece, 'id' | 'kind'>): Promise<void> {
    const waits = (u: Unsaved): boolean => !u.odd && u.pieceId === piece.id && nameIn(u) !== undefined
    if (!read().some(waits)) return
    const openElsewhere = await unsaved.openElsewhere()
    for (const u of read()) {
      if (!waits(u) || unsaved.ofOpenPage(u) || (u.page && openElsewhere.has(u.page))) continue
      nameless(u)
    }
    changed()
  },
  /** The same for one entry: that of a page that heard of the name only once it had let go of it, or closed. */
  unnamed(u: Unsaved): void {
    if (nameIn(u) === undefined) return
    nameless(u)
    changed()
  },
  /** Whether an entry still reads as it did: its page has not put other words there, and nobody settled it. */
  still: (u: Pick<Unsaved, 'key' | 'raw'>): boolean => {
    if (memory.has(u.key)) return memory.get(u.key) === u.raw
    try {
      return localStorage.getItem(u.key) === u.raw
    } catch {
      return false
    }
  },
  /** What every page, in any window, has put aside for a section: the newest first. */
  of: (sectionId: string): Unsaved[] => read().filter((u) => u.sectionId === sectionId),
  /** Those that would be stored in this section of a piece just read: also a day's put aside under another id (0020). The odd ones are not. */
  waitingIn: (piece: Piece, sectionId: string): Unsaved[] =>
    read().filter((u) => !u.odd && u.pieceId === piece.id && sectionIn(piece, u.piece, u.sectionId) === sectionId),
  /** Those that may still be written to the section: all but the odd ones, which nothing writes from. */
  toSettle: (sectionId: string): Unsaved[] => read().filter((u) => u.sectionId === sectionId && !u.odd),
  all: (): Unsaved[] => read(),
  /** Whether these sections are all the piece as stored has: no words or title wait for another chapter or day. A day is its date, under any id. */
  allIn: ({ piece, sections }: { piece: Piece; sections: { sectionId: string }[] }): boolean =>
    !read().some((u) => {
      if (u.pieceId !== piece.id || !(u.markdown.trim() || u.title?.trim())) return false
      const its = u.odd ? u.sectionId : sectionIn(piece, u.piece, u.sectionId)
      return !sections.some((s) => s.sectionId === its)
    }),
}

/** The piece's name typed on its page and not stored yet, if any. An earlier version does not say what it was written from. */
export function nameIn(u: Unsaved): PageName | undefined {
  const holds = u.piece.kind === 'essay' ? u.title : u.bookTitle
  return holds == null ? undefined : { holds, ...(u.nameFrom ? { from: u.nameFrom } : {}) }
}

/**
 * An entry as a save of the rule (0020), whoever settles it: any window, or a save of its own page that lands once the
 * page has let go of it. Never the open page's: other words that are stored stay. Whether it still waits is asked inside
 * the transaction. For one that says what it was written from.
 */
export const saveOf = (u: Unsaved): PageSave => ({
  draft: u.piece,
  sectionId: u.sectionId,
  holds: { words: u.markdown, ...u.titles },
  from: u.from ?? [],
  name: () => nameIn(u),
  open: () => false,
  replaced: () => !unsaved.still(u),
})

/** For tests: what a window that dies takes with it, the words localStorage would not take. What it did take stays. */
export function memoryLost(): void {
  memory.clear()
  changed()
}

/** The file *Save a copy* gives for words put aside: that section alone, under the newest name and titles its page had. Its name says which. */
export function copyOf(u: Unsaved): { name: string; text: string } {
  // An odd entry has no draft to go by: its words alone, under the file name it says, if it says one.
  if (u.odd) return { name: typeof u.name === 'string' && u.name.trim() ? u.name : 'Words.md', text: `${u.markdown.trimEnd()}\n` }
  const { piece } = u
  const title = nameIn(u)?.holds ?? piece.title
  const chapter = u.titles?.title ?? (piece.kind === 'book' ? u.title : null) ?? piece.sections.find((s) => s.sectionId === u.sectionId)?.title ?? ''
  const sections = [{ sectionId: u.sectionId, title: chapter, content: u.markdown }]
  return pieceAsMarkdown({ ...piece, title, ...(u.subtitle == null ? {} : { subtitle: u.subtitle }) }, sections, false)
}

export function useUnsaved(): Unsaved[] {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => snapshot,
  )
}
