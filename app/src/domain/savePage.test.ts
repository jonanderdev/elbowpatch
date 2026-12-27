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
  renameSection,
  setSubtitle,
  startChapterAt,
  storedPiece,
  takeMoment,
  withChapter,
  withDay,
  write,
} from './pieces'
import { type PageSave, type PageWords, savePage } from './savePage'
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

/** The first chapter with no words and no title, as one that can be removed. */
async function emptied(s: Setup, b: Awaited<ReturnType<typeof book>>): Promise<void> {
  await write(s.deps, b.piece, b.sectionId, '')
  await renameSection(s.deps, b.piece, b.sectionId, '')
  await takeMoment(s.deps, b.piece.id)
  s.clock.pass(MIN)
}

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

  it('stores the piece’s name as given, and that alone when nothing else changed', async () => {
    const s = setup()
    const b = await book(s)
    await b.save({ words: START }, { name: 'The harbour' })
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
    await savePage(s.deps, { ...page, holds: { words: '' }, name: 'Dream journal' })
    expect(await storedPiece(s.deps, draft.id)).toMatchObject({ title: 'Dream journal', sections: [] })
    await savePage(s.deps, { ...page, holds: { words: 'Written late.' }, name: 'Dream journal' })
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

describe('a late save that finds other words stored', () => {
  it('changes nothing on the page, and its words are a kept moment with their own title', async () => {
    const s = setup()
    const b = await book(s)
    await b.elsewhere(THEIRS, 'One, renamed')
    const saved = await b.late({ words: MINE, title: 'One, as typed' }, { pages: { screen: 'phone', count: 9 }, name: 'A name typed there' })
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
      { from: [{ words: START, title: 'One', subtitle: '' }], name: 'A name typed late' },
    )
    const listing = (await listingOf(s.deps, b.piece.id))!
    for (const moment of await b.moments(b.second)) {
      const shape = shapeAt(listing, moment.at)
      expect([shape.title, shape.subtitle ?? '', shape.sections[0]!.title]).not.toEqual(['A name typed late', 'Typed late', 'One, as typed'])
    }
    expect((await b.moments(b.second)).map((m) => m.content)).toEqual(['The ferry at seven.', 'The ferry at seven. Not in a moment yet.'])
  })

  it('a late title for a removed first chapter adds no tick to the chapter that is first now', async () => {
    const s = setup()
    const b = await book(s)
    await emptied(s, b)
    await removeChapter(s.deps, b.piece.id, { sectionId: b.sectionId, held: [] })
    s.clock.pass(MIN)
    await takeMoment(s.deps, b.piece.id, { kept: true })
    s.clock.pass(MIN)
    const before = await b.moments(b.second)
    await b.late({ words: '', title: 'Typed late' }, { from: [{ words: '', title: '' }] })
    expect(await b.moments(b.second)).toEqual(before)
  })

  it('does not put back a removed chapter: its words are a kept moment of the chapter that left', async () => {
    const s = setup()
    const b = await book(s)
    await emptied(s, b)
    expect(await removeChapter(s.deps, b.piece.id, { sectionId: b.sectionId, held: [] })).toBeDefined()
    const without = (await storedPiece(s.deps, b.piece.id))!
    const left = await s.store.transaction((tx) => tx.working(b.sectionId))
    s.clock.pass(MIN)
    expect(await b.late({ words: MINE })).toMatchObject({ stored: false, kept: 'words' })
    const piece = (await storedPiece(s.deps, b.piece.id))!
    expect(piece.sections).toEqual(without.sections)
    expect((await b.kept()).map((m) => m.content)).toEqual([MINE])
    // Its copy stays as the removal left it: words put aside for it earlier are still older.
    expect(await s.store.transaction((tx) => tx.working(b.sectionId))).toMatchObject({ content: left!.content, updatedAt: left!.updatedAt })
  })

  it('a title typed late for a removed chapter is kept with it, and the chapter keeps the title it left with', async () => {
    const s = setup()
    const b = await book(s)
    await emptied(s, b)
    await removeChapter(s.deps, b.piece.id, { sectionId: b.sectionId, held: [] })
    const without = (await storedPiece(s.deps, b.piece.id))!.sections
    s.clock.pass(MIN)
    expect(await b.late({ words: '', title: 'Typed late' }, { from: [{ words: '', title: '' }] })).toMatchObject({ kept: 'titles' })
    expect((await storedPiece(s.deps, b.piece.id))!.sections).toEqual(without)
    expect(await b.kept()).toEqual([{ content: '', title: 'Typed late' }])
    expect((await b.moments()).at(-1)).toMatchObject({ content: '', title: '' })
    // Run twice, or tried again, it is not kept again.
    const once = await b.versions()
    await b.late({ words: '', title: 'Typed late' }, { from: [{ words: '', title: '' }] })
    expect(await b.versions()).toEqual(once)
  })

  it('the open page of a chapter that left the book goes on writing it, out of the book, and keeps no moment at each save', async () => {
    const s = setup()
    const b = await book(s)
    await emptied(s, b)
    await removeChapter(s.deps, b.piece.id, { sectionId: b.sectionId, held: [] })
    const page = { words: '', title: '' }
    expect(await b.save({ words: MINE, title: '' }, { from: [page] })).toMatchObject({ stored: true })
    expect(await b.save({ words: `${MINE} And on.`, title: '' }, { from: [{ words: MINE, title: '' }] })).toMatchObject({ stored: true })
    expect((await storedPiece(s.deps, b.piece.id))!.sections.map((c) => c.title)).toEqual(['Two'])
    expect(await b.kept()).toEqual([])
    expect((await b.moments()).at(-1)).toMatchObject({ content: `${MINE} And on.` })
  })

  it('a title typed on the open page of a chapter that left keeps no moment, however often it changes', async () => {
    const s = setup()
    const b = await book(s)
    await emptied(s, b)
    await removeChapter(s.deps, b.piece.id, { sectionId: b.sectionId, held: [] })
    await b.save({ words: MINE, title: 'The' }, { from: [{ words: '', title: '' }] })
    await b.save({ words: MINE, title: 'The harbour' }, { from: [{ words: MINE, title: 'The' }] })
    expect(await b.kept()).toEqual([])
    expect((await b.moments()).at(-1)).toMatchObject({ content: MINE, title: '' })
  })

  it('a closed page’s words for a chapter that left, written from what is stored for it, become its text and not a moment', async () => {
    const s = setup()
    const b = await book(s)
    await emptied(s, b)
    await removeChapter(s.deps, b.piece.id, { sectionId: b.sectionId, held: [] })
    const without = (await storedPiece(s.deps, b.piece.id))!.sections
    await b.save({ words: MINE, title: '' }, { from: [{ words: '', title: '' }] })
    const saved = await b.late({ words: `${MINE} And on.`, title: '' }, { from: [{ words: MINE, title: '' }] })
    expect(saved).toMatchObject({ stored: true })
    expect(saved.kept).toBeUndefined()
    expect(await b.kept()).toEqual([])
    expect((await b.moments()).at(-1)).toMatchObject({ content: `${MINE} And on.` })
    expect((await storedPiece(s.deps, b.piece.id))!.sections).toEqual(without)
  })

  it('no two outlines of the piece, and no two versions of a section, ever share a place in their order', async () => {
    const s = setup()
    const b = await book(s)
    await emptied(s, b)
    await removeChapter(s.deps, b.piece.id, { sectionId: b.sectionId, held: [] })
    // Other words stored for the chapter that left, a rename not yet in a moment, and a title typed on its open page.
    await b.save({ words: THEIRS, title: '' }, { from: [{ words: '', title: '' }] })
    await renameSection(s.deps, b.piece, b.second, 'Two, renamed')
    await b.save({ words: MINE, title: 'Typed there' }, { from: [{ words: '', title: '' }] })
    await b.late({ words: `${MINE} Late.`, title: 'Typed late' }, { from: [{ words: '', title: '' }] })
    const outlines = await s.store.transaction((tx) => tx.outlinesOf(b.piece.id))
    expect(new Set(outlines.map((o) => o.seq)).size).toBe(outlines.length)
    for (const id of [b.sectionId, b.second]) {
      const versions = await b.versions(id)
      expect(new Set(versions.map((v) => v.seq)).size).toBe(versions.length)
    }
  })

  it('late words for a chapter that left, under the title it left with, are not kept twice', async () => {
    const s = setup()
    const b = await book(s)
    await emptied(s, b)
    await removeChapter(s.deps, b.piece.id, { sectionId: b.sectionId, held: [] })
    const late = () => b.late({ words: MINE, title: '' }, { from: [{ words: START, title: '' }] })
    expect(await late()).toMatchObject({ stored: false, kept: 'words' })
    const once = await b.versions()
    const outlines = await s.store.transaction((tx) => tx.outlinesOf(b.piece.id))
    s.clock.pass(MIN)
    expect(await late()).toMatchObject({ stored: false, kept: 'words' })
    expect(await b.versions()).toEqual(once)
    expect(await s.store.transaction((tx) => tx.outlinesOf(b.piece.id))).toEqual(outlines)
  })

  it('the book’s name and subtitle typed on the page of a chapter that left are stored, as from any page', async () => {
    const s = setup()
    const b = await book(s)
    await emptied(s, b)
    await removeChapter(s.deps, b.piece.id, { sectionId: b.sectionId, held: [] })
    const from = [{ words: '', title: '', subtitle: '' }]
    const saved = await b.save({ words: MINE, title: '', subtitle: 'A year by the sea' }, { from, name: 'The harbour' })
    expect(saved).toMatchObject({ stored: true })
    expect(await storedPiece(s.deps, b.piece.id)).toMatchObject({ title: 'The harbour', subtitle: 'A year by the sea' })
    expect((await storedPiece(s.deps, b.piece.id))!.sections.map((c) => c.title)).toEqual(['Two'])
    // A late save written from what is stored: its name is stored as given, and its subtitle with its words.
    const then = [{ words: MINE, title: '', subtitle: 'A year by the sea' }]
    await b.late({ words: MINE, title: '', subtitle: 'Two years by the sea' }, { from: then, name: 'The harbour, again' })
    expect(await storedPiece(s.deps, b.piece.id)).toMatchObject({ title: 'The harbour, again', subtitle: 'Two years by the sea' })
    expect(await b.kept()).toEqual([])
  })

  it('a late save for a chapter that left does not go over a newer subtitle: both are kept, as anywhere', async () => {
    const s = setup()
    const b = await book(s)
    await emptied(s, b)
    await removeChapter(s.deps, b.piece.id, { sectionId: b.sectionId, held: [] })
    await setSubtitle(s.deps, b.piece, 'Stored since')
    s.clock.pass(MIN)
    const saved = await b.late({ words: '', title: '', subtitle: 'Typed late' }, { from: [{ words: '', title: '', subtitle: '' }], name: 'Typed late too' })
    expect(saved).toMatchObject({ stored: false, kept: 'titles' })
    expect(await storedPiece(s.deps, b.piece.id)).toMatchObject({ title: '', subtitle: 'Stored since' })
    const outlines = await s.store.transaction((tx) => tx.outlinesOf(b.piece.id))
    expect(outlines.some((o) => o.subtitle === 'Typed late' && o.title === 'Typed late too')).toBe(true)
    // The open page of a window that holds the piece stays the book's, and what was stored is kept.
    await b.save({ words: '', title: '', subtitle: 'Typed here' }, { from: [{ words: '', title: '', subtitle: '' }] })
    expect((await storedPiece(s.deps, b.piece.id))!.subtitle).toBe('Typed here')
  })

  it('other words stored for a chapter that left are kept before its open page writes on', async () => {
    const s = setup()
    const b = await book(s)
    await emptied(s, b)
    await removeChapter(s.deps, b.piece.id, { sectionId: b.sectionId, held: [] })
    await b.save({ words: THEIRS, title: '' }, { from: [{ words: '', title: '' }] })
    expect(await b.save({ words: MINE, title: '' }, { from: [{ words: '', title: '' }] })).toMatchObject({ stored: true, kept: 'words' })
    expect((await b.kept()).map((m) => m.content)).toEqual([THEIRS])
    expect((await b.moments()).at(-1)).toMatchObject({ content: MINE })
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

  it('does not go over what a split wrote, or a rejoin', async () => {
    const s = setup()
    const b = await book(s)
    const whole = `${START} The gulls.`
    await b.elsewhere(whole)
    await startChapterAt(s.deps, b.piece.id, { sectionId: b.sectionId, whole, before: START, after: ' The gulls.', title: '', newSectionId: 'new' })
    await b.late({ words: `${whole} Typed late.` }, { from: [{ words: whole, title: 'One' }] })
    expect(await b.text()).toBe(START)
    expect(await b.text('new')).toBe(' The gulls.')
    const piece = (await storedPiece(s.deps, b.piece.id))!
    const draft: Piece = { ...piece }
    await rejoinChapter(s.deps, b.piece.id, {
      sectionId: 'new',
      into: b.sectionId,
      whole: ' The gulls.',
      seam: { front: 'apart', ending: START, raw: false, escaped: false },
    })
    const joined = await b.text()
    const page = { draft, sectionId: 'new', from: [{ words: ' The gulls.', title: '' }], open: () => false }
    // Written from what the chapter left with: they are its text, out of the book, where the Time Machine has it.
    await savePage(s.deps, { ...page, holds: { words: ' The gulls. Typed late.', title: '' } })
    expect(await b.text()).toBe(joined)
    expect((await b.moments('new')).at(-1)).toMatchObject({ content: ' The gulls. Typed late.' })
    expect(await b.kept('new')).toEqual([])
    // Written from anything else, they are a kept moment of it.
    await savePage(s.deps, { ...page, holds: { words: 'Other words.', title: '' } })
    expect((await b.kept('new')).map((m) => m.content)).toEqual(['Other words.'])
    expect((await b.moments('new')).at(-1)).toMatchObject({ content: ' The gulls. Typed late.' })
    expect(await b.text()).toBe(joined)
    expect((await storedPiece(s.deps, b.piece.id))!.sections.map((c) => c.sectionId)).toEqual([b.sectionId, b.second])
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
