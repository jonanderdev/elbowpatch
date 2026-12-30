import { afterEach, describe, expect, it, vi } from 'vitest'
import { memoryStore } from '../../adapters/memory-store'
import { momentsOf } from '../../domain/lookBack'
import type { Piece } from '../../domain/model'
import { newPiece, openPiece, removeChapter, rename, renameSection, setSubtitle, storedPiece, takeMoment, withChapter, write } from '../../domain/pieces'
import type { Store, WriterLock } from '../../domain/ports'
import { printOf, savePage } from '../../domain/savePage'
import { thin } from '../../domain/thinning'
import { startsFrom } from '../page/fields'
import { heldFor, removeSettled } from '../page/useRemoveChapter'
import { forgetAside, leftByVersionBefore, ownStorage } from '../stores/testAside'
import { toSay } from '../stores/toSay'
import { copyOf, type PutAside, unsaved } from '../stores/unsaved'
import { openUnstored } from './openAt'
import { settleAside } from './settle'
import { settleRound } from './useSettling'

// Words put aside are settled through the rule of 0020, as a page's save is: at launch and later. What is checked is
// what is stored, what the Time Machine lists and what the library says, never an entry for its own sake.

ownStorage()
afterEach(forgetAside)

const free: WriterLock = {
  hold: async () => ({ release() {}, lost: new Promise(() => {}) }),
  take: async () => ({ release() {}, lost: new Promise(() => {}) }),
}
const heldElsewhere: WriterLock = { ...free, hold: async () => null }

const START = 'Salt on the windows.'
const DAY = 86_400_000

/** A stored book: "One" holding START, "Two", and an empty chapter with no title, which can be removed. A moment behind it. */
async function book() {
  let t = 1_000_000
  let n = 0
  let refuse = false
  const memory = memoryStore()
  const store: Store = { transaction: (fn) => (refuse ? Promise.reject(new DOMException('The disk is full.', 'QuotaExceededError')) : memory.transaction(fn)) }
  const deps = { store, clock: { now: () => t }, ids: { next: () => `id${++n}` } }
  let draft = newPiece(deps, 'book', 'en')
  const first = draft.sections[0]!.sectionId
  await write(deps, draft, first, START)
  await renameSection(deps, draft, first, 'One')
  const ids = [first]
  for (const [words, title] of [
    ['The ferry at seven.', 'Two'],
    ['', ''],
  ] as const) {
    const added = withChapter(deps, (await storedPiece(deps, draft.id))!)
    draft = added.piece
    await renameSection(deps, draft, added.sectionId, title || 'x')
    await write(deps, draft, added.sectionId, words)
    await renameSection(deps, draft, added.sectionId, title)
    ids.push(added.sectionId)
  }
  await takeMoment(deps, draft.id)
  t += 60_000
  const piece = (await storedPiece(deps, draft.id))!
  const text = async (id = first): Promise<string> => (await memory.transaction((tx) => tx.working(id)))?.content ?? ''
  const kept = async (id = first): Promise<string[]> => (await momentsOf(deps, piece.id, id)).filter((m) => m.kept).map((m) => m.content)
  const chapters = async (): Promise<string[]> => (await storedPiece(deps, piece.id))!.sections.map((c) => c.sectionId)
  const titles = async (): Promise<string[]> => (await storedPiece(deps, piece.id))!.sections.map((c) => c.title)
  /** What a page put aside: its words, and what they were written from. */
  const aside = (page: string, words: string, from: string | null, more: Partial<PutAside> & { sectionId?: string } = {}, at?: number): void =>
    unsaved.put(
      page,
      {
        piece,
        pieceId: piece.id,
        sectionId: first,
        name: 'x.md',
        markdown: words,
        title: null,
        titles: {},
        from: from === null ? [] : [{ print: printOf(from) }],
        ...more,
      },
      at,
    )
  return {
    deps,
    piece,
    first,
    ids,
    text,
    kept,
    chapters,
    titles,
    aside,
    settle: (lock = free) => settleAside({ deps, lock }),
    later(ms: number): void {
      t += ms
    },
    refuse(now: boolean): void {
      refuse = now
    },
    dump: () =>
      memory.transaction(async (tx) =>
        JSON.stringify([
          await tx.piece(piece.id),
          await tx.workingOf(piece.id),
          await tx.outlinesOf(piece.id),
          await tx.versionsOf(first),
          await tx.versionsOf(ids[2]!),
        ]),
      ),
  }
}

describe('words put aside, settled', () => {
  it('become the text when they were written from what is stored, and nothing is kept beside them', async () => {
    const b = await book()
    b.aside('a', `${START} Typed.`, START)
    await b.settle()
    expect(await b.text()).toBe(`${START} Typed.`)
    expect(await b.kept()).toEqual([])
    expect(unsaved.all()).toEqual([])
  })

  it('become a kept moment when something else is stored, and the text stays', async () => {
    const b = await book()
    b.aside('a', `${START} Typed.`, START)
    await write(b.deps, b.piece, b.first, `${START} Written since.`)
    await b.settle()
    expect(await b.text()).toBe(`${START} Written since.`)
    expect(await b.kept()).toEqual([`${START} Typed.`])
    expect(unsaved.all()).toEqual([])
  })

  it('written from a text as long as the stored one, and not the same, are kept and never go over it', async () => {
    const b = await book()
    const other = START.replace('Salt', 'Rain')
    expect(other.length).toBe(START.length)
    b.aside('a', `${other} Typed.`, other)
    await b.settle()
    expect(await b.text()).toBe(START)
    expect(await b.kept()).toEqual([`${other} Typed.`])
  })

  it('go without a trace when they are stored already', async () => {
    const b = await book()
    b.aside('a', `${START} Typed.`, START)
    await write(b.deps, b.piece, b.first, `${START} Typed.`)
    const before = await b.dump()
    await b.settle()
    expect(await b.dump()).toBe(before)
    expect(unsaved.all()).toEqual([])
  })

  it('are kept or stored whatever their dates say: a clock a year off changes nothing', async () => {
    for (const at of [Date.now() - 400 * DAY, Date.now() + 400 * DAY]) {
      const b = await book()
      b.aside('a', `${START} From what is stored.`, START, {}, at)
      await b.settle()
      expect(await b.text()).toBe(`${START} From what is stored.`)
      b.aside('b', `${START} From something else.`, START, {}, at)
      await b.settle()
      expect(await b.text()).toBe(`${START} From what is stored.`)
      expect(await b.kept()).toEqual([`${START} From something else.`])
      forgetAside()
    }
  })

  it('from several pages are each settled, the newest first, and none replaces another', async () => {
    const b = await book()
    b.aside('older', `${START} Older.`, START, {}, 1000)
    b.aside('newer', `${START} Newer.`, START, {}, 2000)
    await b.settle()
    expect(await b.text()).toBe(`${START} Newer.`)
    expect(await b.kept()).toEqual([`${START} Older.`])
    expect(unsaved.all()).toEqual([])
  })

  it('carry their titles: a chapter title typed with them is stored, and one typed over another is kept with its words', async () => {
    const b = await book()
    b.aside('a', START, START, { title: 'One, renamed', titles: { title: 'One, renamed' }, from: [{ print: printOf(START), title: 'One' }] })
    await b.settle()
    expect((await b.titles())[0]).toBe('One, renamed')
    b.aside('b', START, START, { title: 'One, late', titles: { title: 'One, late' }, from: [{ print: printOf(START), title: 'One' }] })
    await b.settle()
    expect((await b.titles())[0]).toBe('One, renamed')
    expect((await momentsOf(b.deps, b.piece.id, b.first)).filter((m) => m.kept).map((m) => m.title)).toEqual(['One, late'])
    expect(unsaved.all()).toEqual([])
  })

  it('stay, and the library says so, while storage refuses; once it works again they are settled', async () => {
    const b = await book()
    b.aside('a', `${START} Typed.`, START)
    expect(unsaved.all().map(unsaved.said)).toEqual([false])
    b.refuse(true)
    await b.settle()
    expect(unsaved.all().map((u) => [u.markdown, unsaved.said(u)])).toEqual([[`${START} Typed.`, true]])
    b.refuse(false)
    await b.settle()
    expect(await b.text()).toBe(`${START} Typed.`)
    expect(unsaved.all()).toEqual([])
  })

  it('stay, and the library says so after 5 seconds, when settling them is stuck; it still lands, and then says nothing', async () => {
    vi.useFakeTimers()
    try {
      const b = await book()
      b.aside('a', `${START} Typed.`, START)
      let go = (): void => {}
      const stuck = new Promise<void>((done) => {
        go = done
      })
      const store: Store = { transaction: (fn) => stuck.then(() => b.deps.store.transaction(fn)) }
      const settling = settleAside({ deps: { ...b.deps, store }, lock: free })
      await vi.advanceTimersByTimeAsync(4900)
      expect(unsaved.all().map(unsaved.said)).toEqual([false])
      await vi.advanceTimersByTimeAsync(200)
      expect(unsaved.all().map(unsaved.said)).toEqual([true])
      await settling
      go()
      await vi.advanceTimersByTimeAsync(100)
      expect(await b.text()).toBe(`${START} Typed.`)
      expect(unsaved.all()).toEqual([])
    } finally {
      vi.useRealTimers()
    }
  })

  it('are left alone while another window holds their piece, or while their page is open in this one', async () => {
    const b = await book()
    b.aside('a', `${START} Typed.`, START)
    await b.settle(heldElsewhere)
    expect(await b.text()).toBe(START)
    unsaved.opened('a')
    await b.settle()
    expect(await b.text()).toBe(START)
    expect(unsaved.all()).toHaveLength(1)
    unsaved.closed('a')
    await b.settle()
    expect(await b.text()).toBe(`${START} Typed.`)
  })

  it('an entry that cannot be read stays where it is, and hides no other', async () => {
    const b = await book()
    // Whichever is read first.
    localStorage.setItem('elbowpatch.unsaved.broken', '{"piece":')
    b.aside('a', `${START} Typed.`, START)
    localStorage.setItem('elbowpatch.unsaved.zz', 'null')
    await b.settle()
    expect(await b.text()).toBe(`${START} Typed.`)
    expect(localStorage.getItem('elbowpatch.unsaved.broken')).toBe('{"piece":')
    expect(localStorage.getItem('elbowpatch.unsaved.zz')).toBe('null')
    localStorage.removeItem('elbowpatch.unsaved.broken')
    localStorage.removeItem('elbowpatch.unsaved.zz')
  })

  it('an entry that went while settling waited for storage is not settled from the copy read before (F3)', async () => {
    for (const then of ['the writer went back to the earlier text', 'the page wrote on'] as const) {
      const b = await book()
      b.aside('a', `${START} Typed.`, START)
      // Settling has read what waits, and its transaction waits its turn.
      let go = (): void => {}
      const waits = new Promise<void>((done) => {
        go = done
      })
      const slow: Store = { transaction: (fn) => waits.then(() => b.deps.store.transaction(fn)) }
      const settling = settleAside({ deps: { ...b.deps, store: slow }, lock: free })
      await new Promise((r) => setTimeout(r, 5))
      // Meanwhile the page's own save lands, and its entry goes with it. Then it stores other words.
      await write(b.deps, b.piece, b.first, `${START} Typed.`)
      const [mine] = unsaved.all()
      expect(unsaved.settled(mine!)).toBe(true)
      const since = then === 'the page wrote on' ? `${START} Typed. And on.` : START
      await write(b.deps, b.piece, b.first, since)
      go()
      await settling
      expect(await b.text(), then).toBe(since)
      expect(await b.kept(), then).toEqual([])
    }
  })

  it('an entry its page wrote again meanwhile is not removed with the older words', async () => {
    const b = await book()
    b.aside('a', `${START} Typed.`, START)
    const [read] = unsaved.all()
    b.aside('a', `${START} Typed. And on.`, START)
    expect(unsaved.settled(read!)).toBe(false)
    expect(unsaved.all().map((u) => u.markdown)).toEqual([`${START} Typed. And on.`])
  })
})

describe('words put aside for a chapter that has left the book (0020)', () => {
  /** The third chapter is removed. `draft` still lists it, as the draft of its page does after every save (#173). */
  async function removed() {
    const b = await book()
    const third = b.ids[2]!
    const draft = b.piece
    // It had a title once, which an outline still gives it.
    await renameSection(b.deps, draft, third, 'Had')
    await takeMoment(b.deps, draft.id)
    await renameSection(b.deps, draft, third, '')
    expect(await removeChapter(b.deps, b.piece.id, { sectionId: third, held: [] })).toBeDefined()
    expect(await b.chapters()).not.toContain(third)
    const aside = (page: string, words: string, from: string | null, more: Partial<PutAside> = {}): void =>
      b.aside(page, words, from, { piece: draft, sectionId: third, ...more })
    const leftBefore = (words: string, more: Partial<PutAside> = {}, at?: number): void =>
      leftByVersionBefore({ piece: draft, sectionId: third, markdown: words, ...more }, at)
    return { ...b, third, draft, aside, leftBefore }
  }

  it('something new brings it back where it stood, at launch and later, and what brought it back is kept', async () => {
    const b = await removed()
    b.aside('a', 'Typed as it was removed.', '')
    await b.settle()
    expect(await b.chapters()).toEqual(b.ids)
    expect(await b.text(b.third)).toBe('Typed as it was removed.')
    expect(await b.kept(b.third)).toEqual(['Typed as it was removed.'])
    expect(unsaved.all()).toEqual([])
  })

  it('the same words bring it back once: removed again, they are nothing new, also after thinning', async () => {
    const b = await removed()
    b.aside('a', 'Typed as it was removed.', '')
    await b.settle()
    await write(b.deps, b.draft, b.third, '')
    expect(await removeChapter(b.deps, b.piece.id, { sectionId: b.third, held: [] })).toBeDefined()
    b.later(800 * DAY)
    await thin(b.deps)
    const before = await b.dump()
    b.aside('b', 'Typed as it was removed.', '')
    await b.settle()
    expect(await b.dump()).toBe(before)
    expect(unsaved.all()).toEqual([])
    // Different words are new.
    b.aside('c', 'Other words.', '')
    await b.settle()
    expect(await b.chapters()).toEqual(b.ids)
    expect(await b.text(b.third)).toBe('Other words.')
  })

  it('nothing new, and nothing of it is written: an emptied page, words it read, a title it has had', async () => {
    const b = await removed()
    const before = await b.dump()
    b.aside('a', ' ', '')
    b.aside('b', 'Only read.', 'Only read.')
    b.aside('c', '', '', { title: 'Had', titles: { title: 'Had' }, from: [{ print: printOf(''), title: '' }] })
    await b.settle()
    expect(await b.dump()).toBe(before)
    expect(unsaved.all()).toEqual([])
  })

  it('a new title alone brings it back, with the words its page held', async () => {
    const b = await removed()
    b.aside('a', '', '', { title: 'Three', titles: { title: 'Three' }, from: [{ print: printOf(''), title: '' }] })
    await b.settle()
    expect(await b.titles()).toEqual(['One', 'Two', 'Three'])
  })

  it('an entry from the version before goes the same way: new words bring it back once, and nothing else does', async () => {
    const b = await removed()
    const before = await b.dump()
    // Older or newer than what is stored: for a chapter that left, the date is never asked.
    b.leftBefore('', {}, Date.now() + 400 * DAY)
    await b.settle()
    b.leftBefore('', { title: 'Had' }, 1)
    await b.settle()
    expect(await b.dump()).toBe(before)
    expect(unsaved.all()).toEqual([])

    b.leftBefore('Left by the version before.', {}, 1)
    await b.settle()
    expect(await b.chapters()).toEqual(b.ids)
    expect(await b.text(b.third)).toBe('Left by the version before.')
    expect(await b.kept(b.third)).toEqual(['Left by the version before.'])

    await write(b.deps, b.draft, b.third, '')
    expect(await removeChapter(b.deps, b.piece.id, { sectionId: b.third, held: [] })).toBeDefined()
    b.leftBefore('Left by the version before.', {}, Date.now() + 400 * DAY)
    await b.settle()
    expect(await b.chapters()).not.toContain(b.third)
    expect(unsaved.all()).toEqual([])
  })

  it('a draft that lists it never brings it back by that', async () => {
    const b = await removed()
    expect(b.draft.sections.map((c) => c.sectionId)).toContain(b.third)
    b.aside('a', '', '')
    await b.settle()
    expect(await b.chapters()).not.toContain(b.third)
  })
})

describe('an entry whose draft could not be stored safely (F2)', () => {
  const full = (id: string, sectionId: string) => ({
    id,
    kind: 'book',
    lang: 'en',
    createdAt: 1,
    updatedAt: 1,
    title: 'A book',
    outlineId: null,
    sections: [{ sectionId, title: '' }],
  })
  /** Each as someone else left it, for a piece and a section storage has never had. */
  const odd: [string, (sectionId: string) => unknown][] = [
    ['with no title', (id) => ({ ...full('odd', id), title: undefined })],
    ['that does not list the section', (id) => ({ ...full('odd', id), sections: [{ sectionId: 'another', title: '' }] })],
    ['with no chapters', (id) => ({ ...full('odd', id), sections: undefined })],
    ['of no kind', (id) => ({ ...full('odd', id), kind: undefined })],
    ['that is no piece', () => 'odd'],
  ]

  it.each(odd)('a draft %s: it stays where it is, nothing of it is stored, the library says so, and Save a copy gives its words', async (_, draft) => {
    const b = await book()
    const everything = () => b.deps.store.transaction(async (tx) => JSON.stringify([(await tx.pieces()).map((p) => p.id), await tx.working('never stored')]))
    const before = await everything()
    const raw = JSON.stringify({
      piece: draft('never stored'),
      pieceId: 'odd',
      sectionId: 'never stored',
      name: 'Odd.md',
      markdown: 'Words of an odd entry.',
      title: null,
      at: 5,
    })
    localStorage.setItem('elbowpatch.unsaved.never stored', raw)
    b.aside('a', `${START} Typed.`, START)

    await b.settle()
    await b.settle()

    expect(await everything()).toBe(before)
    expect(localStorage.getItem('elbowpatch.unsaved.never stored')).toBe(raw)
    // It hides no other, and stops none.
    expect(await b.text()).toBe(`${START} Typed.`)
    const [waits] = unsaved.all()
    expect(unsaved.all()).toHaveLength(1)
    expect(unsaved.said(waits!)).toBe(true)
    expect(copyOf(waits!)).toEqual({ name: 'Odd.md', text: 'Words of an odd entry.\n' })
    // No page starts from it either.
    expect(startsFrom({ piece: b.piece, sectionId: 'never stored', content: '', updatedAt: 0 }, new Set())).toBeUndefined()
    localStorage.removeItem('elbowpatch.unsaved.never stored')
  })

  it('stops no removal: Contents still offers to take out the empty chapter it waits for (F8)', async () => {
    const b = await book()
    const third = b.ids[2]!
    localStorage.setItem(`elbowpatch.unsaved.${third}`, JSON.stringify({ sectionId: third, markdown: 'Words of an odd entry.', at: 5 }))
    b.aside('a', 'Words that will be stored.', '', { sectionId: b.ids[1]! })
    expect([...heldFor(unsaved.all())]).toEqual([b.ids[1]])
    expect(await removeSettled(b.deps, b.piece.id, third, async () => {})).toBeDefined()
    localStorage.removeItem(`elbowpatch.unsaved.${third}`)
  })

  it('is known for odd as soon as it is put aside, whoever puts it (F11)', async () => {
    const b = await book()
    b.aside('a', 'Words.', '', { piece: { ...b.piece, sections: [] } })
    expect(unsaved.all().map((u) => u.odd)).toEqual([true])
  })

  it('a draft that lists the section, for a piece never stored, is stored as before', async () => {
    const b = await book()
    leftByVersionBefore({ piece: full('new', 'its chapter') as unknown as Piece, sectionId: 'its chapter', markdown: 'First words.' }, 5)
    await b.settle()
    expect((await openPiece(b.deps, 'new'))!.sections.map((c) => c.content)).toEqual(['First words.'])
    expect(unsaved.all()).toEqual([])
  })
})

describe('a page that opens, with words put aside for its section', () => {
  const opening = async (b: Awaited<ReturnType<typeof book>>, elsewhere: string[] = []) =>
    startsFrom({ piece: b.piece, sectionId: b.first, content: await b.text(), updatedAt: 1_000_000 }, new Set(elsewhere))?.markdown

  it('starts from the newest written from what is stored, and from none written from anything else', async () => {
    const b = await book()
    b.aside('stale', 'Written from something else.', 'Something else.', {}, 3000)
    expect(await opening(b)).toBeUndefined()
    b.aside('older', `${START} Older.`, START, {}, 1000)
    b.aside('newer', `${START} Newer.`, START, {}, 2000)
    expect(await opening(b)).toBe(`${START} Newer.`)
  })

  it('never starts from those of a page still open in another window', async () => {
    const b = await book()
    b.aside('there', `${START} Typed there.`, START)
    expect(await opening(b, ['there'])).toBeUndefined()
    expect(await opening(b)).toBe(`${START} Typed there.`)
  })
})

describe('removing a chapter, with words put aside for it (0020)', () => {
  const pages = async () => {
    const b = await book()
    const third = b.ids[2]!
    const aside = (page: string, words: string, more: Partial<PutAside> = {}): void => b.aside(page, words, '', { sectionId: third, ...more })
    const remove = () => removeSettled(b.deps, b.piece.id, third, (only) => settleAside({ deps: b.deps, lock: free, holds: () => true }, only))
    return { ...b, third, aside, remove }
  }

  it('looks at what every page has put aside for it: words from any of them are settled into it, and it stays', async () => {
    const b = await pages()
    b.aside('one page', '')
    b.aside('another, in another window', 'Words not stored yet.')
    expect(await b.remove()).toBeUndefined()
    expect(await b.chapters()).toEqual(b.ids)
    expect(await b.text(b.third)).toBe('Words not stored yet.')
  })

  it('or kept beside it, being written from something else: it stays then too, for no page has said so yet (F27)', async () => {
    const b = await pages()
    b.aside('another', 'Written from something else.', { from: [{ print: printOf('Something else.') }] })
    expect(await b.remove()).toBeUndefined()
    // Asked for again, it is no other: nobody has seen the line.
    expect(await b.remove()).toBeUndefined()
    expect(await b.chapters()).toEqual(b.ids)
    expect([...heldFor(unsaved.all(), toSay.all())]).toEqual([b.third])
  })

  it('while what is put aside cannot be settled and is not blank, it stays, and nothing put aside is dropped', async () => {
    const b = await pages()
    b.aside('one page', '')
    b.aside('another', '', { title: 'A title not stored yet', titles: { title: 'A title not stored yet' } })
    // Another page of the chapter is still open here: its words are its own to settle.
    unsaved.opened('another')
    expect(await b.remove()).toBeUndefined()
    expect(await b.chapters()).toEqual(b.ids)
    expect(unsaved.of(b.third).map((u) => u.page)).toEqual(['another'])
    unsaved.closed('another')
  })

  it('with nothing but blank words put aside, it leaves; words that arrive for it meanwhile still bring it back', async () => {
    const b = await pages()
    b.aside('one page', ' ')
    unsaved.opened('still open')
    b.aside('still open', '')
    expect(await b.remove()).toBeDefined()
    expect(await b.chapters()).not.toContain(b.third)
    // The entry of the page still open was not dropped by the removal, and that page typed meanwhile.
    expect(unsaved.of(b.third).map((u) => u.page)).toEqual(['still open'])
    b.aside('still open', 'Typed as it was removed.')
    unsaved.closed('still open')
    await b.settle()
    expect(await b.chapters()).toEqual(b.ids)
    expect(await b.text(b.third)).toBe('Typed as it was removed.')
    expect(unsaved.all()).toEqual([])
  })
})

describe('words put aside by the version before', () => {
  it('newer than what is stored, they become the text, and what was stored is a kept moment', async () => {
    const b = await book()
    await write(b.deps, b.piece, b.first, `${START} Stored.`)
    leftByVersionBefore({ piece: b.piece, sectionId: b.first, markdown: `${START} Left later.` }, 1_000_000 + 400 * DAY)
    await b.settle()
    expect(await b.text()).toBe(`${START} Left later.`)
    expect(await b.kept()).toEqual([`${START} Stored.`])
    expect(unsaved.all()).toEqual([])
  })

  it('older than what is stored, the text stays, and they are a kept moment', async () => {
    const b = await book()
    leftByVersionBefore({ piece: b.piece, sectionId: b.first, markdown: `${START} Left earlier.` }, 1)
    await b.settle()
    expect(await b.text()).toBe(START)
    expect(await b.kept()).toEqual([`${START} Left earlier.`])
    expect(unsaved.all()).toEqual([])
  })

  it('the same as what is stored, they go, and nothing is written', async () => {
    const b = await book()
    const before = await b.dump()
    leftByVersionBefore({ piece: b.piece, sectionId: b.first, markdown: START }, Date.now() + DAY)
    await b.settle()
    expect(await b.dump()).toBe(before)
    expect(unsaved.all()).toEqual([])
  })

  it('a chapter never stored comes back by its title alone, where its draft has it', async () => {
    const b = await book()
    const added = withChapter(b.deps, b.piece, b.first)
    leftByVersionBefore({ piece: added.piece, sectionId: added.sectionId, markdown: '', title: 'Kept title' }, 1)
    await b.settle()
    expect(await b.titles()).toEqual(['One', 'Kept title', 'Two', ''])
    expect(unsaved.all()).toEqual([])
  })

  it('a name whose entry does not say what it was written from, and is newer than what is stored, is stored, whatever name is there, as that version did', async () => {
    const b = await book()
    await rename(b.deps, b.piece, 'Stored by the page unrecorded')
    leftByVersionBefore({ piece: b.piece, sectionId: b.first, markdown: `${START} Left.`, bookTitle: 'Newer' }, Date.now() + DAY)
    await b.settle()
    expect((await storedPiece(b.deps, b.piece.id))?.title).toBe('Newer')
    // And one of a version since, which says it of the words alone.
    b.aside('a', `${START} Left. And on.`, `${START} Left.`, { bookTitle: 'Newest' })
    await b.settle()
    expect((await storedPiece(b.deps, b.piece.id))?.title).toBe('Newest')
    expect(unsaved.all()).toEqual([])
  })

  describe('overtaken: no newer than what is stored, as a refused save leaves them when a later one lands (F1)', () => {
    it.each(['same words', 'older words'])(
      'a book’s name, a chapter’s title and a subtitle left with the %s are not stored over the newer ones',
      async (which) => {
        const b = await book()
        // The save of "The har" was refused; the writer typed on, and the next save stored all of this.
        await write(b.deps, b.piece, b.first, `${START} Typed on.`)
        await rename(b.deps, b.piece, 'The harbour in winter')
        await renameSection(b.deps, b.piece, b.first, 'One, in full')
        await setSubtitle(b.deps, b.piece, 'A year by the sea')
        const markdown = which === 'same words' ? `${START} Typed on.` : `${START} Typ`
        leftByVersionBefore({ piece: b.piece, sectionId: b.first, markdown, title: 'One, in', bookTitle: 'The har', subtitle: 'A year' }, 1)
        await b.settle()
        const stored = (await storedPiece(b.deps, b.piece.id))!
        expect([stored.title, stored.sections[0]!.title, stored.subtitle]).toEqual(['The harbour in winter', 'One, in full', 'A year by the sea'])
        expect(await b.text()).toBe(`${START} Typed on.`)
        expect(unsaved.all()).toEqual([])
      },
    )

    it('with the same words stored before them, and the name, the title and the subtitle stored after: none comes back, as that version had it (the update, tried in a browser)', async () => {
      const b = await book()
      // The words were stored; then a save of the titles was refused and left this; then the writer typed the titles on, and those were stored.
      const at = 1_060_000 + 1000
      leftByVersionBefore({ piece: b.piece, sectionId: b.first, markdown: START, title: 'One, in', bookTitle: 'The har', subtitle: 'A year' }, at)
      b.later(2000)
      await rename(b.deps, b.piece, 'The harbour in winter')
      await renameSection(b.deps, b.piece, b.first, 'One, in full')
      await setSubtitle(b.deps, b.piece, 'A year by the sea')
      await b.settle()
      const stored = (await storedPiece(b.deps, b.piece.id))!
      expect([stored.title, stored.sections[0]!.title, stored.subtitle]).toEqual(['The harbour in winter', 'One, in full', 'A year by the sea'])
      expect(await b.text()).toBe(START)
      expect(unsaved.all()).toEqual([])
    })

    it('newer words left with an older name: the words are the text, and the name, the title and the subtitle stored since stay', async () => {
      const b = await book()
      const at = 1_060_000 + 1000
      leftByVersionBefore({ piece: b.piece, sectionId: b.first, markdown: `${START} Left.`, title: 'One, in', bookTitle: 'The har', subtitle: 'A year' }, at)
      b.later(2000)
      await rename(b.deps, b.piece, 'The harbour in winter')
      await renameSection(b.deps, b.piece, b.first, 'One, in full')
      await setSubtitle(b.deps, b.piece, 'A year by the sea')
      await b.settle()
      const stored = (await storedPiece(b.deps, b.piece.id))!
      expect([stored.title, stored.sections[0]!.title, stored.subtitle]).toEqual(['The harbour in winter', 'One, in full', 'A year by the sea'])
      expect(await b.text()).toBe(`${START} Left.`)
      expect(await b.kept()).toEqual([START])
      expect(unsaved.all()).toEqual([])
    })

    it('the words overtaken too are kept under the titles they stood with, and the stored titles stay (N1)', async () => {
      const b = await book()
      await renameSection(b.deps, b.piece, b.first, 'One, in full')
      leftByVersionBefore({ piece: b.piece, sectionId: b.first, markdown: `${START} Older.`, title: 'One, in' }, 1)
      await b.settle()
      expect((await b.titles())[0]).toBe('One, in full')
      expect(await b.text()).toBe(START)
      expect((await momentsOf(b.deps, b.piece.id, b.first)).filter((m) => m.kept).map((m) => [m.content, m.title])).toEqual([[`${START} Older.`, 'One, in']])
    })

    it.each(['essay', 'journal'] as const)('the name of an %s is not stored over the newer one', async (kind) => {
      let n = 0
      const deps = { store: memoryStore(), clock: { now: () => 1_000_000 }, ids: { next: () => `id${++n}` } }
      const draft = newPiece(deps, kind, 'en')
      const sectionId = kind === 'essay' ? draft.sections[0]!.sectionId : 'day'
      const piece = kind === 'essay' ? draft : { ...draft, sections: [{ sectionId, title: '2026-12-27' }] }
      await write(deps, piece, sectionId, 'Salt on the windows.')
      await rename(deps, piece, 'The harbour in winter')
      const old = kind === 'essay' ? { title: 'The har' } : { bookTitle: 'The har' }
      leftByVersionBefore({ piece, sectionId, markdown: 'Salt on the win', ...old }, 1)
      await settleAside({ deps, lock: free })
      expect((await storedPiece(deps, piece.id))?.title).toBe('The harbour in winter')
      expect(unsaved.all()).toEqual([])
      // Newer than what is stored, its name is stored with its words, as before.
      leftByVersionBefore(
        { piece, sectionId, markdown: 'Salt on the windows. And on.', ...(kind === 'essay' ? { title: 'Newer' } : { bookTitle: 'Newer' }) },
        2_000_000,
      )
      await settleAside({ deps, lock: free })
      expect((await storedPiece(deps, piece.id))?.title).toBe('Newer')
    })
  })

  describe('several for one piece, none overtaken by a save: settling one never makes another look overtaken (F3)', () => {
    /** Left while storage refused: the name, the first chapter's title and the subtitle with chapter one, then chapter two. A long while later, the launch. */
    const two = async () => {
      const b = await book()
      const [one, second] = b.ids as [string, string]
      const chapterOne = (more: Partial<PutAside> = {}, at = 1_100_000): void =>
        leftByVersionBefore(
          { piece: b.piece, sectionId: one, markdown: `${START} Left.`, title: 'One, renamed', bookTitle: 'The harbour', subtitle: 'A year', ...more },
          at,
        )
      b.later(1_000_000)
      const stored = async () => {
        const piece = (await storedPiece(b.deps, b.piece.id))!
        return [piece.title, piece.sections[0]!.title, piece.sections[1]!.title, piece.subtitle, await b.text(one), await b.text(second)]
      }
      const chapterTwo = (at: number): void =>
        leftByVersionBefore(
          { piece: b.piece, sectionId: second, markdown: 'The ferry at seven. Left.', bookTitle: 'From chapter two', subtitle: 'Of chapter two' },
          at,
        )
      /** Storage refuses one of the transactions asked of it, counted from the first. */
      const refusing = (nth: number): typeof b.deps => {
        let asked = 0
        const store: Store = {
          transaction: (fn) => (++asked === nth ? Promise.reject(new DOMException('The disk is full.', 'QuotaExceededError')) : b.deps.store.transaction(fn)),
        }
        return { ...b.deps, store }
      }
      return { ...b, one, second, chapterOne, chapterTwo, refusing, stored }
    }

    it('two the version before left: the older keeps its name, its title and its subtitle', async () => {
      const b = await two()
      b.chapterOne()
      leftByVersionBefore({ piece: b.piece, sectionId: b.second, markdown: 'The ferry at seven. Left.', title: 'Two, renamed' }, 1_200_000)
      await b.settle()
      expect(await b.stored()).toEqual(['The harbour', 'One, renamed', 'Two, renamed', 'A year', `${START} Left.`, 'The ferry at seven. Left.'])
      expect(unsaved.all()).toEqual([])
    })

    it('each is stored with its own date, so the piece stands where the newest was left, and its day in the library is that one', async () => {
      const b = await two()
      b.chapterOne()
      leftByVersionBefore({ piece: b.piece, sectionId: b.second, markdown: 'The ferry at seven. Left.', title: 'Two, renamed' }, 1_200_000)
      await b.settle()
      expect((await storedPiece(b.deps, b.piece.id))!.updatedAt).toBe(1_200_000)
      const texts = await b.deps.store.transaction((tx) => Promise.all([tx.working(b.one), tx.working(b.second)]))
      expect(texts.map((w) => w?.updatedAt)).toEqual([1_100_000, 1_200_000])
    })

    it('overtaken, with words newer than its chapter’s: the dates never move back, and the piece’s moves on, so the library reads it again', async () => {
      const b = await two()
      b.chapterOne()
      await renameSection(b.deps, b.piece, b.second, 'Two, since')
      const before = (await storedPiece(b.deps, b.piece.id))!.updatedAt
      expect(before).toBeGreaterThan(1_100_000)
      await b.settle()
      expect((await storedPiece(b.deps, b.piece.id))!.updatedAt).toBe(before + 1)
      expect(await b.text(b.one)).toBe(`${START} Left.`)
    })

    it.each([
      ['chapter one’s is the newer', 1_300_000],
      ['chapter two’s is the newer', 1_100_000],
    ])('two with different names and subtitles, %s: the newer ones are the piece’s (F5)', async (_, at) => {
      const b = await two()
      b.chapterOne({ bookTitle: 'From chapter one', subtitle: 'Of chapter one' }, at)
      b.chapterTwo(1_200_000)
      await b.settle()
      const piece = (await storedPiece(b.deps, b.piece.id))!
      expect([piece.title, piece.subtitle]).toEqual(at > 1_200_000 ? ['From chapter one', 'Of chapter one'] : ['From chapter two', 'Of chapter two'])
      expect(unsaved.all()).toEqual([])
    })

    it('two with different names, the newer refused and settled a round later: its name is the piece’s all the same (F5)', async () => {
      const b = await two()
      b.chapterOne({}, 1_100_000)
      b.chapterTwo(1_200_000)
      await settleAside({ deps: b.refusing(2), lock: free })
      expect((await b.stored()).slice(0, 4)).toEqual(['The harbour', 'One, renamed', 'Two', 'A year'])
      expect(unsaved.all().map((u) => u.sectionId)).toEqual([b.second])
      await b.settle()
      expect(await b.stored()).toEqual(['From chapter two', 'One, renamed', 'Two', 'Of chapter two', `${START} Left.`, 'The ferry at seven. Left.'])
      expect(unsaved.all()).toEqual([])
    })

    it.each([
      ['the newer one’s', 'second'],
      ['the older one’s', 'one'],
    ] as const)('a round for one section alone, %s: none loses its name, its title or its subtitle (F5)', async (_, which) => {
      const b = await two()
      b.chapterOne()
      leftByVersionBefore({ piece: b.piece, sectionId: b.second, markdown: 'The ferry at seven. Left.', title: 'Two, renamed' }, 1_200_000)
      await settleAside({ deps: b.deps, lock: free }, [b[which]])
      // The older one goes with the newer, before it: left behind, it would look overtaken.
      expect(unsaved.all().map((u) => u.sectionId)).toEqual(which === 'second' ? [] : [b.second])
      await b.settle()
      expect(await b.stored()).toEqual(['The harbour', 'One, renamed', 'Two, renamed', 'A year', `${START} Left.`, 'The ferry at seven. Left.'])
    })

    it('one old and one of this version, each with a name: this version’s, the newer, is the piece’s', async () => {
      const b = await two()
      b.chapterOne({ title: null, subtitle: null })
      b.aside('p', 'The ferry at seven. Typed.', 'The ferry at seven.', { sectionId: b.second, bookTitle: 'Typed since', nameFrom: [''] }, 1_200_000)
      await b.settle()
      expect(await b.stored()).toEqual(['Typed since', 'One', 'Two', undefined, `${START} Left.`, 'The ferry at seven. Typed.'])
      expect(unsaved.all()).toEqual([])
    })

    describe('a save that lands for the piece before one is settled overtakes it: its words are stored, and its name, title and subtitle are not (0010, Known limits)', () => {
      it('the older refused, and the newer settled in the same round', async () => {
        const b = await two()
        b.chapterOne()
        leftByVersionBefore({ piece: b.piece, sectionId: b.second, markdown: 'The ferry at seven. Left.', title: 'Two, renamed' }, 1_200_000)
        await settleAside({ deps: b.refusing(1), lock: free })
        expect(unsaved.all().map((u) => u.sectionId)).toEqual([b.one])
        await b.settle()
        expect(await b.stored()).toEqual(['', 'One', 'Two, renamed', undefined, `${START} Left.`, 'The ferry at seven. Left.'])
        expect(unsaved.all()).toEqual([])
      })

      it('one of this version, settled first', async () => {
        const b = await two()
        b.chapterOne()
        b.aside('p', 'The ferry at seven. Typed.', 'The ferry at seven.', { sectionId: b.second }, 1_200_000)
        await b.settle()
        expect(await b.stored()).toEqual(['', 'One', 'Two', undefined, `${START} Left.`, 'The ferry at seven. Typed.'])
      })
    })

    describe('two for one day of a journal never stored, which that version gave a new id each time it opened (F4)', () => {
      const days = async (first: string) => {
        let n = 0
        const deps = { store: memoryStore(), clock: { now: () => 5_000_000 }, ids: { next: () => `id${++n}` } }
        const draft = newPiece(deps, 'journal', 'en')
        const day = (sectionId: string): Piece => ({ ...draft, sections: [{ sectionId, title: '2026-12-27' }] })
        leftByVersionBefore({ piece: day('a'), sectionId: 'a', markdown: first, bookTitle: 'Harbour days', subtitle: 'A winter' }, 1_100_000)
        leftByVersionBefore({ piece: day('b'), sectionId: 'b', markdown: 'Salt on the windows. And on.' }, 1_200_000)
        const stored = async () => {
          const piece = (await storedPiece(deps, draft.id))!
          const [only, ...more] = piece.sections
          const text = (await deps.store.transaction((tx) => tx.working(only!.sectionId)))?.content
          const kept = (await momentsOf(deps, piece.id, only!.sectionId)).filter((m) => m.kept).map((m) => m.content)
          return [piece.title, piece.subtitle, only!.title, more.length, text, kept]
        }
        return { deps, stored }
      }

      it('a name typed on the day, then words typed after coming back to it: the name stays, and the words are the day’s', async () => {
        const j = await days('')
        await settleAside({ deps: j.deps, lock: free })
        expect(await j.stored()).toEqual(['Harbour days', 'A winter', '2026-12-27', 0, 'Salt on the windows. And on.', []])
        expect(unsaved.all()).toEqual([])
      })

      it('words left both times: the newer are the day’s, the older a kept moment, and the name stays', async () => {
        const j = await days('Salt on the windows.')
        await settleAside({ deps: j.deps, lock: free })
        expect(await j.stored()).toEqual(['Harbour days', 'A winter', '2026-12-27', 0, 'Salt on the windows. And on.', ['Salt on the windows.']])
        expect(unsaved.all()).toEqual([])
      })
    })
  })

  it('a title, a name and a subtitle left with the words are stored with them', async () => {
    const b = await book()
    leftByVersionBefore(
      { piece: b.piece, sectionId: b.first, markdown: `${START} Left.`, title: 'One, renamed', bookTitle: 'The harbour', subtitle: 'A year by the sea' },
      Date.now() + DAY,
    )
    await b.settle()
    const stored = (await openPiece(b.deps, b.piece.id))!.piece as Piece
    expect(stored).toMatchObject({ title: 'The harbour', subtitle: 'A year by the sea' })
    expect(stored.sections[0]!.title).toBe('One, renamed')
    expect(await b.text()).toBe(`${START} Left.`)
  })

  it('are said in the library until they are settled, as that version said them', async () => {
    const b = await book()
    leftByVersionBefore({ piece: b.piece, sectionId: b.first, markdown: `${START} Left.` }, 1)
    expect(unsaved.all().map(unsaved.said)).toEqual([true])
  })
})

describe('a round that tries again', () => {
  it('has the library read again when it stored something, also when that took longer than the round waits (F10)', async () => {
    vi.useFakeTimers()
    try {
      const b = await book()
      b.aside('a', `${START} Typed.`, START)
      let go = (): void => {}
      const waits = new Promise<void>((done) => {
        go = done
      })
      const slow: Store = { transaction: (fn) => waits.then(() => b.deps.store.transaction(fn)) }
      let read = 0
      const round = settleRound({ deps: { ...b.deps, store: slow }, lock: free }, () => void read++)
      await vi.advanceTimersByTimeAsync(6000)
      await round
      expect(read).toBe(0)
      go()
      await vi.advanceTimersByTimeAsync(100)
      expect(await b.text()).toBe(`${START} Typed.`)
      expect(read).toBe(1)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('a journal never stored, opened on a day (F9)', () => {
  it('is the day words already wait for, and starts from them, never a second day of that date', async () => {
    let n = 0
    const deps = { store: memoryStore(), clock: { now: () => 1 }, ids: { next: () => `day${++n}` } }
    const journal = newPiece(deps, 'journal', 'en')
    const first = await openUnstored(deps, journal, '2026-12-27')
    expect(first.content).toBe('')
    unsaved.put('a', {
      piece: first.piece,
      pieceId: journal.id,
      sectionId: first.sectionId,
      name: 'x.md',
      markdown: 'Written today.',
      title: null,
      titles: {},
      from: [{ print: printOf('') }],
      refused: true,
    })
    // Another day, and back.
    const other = await openUnstored(deps, first.piece, '2026-12-26')
    expect(other.sectionId).not.toBe(first.sectionId)
    expect(other.aside).toBeUndefined()
    const again = await openUnstored(deps, other.piece, '2026-12-27')
    expect(again.sectionId).toBe(first.sectionId)
    expect(again.aside?.markdown).toBe('Written today.')
    expect(again.piece.sections).toEqual([{ sectionId: first.sectionId, title: '2026-12-27' }])
  })

  it('a book’s chapter never stored starts from the words that wait for it, as a day does (F14)', async () => {
    let n = 0
    const deps = { store: memoryStore(), clock: { now: () => 1 }, ids: { next: () => `id${++n}` } }
    const draft = newPiece(deps, 'book', 'en')
    const first = draft.sections[0]!.sectionId
    unsaved.put('a', {
      piece: draft,
      pieceId: draft.id,
      sectionId: first,
      name: 'x.md',
      markdown: 'Chapter one.',
      title: 'One',
      titles: { title: 'One' },
      from: [{ print: printOf(''), title: '' }],
      refused: true,
    })
    const opened = await openUnstored(deps, withChapter(deps, draft).piece, first)
    expect(opened).toMatchObject({ sectionId: first, content: '', aside: { markdown: 'Chapter one.', title: 'One' } })
  })

  it('a book never stored keeps its first chapter', async () => {
    let n = 0
    const deps = { store: memoryStore(), clock: { now: () => 1 }, ids: { next: () => `id${++n}` } }
    const draft = withChapter(deps, newPiece(deps, 'book', 'en')).piece
    const opened = await openUnstored(deps, draft, draft.sections[1]!.sectionId)
    expect(opened.piece.sections).toEqual(draft.sections.slice(0, 1))
    expect(opened.aside).toBeUndefined()
  })
})

describe('what a page has to say of words settled', () => {
  const says = () => toSay.all().map((t) => t.what)
  const late = `${START} Typed.`

  it('those a save kept, in a window that died before it could say so', async () => {
    const b = await book()
    await write(b.deps, b.piece, b.first, `${START} Written since.`)
    b.aside('a', late, START)
    await savePage(b.deps, { draft: b.piece, sectionId: b.first, holds: { words: late }, from: [{ words: START }], open: () => false })
    await b.settle()
    expect(await b.kept()).toEqual([late])
    expect(says()).toEqual(['kept'])
  })

  it('those kept here, though their entry went before this window heard of it', async () => {
    const b = await book()
    await write(b.deps, b.piece, b.first, `${START} Written since.`)
    b.aside('a', late, START)
    const [entry] = unsaved.all()
    // Another window's save finds them kept, and takes the entry away.
    const store: Store = {
      async transaction(fn) {
        const done = await b.deps.store.transaction(fn)
        unsaved.settled(entry!)
        return done
      },
    }
    await settleAside({ deps: { ...b.deps, store }, lock: free })
    expect(await b.kept()).toEqual([late])
    expect(says()).toEqual(['kept'])
  })
})
