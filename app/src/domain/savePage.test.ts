import { describe, expect, it } from 'vitest'
import { memoryStore } from '../adapters/memory-store'
import { exportAll } from './archive'
import { bringBack, listingOf, momentsOf, shapeAt, timeOf } from './lookBack'
import type { Piece } from './model'
import {
  newPiece,
  openPiece,
  putAway,
  rejoinChapter,
  removeChapter,
  rename,
  renameSection,
  savePages,
  setSubtitle,
  startChapterAt,
  storedPiece,
  takeMoment,
  withChapter,
  withDay,
  write,
} from './pieces'
import { type PageSave, type PageWords, printOf, savePage } from './savePage'
import { thin } from './thinning'

// A save replaces only the words it was written from (docs/decisions/0020). Each test looks at what the writer can
// reach: the text, what the Time Machine lists, the export.

const MIN = 60_000
const DAY = 86_400_000

const START = 'Salt on the windows.'
const MINE = `${START} Typed on this page.`
const THEIRS = `${START} Stored from elsewhere.`

function setup() {
  let t = 10 * DAY
  let n = 0
  const clock = { now: () => t, set: (v: number) => (t = v), pass: (ms: number) => (t += ms) }
  const ids = { next: () => `id${++n}` }
  const store = memoryStore()
  return { store, clock, deps: { store, clock, ids } }
}
type Setup = ReturnType<typeof setup>

/** A book of two chapters, "One" holding START, with a moment behind it. */
async function book(s: Setup) {
  const draft = newPiece(s.deps, 'book', 'en')
  const sectionId = draft.sections[0]!.sectionId
  await write(s.deps, draft, sectionId, START)
  await renameSection(s.deps, draft, sectionId, 'One')
  const second = withChapter(s.deps, (await storedPiece(s.deps, draft.id))!)
  await write(s.deps, second.piece, second.sectionId, 'The ferry at seven.')
  await renameSection(s.deps, second.piece, second.sectionId, 'Two')
  await takeMoment(s.deps, draft.id)
  s.clock.pass(MIN)
  const piece = (await storedPiece(s.deps, draft.id))!
  const text = async (id = sectionId): Promise<string> => (await openPiece(s.deps, piece.id))!.sections.find((c) => c.sectionId === id)?.content ?? ''
  const moments = (id = sectionId) => momentsOf(s.deps, piece.id, id)
  const kept = async (id = sectionId) => (await moments(id)).filter((m) => m.kept).map((m) => ({ content: m.content, title: m.title }))
  const versions = (id = sectionId) => s.store.transaction((tx) => tx.versionsOf(id))
  /** A save of this chapter's page: written from START under "One", by the open page of the window that holds the piece, unless said. */
  const save = (holds: Partial<PageWords> & { words: string }, more: Partial<PageSave> = {}) =>
    savePage(s.deps, { draft: piece, sectionId, holds: { title: 'One', ...holds }, from: [{ words: START, title: 'One' }], open: () => true, ...more })
  const late = (holds: Partial<PageWords> & { words: string }, more: Partial<PageSave> = {}) => save(holds, { open: () => false, ...more })
  /** Stored meanwhile by something else, as any save written from what it found. */
  const elsewhere = async (words: string, title = 'One'): Promise<void> => {
    const found = { words: await text(), title: (await storedPiece(s.deps, piece.id))!.sections[0]!.title }
    await savePage(s.deps, { draft: piece, sectionId, holds: { words, title }, from: [found], open: () => true })
    s.clock.pass(MIN)
  }
  return { piece, sectionId, second: second.sectionId, text, moments, kept, versions, save, late, elsewhere }
}

/** A piece's name as a page holds it, and the names it was written from: none yet, unless said. */
const named =
  (holds: string, ...from: string[]): NonNullable<PageSave['name']> =>
  () => ({ holds, from: from.length ? from : [''] })

/** Everything stored, to tell whether anything was written. */
function dump(store: Setup['store']) {
  return store.transaction(async (tx) => {
    const pieces = await tx.pieces()
    const out = []
    for (const p of pieces) {
      const outlines = (await tx.outlinesOf(p.id)).sort((a, c) => a.seq - c.seq)
      const ids = [...new Set([...p.sections, ...outlines.flatMap((o) => o.sections)].map((c) => c.sectionId))].sort()
      const sections = []
      for (const id of ids) sections.push({ id, working: await tx.working(id), versions: (await tx.versionsOf(id)).sort((a, c) => a.seq - c.seq) })
      out.push({ piece: p, outlines, sections })
    }
    return out
  })
}

/** The first chapter with no words and no title, as one that can be removed. */
async function emptied(s: Setup, b: Awaited<ReturnType<typeof book>>): Promise<void> {
  await write(s.deps, b.piece, b.sectionId, '')
  await renameSection(s.deps, b.piece, b.sectionId, '')
  await takeMoment(s.deps, b.piece.id)
  s.clock.pass(MIN)
}

describe('the fingerprint of a text', () => {
  it('is the same for the same text, and differs for another of the same length', () => {
    expect(printOf('Salt on the windows.')).toBe(printOf('Salt on the windows.'))
    expect(printOf('Salt on the windows.')).not.toBe(printOf('Rain on the windows.'))
    expect(printOf('ab')).not.toBe(printOf('ba'))
    expect(printOf('')).not.toBe(printOf(' '))
  })
})

describe('a save written from what is stored', () => {
  it('becomes the text, with its title, its subtitle and its page count, and takes no moment', async () => {
    const s = setup()
    const b = await book(s)
    const before = (await b.versions()).length
    const saved = await b.save({ words: MINE, title: 'One, again', subtitle: 'A year by the sea' }, { pages: { screen: 'phone', count: 3 } })
    expect(saved).toMatchObject({ stored: true })
    expect(saved.kept).toBeUndefined()
    expect(await b.text()).toBe(MINE)
    const piece = (await storedPiece(s.deps, b.piece.id))!
    expect(piece).toEqual(saved.piece)
    expect(piece.sections[0]!.title).toBe('One, again')
    expect(piece.subtitle).toBe('A year by the sea')
    expect(piece.pages?.phone?.[b.sectionId]).toBe(3)
    expect(piece.words?.[b.sectionId]).toBe(8)
    expect((await b.versions()).length).toBe(before)
  })

  it('whoever saves it: a closed page’s last save too', async () => {
    const s = setup()
    const b = await book(s)
    expect(await b.late({ words: MINE })).toMatchObject({ stored: true })
    expect(await b.text()).toBe(MINE)
  })

  it('stores the piece’s name, and that alone when nothing else changed', async () => {
    const s = setup()
    const b = await book(s)
    await b.save({ words: START }, { name: named('The harbour') })
    expect((await storedPiece(s.deps, b.piece.id))!.title).toBe('The harbour')
    expect(await b.text()).toBe(START)
  })

  it('stores a new chapter by its first words, where the draft has it', async () => {
    const s = setup()
    const b = await book(s)
    const added = withChapter(s.deps, b.piece, b.sectionId)
    const page = { draft: added.piece, sectionId: added.sectionId, from: [{ words: '', title: '' }], open: () => true }
    await savePage(s.deps, { ...page, holds: { words: '', title: '' } })
    expect((await storedPiece(s.deps, b.piece.id))!.sections).toHaveLength(2)
    await savePage(s.deps, { ...page, holds: { words: 'Between the two.', title: '' } })
    expect((await storedPiece(s.deps, b.piece.id))!.sections.map((c) => c.sectionId)).toEqual([b.sectionId, added.sectionId, b.second])
    expect(await b.text(added.sectionId)).toBe('Between the two.')
  })

  it('stores a new chapter by its title alone', async () => {
    const s = setup()
    const b = await book(s)
    const added = withChapter(s.deps, b.piece)
    await savePage(s.deps, {
      draft: added.piece,
      sectionId: added.sectionId,
      holds: { words: '', title: 'Three' },
      from: [{ words: '', title: '' }],
      open: () => true,
    })
    expect((await storedPiece(s.deps, b.piece.id))!.sections.map((c) => c.title)).toEqual(['One', 'Two', 'Three'])
  })

  it('stores a journal never stored by its name alone, and its day by its first words', async () => {
    const s = setup()
    const { piece: draft, sectionId } = withDay(s.deps, newPiece(s.deps, 'journal', 'en'), '2026-10-04')
    const page = { draft, sectionId, from: [{ words: '' }], open: () => true }
    await savePage(s.deps, { ...page, holds: { words: '' } })
    expect(await storedPiece(s.deps, draft.id)).toBeUndefined()
    await savePage(s.deps, { ...page, holds: { words: '' }, name: named('Dream journal', 'Journal') })
    expect(await storedPiece(s.deps, draft.id)).toMatchObject({ title: 'Dream journal', sections: [] })
    await savePage(s.deps, { ...page, holds: { words: 'Written late.' }, name: named('Dream journal', 'Journal') })
    expect((await openPiece(s.deps, draft.id))!.sections).toMatchObject([{ title: '2026-10-04', content: 'Written late.' }])
  })
})

describe('a save that finds its own words stored', () => {
  it('writes nothing: run twice, it leaves what the first run left', async () => {
    const s = setup()
    const b = await book(s)
    await b.save({ words: MINE })
    const once = await s.store.transaction((tx) => tx.working(b.sectionId))
    s.clock.pass(MIN)
    expect(await b.save({ words: MINE })).toMatchObject({ stored: true })
    expect(await s.store.transaction((tx) => tx.working(b.sectionId))).toEqual(once)
    expect(await b.kept()).toEqual([])
  })

  it('an earlier try of the same page, refused but landed, is no other words', async () => {
    const s = setup()
    const b = await book(s)
    // The page was told this one failed.
    await b.save({ words: MINE })
    const before = (await b.versions()).length
    const next = `${MINE} And on.`
    const saved = await b.save(
      { words: next },
      {
        from: [
          { words: START, title: 'One' },
          { words: MINE, title: 'One' },
        ],
      },
    )
    expect(saved).toMatchObject({ stored: true })
    expect(saved.kept).toBeUndefined()
    expect(await b.text()).toBe(next)
    expect((await b.versions()).length).toBe(before)
  })

  it('a try the page has replaced since writes nothing, and is not kept', async () => {
    const s = setup()
    const b = await book(s)
    const next = `${MINE} And on.`
    await b.save({ words: next })
    await b.elsewhere(THEIRS)
    const before = await b.versions()
    expect(await b.late({ words: MINE }, { replaced: () => true })).toMatchObject({ stored: false })
    expect(await b.text()).toBe(THEIRS)
    expect(await b.versions()).toEqual(before)
  })
})

describe('the piece’s name', () => {
  /** A book given a name elsewhere since the page read it without one. */
  async function renamed() {
    const s = setup()
    const b = await book(s)
    await rename(s.deps, b.piece, 'Newer')
    s.clock.pass(MIN)
    return { s, b, name: async () => (await storedPiece(s.deps, b.piece.id))!.title }
  }

  for (const [who, open] of [
    ['the open page', true],
    ['a closed page', false],
  ] as const) {
    it(`goes over no name it was not written from, from ${who}: its words are stored, and no moment is kept for it`, async () => {
      const { b, name } = await renamed()
      const saved = await b.save({ words: MINE }, { name: named('Older'), open: () => open })
      expect(await name()).toBe('Newer')
      expect(saved).toMatchObject({ stored: true, piece: { title: 'Newer' } })
      expect(saved.kept).toBeUndefined()
      expect(await b.text()).toBe(MINE)
      expect(await b.kept()).toEqual([])
    })

    it(`goes over any of the names it was written from, from ${who}`, async () => {
      const { b, name } = await renamed()
      await b.save({ words: START }, { name: named('Typed since', '', 'Newer'), open: () => open })
      expect(await name()).toBe('Typed since')
    })
  }

  it('is stored by itself when the words are kept beside others: it was written from the one stored', async () => {
    const s = setup()
    const b = await book(s)
    await b.elsewhere(THEIRS)
    expect(await b.late({ words: MINE }, { name: named('The harbour') })).toMatchObject({ stored: false, kept: 'words', piece: { title: 'The harbour' } })
    expect((await storedPiece(s.deps, b.piece.id))!.title).toBe('The harbour')
    expect(await b.text()).toBe(THEIRS)
    // The text and the outline are still the newest.
    const before = await dump(s.store)
    expect(await b.late({ words: MINE }, { name: named('The harbour') })).toMatchObject({ stored: false })
    expect(await dump(s.store)).toEqual(before)
  })

  it('that its page no longer stands by, as one was given since, is not written', async () => {
    const s = setup()
    const b = await book(s)
    await b.save({ words: MINE }, { name: () => undefined })
    expect((await storedPiece(s.deps, b.piece.id))!.title).toBe('')
    expect(await b.text()).toBe(MINE)
  })

  it('does not go over a newer one from a chapter that has left the book', async () => {
    const { s, b, name } = await renamed()
    await emptied(s, b)
    await removeChapter(s.deps, b.piece.id, { sectionId: b.sectionId, held: [] })
    await b.late({ words: START, title: 'One' }, { name: named('Older') })
    expect(await name()).toBe('Newer')
    await b.late({ words: MINE, title: 'One' }, { name: named('Older') })
    expect(await name()).toBe('Newer')
  })
})

describe('a late save that finds other words stored', () => {
  it('changes nothing on the page, and its words are a kept moment with their own title', async () => {
    const s = setup()
    const b = await book(s)
    await b.elsewhere(THEIRS, 'One, renamed')
    const saved = await b.late(
      { words: MINE, title: 'One, as typed' },
      { pages: { screen: 'phone', count: 9 }, name: named('A name typed there', 'Read before') },
    )
    expect(saved).toMatchObject({ stored: false, kept: 'words' })
    expect(await b.text()).toBe(THEIRS)
    const piece = (await storedPiece(s.deps, b.piece.id))!
    expect(piece).toEqual(saved.piece)
    expect(piece.sections[0]!.title).toBe('One, renamed')
    expect(piece.title).toBe('')
    expect(piece.pages?.phone?.[b.sectionId]).toBeUndefined()
    expect(await b.kept()).toEqual([{ content: MINE, title: 'One, as typed' }])
  })

  it('the text and the outline are still the newest after it', async () => {
    const s = setup()
    const b = await book(s)
    await b.elsewhere(THEIRS, 'One, renamed')
    await b.late({ words: MINE })
    // What was stored when it landed has a moment of its own before it, so nothing else is stamped under the late titles.
    expect((await b.moments()).map((m) => [m.content, m.title])).toEqual([
      [START, 'One'],
      [THEIRS, 'One, renamed'],
      [MINE, 'One'],
      [THEIRS, 'One, renamed'],
    ])
    // Nothing more to write: the next moment finds the history whole.
    expect(await takeMoment(s.deps, b.piece.id)).toBe(0)
  })

  it('also when the clock was set back', async () => {
    const s = setup()
    const b = await book(s)
    await b.elsewhere(THEIRS, 'One, renamed')
    await takeMoment(s.deps, b.piece.id)
    s.clock.set(2 * DAY)
    await b.late({ words: MINE })
    expect((await b.moments()).map((m) => [m.content, m.title])).toEqual([
      [START, 'One'],
      [THEIRS, 'One, renamed'],
      [MINE, 'One'],
      [THEIRS, 'One, renamed'],
    ])
    const at = (await b.moments()).map((m) => m.at)
    expect(at).toEqual([...at].sort((a, c) => a - c))
    expect(new Set(at).size).toBe(at.length)
  })

  it('the kept moment can be brought back', async () => {
    const s = setup()
    const b = await book(s)
    await b.elsewhere(THEIRS)
    await b.late({ words: MINE })
    const moment = (await b.moments()).find((m) => m.kept)!
    await bringBack(s.deps, b.piece.id, { sectionId: b.sectionId, at: moment.at, content: moment.content, writes: () => true })
    expect(await b.text()).toBe(MINE)
  })

  it('survives thinning at any age, with its title', async () => {
    const s = setup()
    const b = await book(s)
    await b.elsewhere(THEIRS, 'One, renamed')
    await b.late({ words: MINE, title: 'One, as typed' })
    for (const age of [2 * 3_600_000, 3 * DAY, 60 * DAY, 800 * DAY]) {
      s.clock.set(10 * DAY + age)
      await b.elsewhere(`${THEIRS} ${age}`, `Renamed at ${age}`)
      await takeMoment(s.deps, b.piece.id)
      await thin(s.deps)
      expect(await b.kept()).toEqual([{ content: MINE, title: 'One, as typed' }])
    }
  })

  it('is in the export', async () => {
    const s = setup()
    const b = await book(s)
    await b.elsewhere(THEIRS)
    await b.late({ words: MINE })
    const files = await exportAll(s.deps)
    expect(files.filter((f) => f.path.includes('/history/') && f.text === MINE)).toHaveLength(1)
  })

  it('the same words are not kept twice, by a transaction run twice or a save tried again', async () => {
    const s = setup()
    const b = await book(s)
    await b.elsewhere(THEIRS)
    await b.late({ words: MINE })
    const once = await b.versions()
    s.clock.pass(MIN)
    expect(await b.late({ words: MINE })).toMatchObject({ stored: false, kept: 'words' })
    expect(await b.versions()).toEqual(once)
    expect(await b.text()).toBe(THEIRS)
  })

  it('words in an ordinary moment still get one that is never thinned', async () => {
    const s = setup()
    const b = await book(s)
    await b.elsewhere(THEIRS)
    // START is the chapter's first moment, an ordinary one.
    await b.late({ words: START })
    expect(await b.kept()).toEqual([{ content: START, title: 'One' }])
  })

  it('with the same words and another title or subtitle, it is kept the same way', async () => {
    const s = setup()
    const b = await book(s)
    await setSubtitle(s.deps, b.piece, 'A year by the sea')
    await renameSection(s.deps, b.piece, b.sectionId, 'One, renamed')
    expect(await b.late({ words: START, title: 'One, as typed', subtitle: '' }, { from: [{ words: START, title: 'One', subtitle: '' }] })).toMatchObject({
      stored: false,
      kept: 'titles',
    })
    const piece = (await storedPiece(s.deps, b.piece.id))!
    expect([piece.sections[0]!.title, piece.subtitle]).toEqual(['One, renamed', 'A year by the sea'])
    expect(await b.kept()).toEqual([{ content: START, title: 'One, as typed' }])
    expect((await b.moments()).at(-1)).toMatchObject({ content: START, title: 'One, renamed' })
  })

  it('with only another subtitle, it shows as a moment of its own, under that subtitle', async () => {
    const s = setup()
    const b = await book(s)
    await setSubtitle(s.deps, b.piece, 'A year by the sea')
    await takeMoment(s.deps, b.piece.id)
    s.clock.pass(MIN)
    await b.late({ words: START, title: 'One', subtitle: 'Typed late' }, { from: [{ words: START, title: 'One', subtitle: '' }] })
    const moments = await b.moments()
    const kept = moments.filter((m) => m.kept)
    expect(kept).toHaveLength(1)
    const listing = (await listingOf(s.deps, b.piece.id))!
    expect(shapeAt(listing, timeOf(moments, moments.indexOf(kept[0]!))!).subtitle).toBe('Typed late')
    expect(shapeAt(listing, timeOf(moments, moments.length - 1)!).subtitle).toBe('A year by the sea')
    expect((await storedPiece(s.deps, b.piece.id))!.subtitle).toBe('A year by the sea')
  })

  it('a subtitle changed elsewhere is no other words to a page with no field for it', async () => {
    const s = setup()
    const b = await book(s)
    await setSubtitle(s.deps, b.piece, 'A year by the sea')
    const before = (await b.versions(b.second)).length
    // The page of chapter two holds no subtitle, whatever it is told it was written from.
    const saved = await savePage(s.deps, {
      draft: b.piece,
      sectionId: b.second,
      holds: { words: 'The ferry at seven. And on.', title: 'Two' },
      from: [{ words: 'The ferry at seven.', title: 'Two', subtitle: '' }],
      open: () => false,
    })
    expect(saved).toMatchObject({ stored: true })
    expect(saved.kept).toBeUndefined()
    expect(await b.text(b.second)).toBe('The ferry at seven. And on.')
    expect((await b.versions(b.second)).length).toBe(before)
    expect((await storedPiece(s.deps, b.piece.id))!.subtitle).toBe('A year by the sea')
  })

  it('leaves the other chapters’ moments as they are: words not yet in a moment there are never stamped under its titles', async () => {
    const s = setup()
    const b = await book(s)
    await setSubtitle(s.deps, b.piece, 'A year by the sea')
    await write(s.deps, b.piece, b.second, 'The ferry at seven. Not in a moment yet.')
    s.clock.pass(MIN)
    await b.late(
      { words: MINE, title: 'One, as typed', subtitle: 'Typed late' },
      { from: [{ words: START, title: 'One', subtitle: '' }], name: named('A name typed late') },
    )
    const listing = (await listingOf(s.deps, b.piece.id))!
    for (const moment of await b.moments(b.second)) {
      const shape = shapeAt(listing, moment.at)
      expect([shape.title, shape.subtitle ?? '', shape.sections[0]!.title]).not.toEqual(['A name typed late', 'Typed late', 'One, as typed'])
    }
    expect((await b.moments(b.second)).map((m) => m.content)).toEqual(['The ferry at seven.', 'The ferry at seven. Not in a moment yet.'])
  })

  it('does not bring back a piece put away', async () => {
    const s = setup()
    const b = await book(s)
    await b.elsewhere(THEIRS)
    await putAway(s.deps, b.piece.id)
    await b.late({ words: MINE })
    expect((await storedPiece(s.deps, b.piece.id))!.putAwayAt).toBeDefined()
    expect(await b.text()).toBe(THEIRS)
  })

  it('does not go over what a bring back wrote', async () => {
    const s = setup()
    const b = await book(s)
    await b.elsewhere(THEIRS)
    await takeMoment(s.deps, b.piece.id)
    const first = (await b.moments())[0]!
    await bringBack(s.deps, b.piece.id, { sectionId: b.sectionId, at: first.at, content: first.content, writes: () => true })
    await b.late({ words: MINE }, { from: [{ words: THEIRS, title: 'One' }] })
    expect(await b.text()).toBe(START)
    expect((await b.kept()).map((m) => m.content)).toContain(MINE)
  })

  it('does not go over what a split wrote', async () => {
    const s = setup()
    const b = await book(s)
    const whole = `${START} The gulls.`
    await b.elsewhere(whole)
    await startChapterAt(s.deps, b.piece.id, { sectionId: b.sectionId, whole, before: START, after: ' The gulls.', title: '', newSectionId: 'new' })
    await b.late({ words: `${whole} Typed late.` }, { from: [{ words: whole, title: 'One' }] })
    expect(await b.text()).toBe(START)
    expect(await b.text('new')).toBe(' The gulls.')
  })
})

describe('a chapter that has left the book', () => {
  const GULLS = ' The gulls.'

  /** The first chapter emptied and removed: "Two" is the book. Its page still holds what it read, START under "One". */
  async function removed() {
    const s = setup()
    const b = await book(s)
    await emptied(s, b)
    expect(await removeChapter(s.deps, b.piece.id, { sectionId: b.sectionId, held: [] })).toBeDefined()
    s.clock.pass(MIN)
    const chapters = async () => (await storedPiece(s.deps, b.piece.id))!.sections.map((c) => c.title)
    const everything = () => dump(s.store)
    return { s, b, chapters, everything }
  }
  const read = { from: [{ words: START, title: 'One' }] }

  describe('comes back when a save holds something new for it', () => {
    it('new words from a closed page: where it last stood, with that page’s title and words, and the late words not as a moment of an empty chapter', async () => {
      const { s, b, chapters } = await removed()
      const saved = await b.late({ words: MINE, title: 'One' }, { ...read, pages: { screen: 'phone', count: 2 } })
      expect(saved).toMatchObject({ stored: true, back: 'removed' })
      expect(saved.kept).toBeUndefined()
      expect(await chapters()).toEqual(['One', 'Two'])
      expect(await b.text()).toBe(MINE)
      const piece = (await storedPiece(s.deps, b.piece.id))!
      expect(piece).toEqual(saved.piece)
      expect(piece.words?.[b.sectionId]).toBe(8)
      expect(piece.pages?.phone?.[b.sectionId]).toBe(2)
      // It left with nothing, so only what brought it back is kept for good.
      expect(await b.kept()).toEqual([{ content: MINE, title: 'One' }])
      expect((await b.moments()).at(-1)).toMatchObject({ content: MINE, title: 'One' })
      expect(await takeMoment(s.deps, b.piece.id)).toBe(0)
    })

    it('new words from an open page, in a browser without window locks', async () => {
      const { b, chapters } = await removed()
      expect(await b.save({ words: MINE, title: 'One' }, read)).toMatchObject({ stored: true, back: 'removed' })
      expect(await chapters()).toEqual(['One', 'Two'])
      expect(await b.text()).toBe(MINE)
      // Back in the book, it is a chapter like any other: the page writes on, and nothing more is kept.
      expect(await b.save({ words: `${MINE} And on.`, title: 'One' }, { from: [{ words: MINE, title: 'One' }] })).toEqual(
        expect.not.objectContaining({ back: expect.anything() }),
      )
      expect(await b.text()).toBe(`${MINE} And on.`)
      expect((await b.kept()).map((m) => m.content)).toEqual([MINE])
    })

    it('a new title alone', async () => {
      const { b, chapters } = await removed()
      expect(await b.late({ words: '', title: 'Typed late' }, { from: [{ words: '', title: '' }] })).toMatchObject({ stored: true, back: 'removed' })
      expect(await chapters()).toEqual(['Typed late', 'Two'])
      expect(await b.text()).toBe('')
      expect(await b.kept()).toEqual([{ content: '', title: 'Typed late' }])
    })

    it('the first chapter takes the title page back: the page counts of the one that was first are forgotten, and the place stays', async () => {
      const { s, b } = await removed()
      await savePages(s.deps, b.piece.id, 'phone', b.second, 4)
      const place = (await storedPiece(s.deps, b.piece.id))!.place
      const before = await b.moments(b.second)
      await b.late({ words: MINE, title: 'One' }, read)
      const piece = (await storedPiece(s.deps, b.piece.id))!
      expect(piece.sections[0]!.sectionId).toBe(b.sectionId)
      expect(piece.pages?.phone?.[b.second]).toBeUndefined()
      expect(piece.place).toEqual(place)
      // The chapter that was first changed in nothing: it gets no tick for it, and the one from just before the other went is gone.
      expect(before.map((m) => m.before)).toEqual([undefined, [b.sectionId], undefined])
      expect(await b.moments(b.second)).toEqual([before[0]])
    })

    it('a chapter in the middle comes back after the one that stood before it', async () => {
      const s = setup()
      const b = await book(s)
      const third = withChapter(s.deps, (await storedPiece(s.deps, b.piece.id))!)
      await write(s.deps, third.piece, third.sectionId, 'The end.')
      await write(s.deps, b.piece, b.second, '')
      await renameSection(s.deps, b.piece, b.second, '')
      await takeMoment(s.deps, b.piece.id)
      await removeChapter(s.deps, b.piece.id, { sectionId: b.second, held: [] })
      await savePage(s.deps, {
        draft: b.piece,
        sectionId: b.second,
        holds: { words: 'Late.', title: 'Two' },
        from: [{ words: 'The ferry at seven.', title: 'Two' }],
        open: () => false,
      })
      expect((await storedPiece(s.deps, b.piece.id))!.sections.map((c) => c.sectionId)).toEqual([b.sectionId, b.second, third.sectionId])
    })

    it('the book’s name and its subtitle are stored over the ones they were written from', async () => {
      const { s, b } = await removed()
      await b.late({ words: MINE, title: 'One', subtitle: 'Typed there' }, { from: [{ words: START, title: 'One', subtitle: '' }], name: named('The harbour') })
      expect(await storedPiece(s.deps, b.piece.id)).toMatchObject({ title: 'The harbour', subtitle: 'Typed there' })
    })
  })

  describe('stays out, with nothing of it written, when a save holds nothing new', () => {
    const stays = async (holds: PageWords, more: Partial<PageSave> = read, late = true) => {
      const r = await removed()
      const before = await r.everything()
      const saved = await (late ? r.b.late : r.b.save)(holds, more)
      expect(saved).toEqual({ piece: saved.piece, stored: true })
      expect(await r.everything()).toEqual(before)
      return r
    }

    it('an emptied page', () => stays({ words: ' \n', title: '' }))
    it('words in its history, and a title it has had', () => stays({ words: START, title: 'One' }, { from: [{ words: '', title: '' }] }))
    it('a page that was only read, whatever it holds', () =>
      stays({ words: 'Read as the page gives it back.', title: 'Read' }, { from: [{ words: 'Read as the page gives it back.', title: 'Read' }] }))
    it('from an open page too', () => stays({ words: START, title: 'One' }, read, false))

    it('words the page read or last stored, 800 days on, when thinning has taken them from its history', async () => {
      const s = setup()
      const b = await book(s)
      const typed = `${START} Typed, stored, and in a moment.`
      await b.save({ words: typed })
      await takeMoment(s.deps, b.piece.id)
      await emptied(s, b)
      await removeChapter(s.deps, b.piece.id, { sectionId: b.sectionId, held: [] })
      s.clock.pass(800 * DAY)
      await thin(s.deps)
      expect((await b.versions()).map((v) => v.content)).not.toContain(typed)
      const before = await dump(s.store)
      expect(await b.late({ words: typed }, { from: [{ words: typed, title: 'One' }] })).toMatchObject({ stored: true })
      expect(await dump(s.store)).toEqual(before)
    })

    it('but a try the page was told was refused is still new, if its history does not have it', async () => {
      const { b, chapters } = await removed()
      await b.late(
        { words: MINE, title: 'One' },
        {
          from: [
            { words: START, title: 'One' },
            { words: MINE, title: 'One' },
          ],
        },
      )
      expect(await chapters()).toEqual(['One', 'Two'])
    })

    it('the book’s name is still stored, and its subtitle over the one it was written from; a newer subtitle stays, and the late one is not kept', async () => {
      const { s, b } = await removed()
      await b.late(
        { words: START, title: 'One', subtitle: 'Typed there' },
        { from: [{ words: START, title: 'One', subtitle: '' }], name: named('The harbour') },
      )
      expect(await storedPiece(s.deps, b.piece.id)).toMatchObject({ title: 'The harbour', subtitle: 'Typed there', sections: [{ title: 'Two' }] })
      const outlines = await s.store.transaction((tx) => tx.outlinesOf(b.piece.id))
      await b.late({ words: START, title: 'One', subtitle: 'Typed late' }, { from: [{ words: START, title: 'One', subtitle: '' }] })
      expect((await storedPiece(s.deps, b.piece.id))!.subtitle).toBe('Typed there')
      expect(await s.store.transaction((tx) => tx.outlinesOf(b.piece.id))).toEqual(outlines)
    })
  })

  it('after a rejoin, comes back after the chapter it was joined to, whose text is unchanged, and what it left with is a kept moment', async () => {
    const s = setup()
    const b = await book(s)
    const whole = `${START}${GULLS}`
    await b.elsewhere(whole)
    await startChapterAt(s.deps, b.piece.id, { sectionId: b.sectionId, whole, before: START, after: GULLS, title: '', newSectionId: 'new' })
    const draft: Piece = (await storedPiece(s.deps, b.piece.id))!
    await rejoinChapter(s.deps, b.piece.id, {
      sectionId: 'new',
      into: b.sectionId,
      whole: GULLS,
      seam: { front: 'apart', ending: START, raw: false, escaped: false },
    })
    const joined = await b.text()
    const page = { draft, sectionId: 'new', from: [{ words: GULLS, title: '' }], open: () => false }
    // Nothing new: what it left with.
    expect(await savePage(s.deps, { ...page, holds: { words: GULLS, title: '' } })).not.toHaveProperty('back')
    expect((await storedPiece(s.deps, b.piece.id))!.sections.map((c) => c.sectionId)).toEqual([b.sectionId, b.second])
    const saved = await savePage(s.deps, { ...page, holds: { words: `${GULLS} Typed late.`, title: '' } })
    expect(saved).toMatchObject({ stored: true, back: 'rejoined' })
    expect((await storedPiece(s.deps, b.piece.id))!.sections.map((c) => c.sectionId)).toEqual([b.sectionId, 'new', b.second])
    expect(await b.text()).toBe(joined)
    expect(await b.text('new')).toBe(`${GULLS} Typed late.`)
    expect((await b.kept('new')).map((m) => m.content)).toEqual([GULLS, `${GULLS} Typed late.`])
  })

  describe('the other chapters’ ticks show the book as it stood', () => {
    const chaptersAt = async (s: Setup, pieceId: string, at: number) => shapeAt((await listingOf(s.deps, pieceId))!, at).sections.map((c) => c.sectionId)

    it('words waiting in another chapter are stamped before a removed chapter is back: at their tick, Contents does not list it', async () => {
      const { s, b } = await removed()
      await write(s.deps, (await storedPiece(s.deps, b.piece.id))!, b.second, 'The ferry at seven. Not in a moment yet.')
      s.clock.pass(MIN)
      await b.late({ words: MINE, title: 'One' }, read)
      const tick = (await b.moments(b.second)).find((m) => m.content === 'The ferry at seven. Not in a moment yet.')!
      expect(await chaptersAt(s, b.piece.id, tick.at)).toEqual([b.second])
    })

    it('a joined text not in a moment yet is stamped before the rejoined chapter is back: its tick does not show the words in both', async () => {
      const s = setup()
      const b = await book(s)
      const seam = { front: 'apart' as const, ending: START, raw: false, escaped: false }
      const { content } = await rejoinChapter(s.deps, b.piece.id, { sectionId: b.second, into: b.sectionId, whole: 'The ferry at seven.', seam })
      s.clock.pass(MIN)
      await savePage(s.deps, {
        draft: b.piece,
        sectionId: b.second,
        holds: { words: 'Late.', title: 'Two' },
        from: [{ words: 'The ferry at seven.', title: 'Two' }],
        open: () => false,
      })
      const tick = (await b.moments()).find((m) => m.content === content)!
      expect(await chaptersAt(s, b.piece.id, tick.at)).toEqual([b.sectionId])
    })

    it('a first chapter kept while empty, removed, and the book renamed since: back, its tape has one tick more, not an empty one too', async () => {
      const s = setup()
      const b = await book(s)
      await emptied(s, b)
      await takeMoment(s.deps, b.piece.id, { kept: true })
      await removeChapter(s.deps, b.piece.id, { sectionId: b.sectionId, held: [] })
      s.clock.pass(MIN)
      await setSubtitle(s.deps, (await storedPiece(s.deps, b.piece.id))!, 'A year by the sea')
      s.clock.pass(MIN)
      const before = await b.moments()
      await b.late({ words: MINE, title: 'One' }, read)
      expect((await b.moments()).map((m) => m.content)).toEqual([...before.map((m) => m.content), MINE])
    })
  })

  describe('rejoined with words', () => {
    const FERRY = 'The ferry at seven.'
    /** "Two" rejoined to "One" as storage has it, and a late save of its page, which read FERRY under "Two". */
    async function rejoined() {
      const s = setup()
      const b = await book(s)
      const rejoin = async () => {
        const seam = { front: 'apart' as const, ending: await b.text(), raw: false, escaped: false }
        await rejoinChapter(s.deps, b.piece.id, { sectionId: b.second, into: b.sectionId, whole: await b.text(b.second), seam })
        s.clock.pass(MIN)
      }
      const late = (holds: PageWords) =>
        savePage(s.deps, { draft: b.piece, sectionId: b.second, holds, from: [{ words: FERRY, title: 'Two' }], open: () => false })
      await rejoin()
      return { s, b, rejoin, late }
    }

    it('brought back, rejoined again unedited, then brought back by other words: what brought it back the first time is not kept twice', async () => {
      const { b, rejoin, late } = await rejoined()
      expect(await late({ words: 'Late, once.', title: 'Two' })).toMatchObject({ back: 'rejoined' })
      await rejoin()
      expect(await late({ words: 'Late, twice.', title: 'Two' })).toMatchObject({ back: 'rejoined' })
      expect((await b.versions(b.second)).filter((v) => v.kept).map((v) => v.content)).toEqual([FERRY, 'Late, once.', 'Late, twice.'])
    })

    it('brought back under another title: what it left with keeps the title it left with, 800 days on, after thinning', async () => {
      const { s, b, rejoin, late } = await rejoined()
      // Back, written on, renamed and rejoined again: the title it leaves with is in one outline only, with others before and after it.
      await late({ words: 'Back.', title: 'Two, for a while' })
      s.clock.pass(MIN)
      const piece = (await storedPiece(s.deps, b.piece.id))!
      await write(s.deps, piece, b.second, 'Back. And on.')
      await renameSection(s.deps, piece, b.second, 'Two, again')
      await rejoin()
      await late({ words: 'Late.', title: 'Two, typed late' })
      const kept = [
        { content: FERRY, title: 'Two' },
        { content: 'Back.', title: 'Two, for a while' },
        { content: 'Back. And on.', title: 'Two, again' },
        { content: 'Late.', title: 'Two, typed late' },
      ]
      expect(await b.kept(b.second)).toEqual(kept)
      s.clock.pass(800 * DAY)
      await takeMoment(s.deps, b.piece.id)
      await thin(s.deps)
      expect(await b.kept(b.second)).toEqual(kept)
    })
  })

  it('comes back, is emptied and removed again: the same words do not bring it back, run twice or after thinning; different words do', async () => {
    const { s, b, chapters } = await removed()
    const late = () => b.late({ words: MINE, title: 'One' }, read)
    await late()
    // Run twice, the chapter is in the book with those words: nothing more is written.
    const once = await dump(s.store)
    await late()
    expect(await dump(s.store)).toEqual(once)
    await emptied(s, b)
    await removeChapter(s.deps, b.piece.id, { sectionId: b.sectionId, held: [] })
    expect(await chapters()).toEqual(['Two'])
    await late()
    expect(await chapters()).toEqual(['Two'])
    s.clock.pass(800 * DAY)
    await thin(s.deps)
    await late()
    expect(await chapters()).toEqual(['Two'])
    await b.late({ words: `${MINE} Other words.`, title: 'One' }, read)
    expect(await chapters()).toEqual(['One', 'Two'])
    expect(await b.text()).toBe(`${MINE} Other words.`)
    expect((await b.kept()).map((m) => m.content)).toEqual([MINE, `${MINE} Other words.`])
  })

  it('a section stored that no outline lists has not left the book: it joins from the page’s draft, as a new chapter does', async () => {
    const s = setup()
    const b = await book(s)
    const added = withChapter(s.deps, b.piece)
    await s.store.transaction((tx) =>
      tx.putWorking({ sectionId: added.sectionId, pieceId: b.piece.id, content: 'Stored, never listed.', baseVersionId: null, updatedAt: 1 }),
    )
    const saved = await savePage(s.deps, {
      draft: added.piece,
      sectionId: added.sectionId,
      holds: { words: 'Typed.', title: '' },
      from: [{ words: '', title: '' }],
      open: () => true,
    })
    expect(saved).not.toHaveProperty('back')
    expect((await storedPiece(s.deps, b.piece.id))!.sections.map((c) => c.sectionId)).toEqual([b.sectionId, b.second, added.sectionId])
    expect(await b.text(added.sectionId)).toBe('Typed.')
  })

  it('no two outlines of the piece, and no two versions of a section, ever share a place in their order', async () => {
    const { s, b } = await removed()
    await renameSection(s.deps, b.piece, b.second, 'Two, renamed')
    await b.save({ words: MINE, title: 'Typed there' }, read)
    await b.late({ words: `${MINE} Late.`, title: 'Typed late' }, read)
    const outlines = await s.store.transaction((tx) => tx.outlinesOf(b.piece.id))
    expect(new Set(outlines.map((o) => o.seq)).size).toBe(outlines.length)
    for (const id of [b.sectionId, b.second]) {
      const versions = await b.versions(id)
      expect(new Set(versions.map((v) => v.seq)).size).toBe(versions.length)
    }
  })
})

describe('the open page of the window that holds the piece, finding other words stored', () => {
  it('keeps its own as the text, and the stored ones become a kept moment with their titles', async () => {
    const s = setup()
    const b = await book(s)
    await b.elsewhere(THEIRS, 'One, renamed')
    const saved = await b.save({ words: MINE, title: 'One, as typed' }, { pages: { screen: 'desktop', count: 2 } })
    expect(saved).toMatchObject({ stored: true, kept: 'words' })
    expect(await b.text()).toBe(MINE)
    const piece = (await storedPiece(s.deps, b.piece.id))!
    expect(piece.sections[0]!.title).toBe('One, as typed')
    expect(piece.pages?.desktop?.[b.sectionId]).toBe(2)
    expect(await b.kept()).toEqual([{ content: THEIRS, title: 'One, renamed' }])
    expect((await b.moments()).map((m) => [m.content, m.title])).toEqual([
      [START, 'One'],
      [THEIRS, 'One, renamed'],
      [MINE, 'One, as typed'],
    ])
  })

  it('says when the kept moment was there already, whichever of the two it holds', async () => {
    const s = setup()
    const b = await book(s)
    await b.elsewhere(THEIRS)
    expect((await b.late({ words: MINE })).already).toBeUndefined()
    expect((await b.late({ words: MINE })).already).toBe(true)
    expect((await b.save({ words: MINE })).already).toBeUndefined()
    await b.elsewhere(THEIRS)
    expect(await b.save({ words: MINE })).toMatchObject({ kept: 'words', already: true })
  })

  it('says that other words were kept only when there are words to read: not for an emptied text, stored or late', async () => {
    const s = setup()
    const b = await book(s)
    await b.elsewhere('')
    expect((await b.save({ words: MINE })).kept).toBe('titles')
    expect((await b.late({ words: ' \n' })).kept).toBe('titles')
    expect((await b.late({ words: THEIRS })).kept).toBe('words')
  })

  it('whether the lock is its own is asked inside the transaction', async () => {
    const s = setup()
    const b = await book(s)
    await b.elsewhere(THEIRS)
    let holds = true
    const saving = b.save({ words: MINE }, { open: () => holds })
    holds = false
    await saving
    expect(await b.text()).toBe(THEIRS)
  })

  it('stored words already kept are not kept again', async () => {
    const s = setup()
    const b = await book(s)
    await b.elsewhere(THEIRS)
    await takeMoment(s.deps, b.piece.id, { kept: true })
    const before = (await b.versions()).length
    await b.save({ words: MINE })
    expect(await b.text()).toBe(MINE)
    expect((await b.versions()).length).toBe(before)
  })
})

describe('a journal’s day it does not list, whose date it has under another id (#179)', () => {
  const TODAY = '2026-10-05'
  const LISTED = 'Rain on the quay.'
  const LATE = 'Fog, and no ferry.'

  /** A journal of two days, the later one holding `listed`, and a page that was opened on that date before the journal had it. */
  async function journal(s: Setup, listed = LISTED) {
    const first = withDay(s.deps, newPiece(s.deps, 'journal', 'en'), '2026-10-04')
    await write(s.deps, first.piece, first.sectionId, START)
    const before = (await storedPiece(s.deps, first.piece.id))!
    const mine = withDay(s.deps, before, TODAY)
    const theirs = withDay(s.deps, before, TODAY)
    await write(s.deps, theirs.piece, theirs.sectionId, 'x')
    if (listed !== 'x') await write(s.deps, theirs.piece, theirs.sectionId, listed)
    await takeMoment(s.deps, before.id)
    s.clock.pass(MIN)
    const day = theirs.sectionId
    const piece = async () => (await storedPiece(s.deps, before.id))!
    const text = async (id = day) => (await openPiece(s.deps, before.id))!.sections.find((c) => c.sectionId === id)?.content
    const kept = async (id = day) => (await momentsOf(s.deps, before.id, id)).filter((m) => m.kept).map((m) => m.content)
    const save = (words: string, more: Partial<PageSave> = {}) =>
      savePage(s.deps, { draft: mine.piece, sectionId: mine.sectionId, holds: { words }, from: [{ words: '' }], open: () => true, ...more })
    const late = (words: string, more: Partial<PageSave> = {}) => save(words, { open: () => false, ...more })
    return { first: first.sectionId, mine: mine.sectionId, draft: mine.piece, day, piece, text, kept, save, late }
  }
  const dates = (piece: Piece): string[] => piece.sections.map((c) => c.title)

  it('put aside, or landing late, are a kept moment of the day listed: its text stays, and the date is there once', async () => {
    const s = setup()
    const j = await journal(s)
    expect(await j.late(LATE)).toMatchObject({ stored: false, kept: 'words', day: j.day })
    expect(await j.text()).toBe(LISTED)
    expect(await j.kept()).toEqual([LATE])
    expect(dates(await j.piece())).toEqual(['2026-10-04', TODAY])
    // Run twice, it changes nothing more.
    const once = await dump(s.store)
    expect(await j.late(LATE)).toMatchObject({ stored: false, kept: 'words', already: true, day: j.day })
    expect(await dump(s.store)).toEqual(once)
    // Nothing is left under the other id.
    expect(await s.store.transaction((tx) => tx.working(j.mine))).toBeUndefined()
  })

  it('are its text when that day is empty, and nothing is written when it has the same words', async () => {
    const s = setup()
    const j = await journal(s, '')
    expect(await j.late(LATE)).toMatchObject({ stored: true, day: j.day })
    expect(await j.text()).toBe(LATE)
    expect(await j.kept()).toEqual([])
    const once = await dump(s.store)
    expect(await j.late(LATE)).toMatchObject({ stored: true, day: j.day })
    expect(await dump(s.store)).toEqual(once)
    expect(dates(await j.piece())).toEqual(['2026-10-04', TODAY])
  })

  it('from the open page stay the text, what was stored is a kept moment, and the page goes on saving there', async () => {
    const s = setup()
    const j = await journal(s)
    expect(await j.save(LATE)).toMatchObject({ stored: true, kept: 'words', day: j.day })
    expect(await j.text()).toBe(LATE)
    expect(await j.kept()).toEqual([LISTED])
    for (const [words, from] of [
      [`${LATE} Then it came.`, LATE],
      ['', `${LATE} Then it came.`],
      ['Again.', ''],
    ] as const) {
      s.clock.pass(MIN)
      const saved = await j.save(words, { from: [{ words: from }] })
      expect(saved).toMatchObject({ stored: true, day: j.day })
      expect(saved.kept).toBeUndefined()
      expect(await j.text()).toBe(words)
    }
    expect(await j.kept()).toEqual([LISTED])
    expect(dates(await j.piece())).toEqual(['2026-10-04', TODAY])
  })

  it.each([true, false])(
    'a day left empty was never here: its page stores the journal’s name alone, and nothing of the day listed (open: %s)',
    async (open) => {
      const s = setup()
      const j = await journal(s)
      const saved = await j.save('', { open: () => open, name: named('Dream journal', 'Journal'), pages: { screen: 'phone', count: 1 } })
      expect(saved).toMatchObject({ stored: true, piece: { title: 'Dream journal' } })
      expect(saved.kept).toBeUndefined()
      expect(await j.text()).toBe(LISTED)
      expect(await j.kept()).toEqual([])
      expect((await j.piece()).pages).toBeUndefined()
    },
  )

  it('a try reported as refused that landed there is no other words, also once its page is emptied', async () => {
    const s = setup()
    const j = await journal(s, '')
    await j.save(LATE)
    await j.save('', { from: [{ words: '' }, { words: LATE }] })
    expect(await j.text()).toBe('')
    expect(await j.kept()).toEqual([])
  })

  it('leaves an imported journal’s two days of one date as they are, and each is saved as before', async () => {
    const s = setup()
    const j = await journal(s)
    const twin = 'twin'
    const before = await j.piece()
    await s.store.transaction(async (tx) => {
      await tx.putPiece({ ...before, sections: [...before.sections, { sectionId: twin, title: TODAY }] })
      await tx.putWorking({ sectionId: twin, pieceId: before.id, content: 'The other one.', baseVersionId: null, updatedAt: 0 })
    })
    const listed = (await j.piece()).sections
    // Each under its own id.
    const own = await savePage(s.deps, {
      draft: await j.piece(),
      sectionId: twin,
      holds: { words: 'The other one. And on.' },
      from: [{ words: 'The other one.' }],
      open: () => false,
    })
    expect(own.stored).toBe(true)
    expect(own.day).toBeUndefined()
    expect(await j.text(twin)).toBe('The other one. And on.')
    expect(await j.text()).toBe(LISTED)
    // Words for a third go to the one the app opens for that date.
    const opens = withDay(s.deps, await j.piece(), TODAY).sectionId
    expect((await j.late(LATE)).day).toBe(opens)
    expect(await j.kept(opens)).toEqual([LATE])
    expect(await j.kept(twin)).toEqual([])
    expect(await j.text(twin)).toBe('The other one. And on.')
    expect(await j.text()).toBe(LISTED)
    expect((await j.piece()).sections).toEqual(listed)
  })

  it('a date the journal does not have joins it in its place, as before', async () => {
    const s = setup()
    const j = await journal(s)
    const other = withDay(s.deps, await j.piece(), '2026-10-01')
    const saved = await savePage(s.deps, { draft: other.piece, sectionId: other.sectionId, holds: { words: LATE }, from: [{ words: '' }], open: () => false })
    expect(saved).toMatchObject({ stored: true })
    expect(saved.day).toBeUndefined()
    expect(dates(await j.piece())).toEqual(['2026-10-01', '2026-10-04', TODAY])
  })

  it('two chapters of one title are two chapters', async () => {
    const s = setup()
    const b = await book(s)
    const added = withChapter(s.deps, b.piece)
    const saved = await savePage(s.deps, {
      draft: added.piece,
      sectionId: added.sectionId,
      holds: { words: 'New.', title: 'One' },
      from: [{ words: '', title: '' }],
      open: () => true,
    })
    expect(saved.piece!.sections).toHaveLength(3)
    expect(await b.text()).toBe(START)
  })
})
