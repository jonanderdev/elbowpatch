import { describe, expect, it } from 'vitest'
import { memoryStore } from '../adapters/memory-store'
import { exportAll, FORMAT_VERSION, importArchive } from './archive'
import { bringBack, listingOf, momentsOf, momentToOpen, readingAt, sectionsAt } from './lookBack'
import { parse } from './markdown'
import type { Left } from './model'
import { joinChapter, newPiece, rejoinChapter, removeChapter, renameSection, startChapterAt, storedPiece, takeMoment, withChapter, write } from './pieces'
import { savePage } from './savePage'
import { thin } from './thinning'

// The moment before a chapter went (DESIGN.md, The Time Machine; docs/decisions/0008): every chapter's tape has a
// tick from just before each chapter that was removed and is not in the book now.

const MIN = 60_000
const DAY = 86_400_000

function setup(start = 10 * DAY, creep = 0) {
  let t = start
  let n = 0
  /** `creep`: the clock moves on by as much each time it is read, as a real one does between two moments. */
  const clock = { now: () => (t += creep), set: (v: number) => (t = v), pass: (ms: number) => (t += ms) }
  const ids = { next: () => `id${++n}` }
  const store = memoryStore()
  return { store, clock, ids, deps: { store, clock, ids } }
}
type Setup = ReturnType<typeof setup>

const yes = (): boolean => true

/** "One" written, then "Two" written, each in a moment of its own, a minute apart. */
async function oneThenTwo(s: Setup) {
  const first = newPiece(s.deps, 'book', 'en')
  const one = first.sections[0]!.sectionId
  await write(s.deps, first, one, 'One’s words.')
  await renameSection(s.deps, first, one, 'One')
  await takeMoment(s.deps, first.id)
  s.clock.pass(MIN)
  const { piece, sectionId: two } = withChapter(s.deps, (await storedPiece(s.deps, first.id))!, one)
  await write(s.deps, piece, two, 'Two’s words.')
  await renameSection(s.deps, piece, two, 'Two')
  await takeMoment(s.deps, first.id)
  s.clock.pass(MIN)
  return { id: first.id, one, two }
}

/** What the writer does today before a chapter can go: empties its words and its title, then removes it. */
async function emptyAndRemove(s: Setup, id: string, sectionId: string): Promise<void> {
  const piece = (await storedPiece(s.deps, id))!
  await write(s.deps, piece, sectionId, '')
  await renameSection(s.deps, piece, sectionId, '')
  await takeMoment(s.deps, id)
  s.clock.pass(MIN)
  expect(await removeChapter(s.deps, id, { sectionId, held: [] })).toBeDefined()
  s.clock.pass(MIN)
}

/** The chapters Contents lists as removed since, standing at a time. */
const removedAt = async (s: Setup, id: string, at: number): Promise<string[]> =>
  sectionsAt((await listingOf(s.deps, id))!, at)
    .filter((c) => c.removed)
    .map((c) => c.sectionId)

describe('the moment before a chapter went', () => {
  it('One written, Two written, emptied and removed: from One the Time Machine opens just before Two went, and Two can be brought back', async () => {
    const s = setup()
    const b = await oneThenTwo(s)
    await emptyAndRemove(s, b.id, b.two)

    const tape = await momentsOf(s.deps, b.id, b.one)
    const opens = momentToOpen(tape)!
    expect(opens).toMatchObject({ content: 'One’s words.', title: 'One', before: [b.two] })
    expect(await removedAt(s, b.id, opens.at)).toEqual([b.two])

    // Two is reached there, at the same time, and an earlier tick of its own brings its words back.
    const twos = await momentsOf(s.deps, b.id, b.two)
    expect(readingAt(twos, opens.at, '')).toMatchObject({ content: '', title: '' })
    const written = twos.find((m) => m.content === 'Two’s words.')!
    const back = await bringBack(s.deps, b.id, { sectionId: b.two, at: written.at, content: written.content, writes: yes })
    expect(back.piece.sections).toEqual([
      { sectionId: b.one, title: 'One' },
      { sectionId: b.two, title: 'Two' },
    ])
  })

  it('shows from a chapter that never changed, and from any other', async () => {
    const s = setup()
    const b = await oneThenTwo(s)
    const { piece, sectionId: three } = withChapter(s.deps, (await storedPiece(s.deps, b.id))!, b.two)
    await write(s.deps, piece, three, 'Three’s words.')
    await takeMoment(s.deps, b.id)
    s.clock.pass(MIN)
    await emptyAndRemove(s, b.id, b.two)

    for (const [chapter, words] of [
      [b.one, 'One’s words.'],
      [three, 'Three’s words.'],
    ] as const) {
      const tape = await momentsOf(s.deps, b.id, chapter)
      const ticks = tape.filter((m) => m.before)
      expect(ticks.map((m) => [m.content, m.before])).toEqual([[words, [b.two]]])
      expect(await removedAt(s, b.id, ticks[0]!.at)).toEqual([b.two])
      // It is the newest that differs from now, though the words read the same.
      expect(momentToOpen(tape)).toBe(ticks[0])
      expect(tape.at(-1)).toMatchObject({ content: words })
      expect(tape.at(-1)!.before).toBeUndefined()
    }
  })

  it('shows from a chapter added since, which reads empty there: it was not in the book yet', async () => {
    const s = setup()
    const b = await oneThenTwo(s)
    await emptyAndRemove(s, b.id, b.two)
    const { piece, sectionId: late } = withChapter(s.deps, (await storedPiece(s.deps, b.id))!, b.one)
    await write(s.deps, piece, late, 'Written since.')
    await renameSection(s.deps, piece, late, 'Late')
    await takeMoment(s.deps, b.id)

    const tape = await momentsOf(s.deps, b.id, late)
    expect(tape.map((m) => [m.content, m.before])).toEqual([
      ['', [b.two]],
      ['Written since.', undefined],
    ])
    expect(sectionsAt((await listingOf(s.deps, b.id))!, tape[0]!.at).map((c) => [c.sectionId, c.removed])).toEqual([
      [b.one, false],
      [b.two, true],
    ])
  })

  it('is one tick, not two, where the chapter on screen has a moment of that very state', async () => {
    const s = setup()
    const b = await oneThenTwo(s)
    const piece = (await storedPiece(s.deps, b.id))!
    await write(s.deps, piece, b.two, '')
    await renameSection(s.deps, piece, b.two, '')
    await takeMoment(s.deps, b.id)
    s.clock.pass(MIN)
    // Words typed in One and not in a moment yet: the moment before Two goes holds them.
    await write(s.deps, piece, b.one, 'One’s words, and more.')
    expect(await removeChapter(s.deps, b.id, { sectionId: b.two, held: [] })).toBeDefined()
    s.clock.pass(MIN)

    const tape = await momentsOf(s.deps, b.id, b.one)
    expect(tape.map((m) => [m.content, m.before])).toEqual([
      ['One’s words.', undefined],
      ['One’s words, and more.', [b.two]],
      ['One’s words, and more.', undefined],
    ])
    expect(await removedAt(s, b.id, momentToOpen(tape)!.at)).toEqual([b.two])
  })

  it('is one tick, not two, though the clock moved on between that moment and the chapter going', async () => {
    const s = setup(10 * DAY, 7)
    const b = await oneThenTwo(s)
    const piece = (await storedPiece(s.deps, b.id))!
    await write(s.deps, piece, b.two, '')
    await renameSection(s.deps, piece, b.two, '')
    await takeMoment(s.deps, b.id)
    s.clock.pass(MIN)
    await write(s.deps, piece, b.one, 'One’s words, and more.')
    expect(await removeChapter(s.deps, b.id, { sectionId: b.two, held: [] })).toBeDefined()
    s.clock.pass(MIN)

    const tape = await momentsOf(s.deps, b.id, b.one)
    expect(tape.map((m) => [m.content, m.before])).toEqual([
      ['One’s words.', undefined],
      ['One’s words, and more.', [b.two]],
      ['One’s words, and more.', undefined],
    ])
  })

  it('is a tick each for two chapters that left one after the other', async () => {
    const s = setup()
    const b = await oneThenTwo(s)
    const { piece, sectionId: three } = withChapter(s.deps, (await storedPiece(s.deps, b.id))!, b.two)
    await renameSection(s.deps, piece, three, 'Three')
    await renameSection(s.deps, piece, three, '')
    await takeMoment(s.deps, b.id)
    s.clock.pass(MIN)
    await emptyAndRemove(s, b.id, b.two)
    expect(await removeChapter(s.deps, b.id, { sectionId: three, held: [] })).toBeDefined()

    const ticks = (await momentsOf(s.deps, b.id, b.one)).filter((m) => m.before)
    // Two went first: just before Three went, the book had Three and no Two.
    expect(ticks.map((m) => m.before)).toEqual([[b.two], [three]])
    expect(await removedAt(s, b.id, ticks[0]!.at)).toEqual([b.two, three])
    expect(await removedAt(s, b.id, ticks[1]!.at)).toEqual([three])
  })

  it('is gone once the chapter is back', async () => {
    const s = setup()
    const b = await oneThenTwo(s)
    await emptyAndRemove(s, b.id, b.two)
    expect((await storedPiece(s.deps, b.id))!.left).toEqual({ [b.two]: { how: 'removed', at: expect.any(Number) } })
    const written = (await momentsOf(s.deps, b.id, b.two)).find((m) => m.content === 'Two’s words.')!
    await bringBack(s.deps, b.id, { sectionId: b.two, at: written.at, content: written.content, writes: yes })

    expect((await momentsOf(s.deps, b.id, b.one)).filter((m) => m.before)).toEqual([])
    expect((await storedPiece(s.deps, b.id))!.left).toBeUndefined()
  })
})

describe('thinning', () => {
  const HOUR = 3_600_000
  it.each([
    ['an hour', 2 * HOUR],
    ['a day', 2 * DAY],
    ['a month', 40 * DAY],
    ['a year', 400 * DAY],
    ['three years', 1100 * DAY],
  ])('never takes the tick: after %s of writing in One, it stands just before Two went, and Two comes back', async (_, age) => {
    const s = setup()
    const b = await oneThenTwo(s)
    await emptyAndRemove(s, b.id, b.two)
    const went = (await momentsOf(s.deps, b.id, b.one)).find((m) => m.before)!.at
    // One is written on and renamed, many times a period, so every outline and version that may go is there to go.
    const start = s.clock.now()
    for (let i = 1; i <= 60; i++) {
      s.clock.set(start + Math.round((age * i) / 60))
      const piece = (await storedPiece(s.deps, b.id))!
      await write(s.deps, piece, b.one, `One, written on ${i}.`)
      await renameSection(s.deps, piece, b.one, `One ${i}`)
      await takeMoment(s.deps, b.id)
    }
    s.clock.pass(HOUR)
    expect(await thin(s.deps)).toBeGreaterThan(0)

    const tick = (await momentsOf(s.deps, b.id, b.one)).filter((m) => m.before)
    expect(tick).toEqual([{ at: went, content: 'One’s words.', title: 'One', kept: false, before: [b.two] }])
    expect(await removedAt(s, b.id, went)).toEqual([b.two])
    const written = (await momentsOf(s.deps, b.id, b.two)).find((m) => m.content === 'Two’s words.')!
    const back = await bringBack(s.deps, b.id, { sectionId: b.two, at: written.at, content: written.content, listedAt: went, writes: yes })
    expect(back.piece.sections.map((c) => c.sectionId)).toEqual([b.one, b.two])
  })
})

describe('an export and import', () => {
  /** Two removed, and a half of One split off and put back by undo. */
  async function exported() {
    const s = setup()
    const b = await oneThenTwo(s)
    await emptyAndRemove(s, b.id, b.two)
    await startChapterAt(s.deps, b.id, { sectionId: b.one, whole: 'One’s words.', before: 'One’s', after: ' words.', title: '', newSectionId: 'half' })
    await takeMoment(s.deps, b.id)
    s.clock.pass(MIN)
    const seam = { front: 'apart' as const, ending: 'One’s', raw: false, escaped: false }
    await rejoinChapter(s.deps, b.id, { sectionId: 'half', into: b.one, whole: ' words.', seam })
    await takeMoment(s.deps, b.id)
    return { s, b, files: await exportAll(s.deps), tape: await momentsOf(s.deps, b.id, b.one) }
  }

  it('carry the tick, and how each chapter left', async () => {
    const { b, files, tape } = await exported()
    expect(tape.filter((m) => m.before).map((m) => m.before)).toEqual([[b.two]])
    const there = setup()
    expect(await importArchive(there.deps, files)).toEqual({ ok: true, added: 1, alreadyHere: 0 })
    expect(await momentsOf(there.deps, b.id, b.one)).toEqual(tape)
    expect((await storedPiece(there.deps, b.id))!.left).toEqual({
      [b.two]: { how: 'removed', at: expect.any(Number) },
      half: { how: 'unsplit', at: expect.any(Number) },
    })
  })

  it('carry them to a copy that comes in beside the book, under its own chapters', async () => {
    const { s, b, files, tape } = await exported()
    await write(s.deps, (await storedPiece(s.deps, b.id))!, b.one, 'Written on since the export.')
    expect(await importArchive(s.deps, files)).toEqual({ ok: true, added: 1, alreadyHere: 0 })
    const copy = (await s.store.transaction((tx) => tx.pieces())).find((p) => p.copyOf)!
    const gone = sectionsAt((await listingOf(s.deps, copy.id))!, tape.find((m) => m.before)!.at).filter((c) => c.removed)
    expect(gone).toHaveLength(1)
    const ticks = (await momentsOf(s.deps, copy.id, copy.sections[0]!.sectionId)).filter((m) => m.before)
    expect(ticks.map((m) => m.before)).toEqual([[gone[0]!.sectionId]])
    expect(
      Object.values(copy.left ?? {})
        .map((l) => l.how)
        .sort(),
    ).toEqual(['removed', 'unsplit'])
    expect(copy.left?.[gone[0]!.sectionId]?.how).toBe('removed')
    expect(Object.keys(copy.left ?? {})).not.toContain(b.two)
  })

  it('an export from before how a chapter left was kept still comes in: its removed chapter has its tick, and is one that had left the book', async () => {
    const { b, files, tape } = await exported()
    expect(FORMAT_VERSION).toBe(2)
    const older = files.map((f) => {
      if (f.path !== 'index.json') return f
      const index = JSON.parse(f.text)
      return { ...f, text: JSON.stringify({ ...index, formatVersion: 1, pieces: index.pieces.map(({ left: _, ...p }: { left?: unknown }) => p) }) }
    })
    const there = setup()
    expect(await importArchive(there.deps, older)).toEqual({ ok: true, added: 1, alreadyHere: 0 })
    const piece = (await storedPiece(there.deps, b.id))!
    expect(piece.left).toBeUndefined()
    // The half that undo put back cannot be told from a chapter removed: it has a tick too, so nothing is out of reach.
    const ticks = (await momentsOf(there.deps, b.id, b.one)).filter((m) => m.before)
    expect(ticks.map((m) => m.before)).toEqual([[b.two], ['half']])
    expect(ticks[0]!.at).toBe(tape.find((m) => m.before)!.at)
    const late = await savePage(there.deps, {
      draft: piece,
      sectionId: b.two,
      holds: { words: 'Typed late.', title: 'Two' },
      from: [{ words: 'Two’s words.', title: 'Two' }],
      open: () => false,
    })
    expect(late).toMatchObject({ stored: true, back: 'rejoined' })
  })
})

describe('undoing a split', () => {
  it('leaves no tick', async () => {
    const s = setup()
    const b = await oneThenTwo(s)
    const whole = 'One’s words.'
    await startChapterAt(s.deps, b.id, { sectionId: b.one, whole, before: 'One’s', after: ' words.', title: '', newSectionId: 'half' })
    await takeMoment(s.deps, b.id)
    s.clock.pass(MIN)
    const seam = { front: 'apart' as const, ending: 'One’s', raw: false, escaped: false }
    await rejoinChapter(s.deps, b.id, { sectionId: 'half', into: b.one, whole: ' words.', seam })
    await takeMoment(s.deps, b.id)

    expect((await storedPiece(s.deps, b.id))!.left).toEqual({ half: { how: 'unsplit', at: expect.any(Number) } })
    for (const chapter of [b.one, b.two]) expect((await momentsOf(s.deps, b.id, chapter)).filter((m) => m.before)).toEqual([])
  })
})

describe('a chapter that comes back with late words', () => {
  /** Two has left the book; `as` is what the piece says of how, or nothing, as in a book it left before that was kept. */
  async function left(as: Left['how'] | undefined, withWords: boolean) {
    const s = setup()
    const b = await oneThenTwo(s)
    if (withWords) {
      const seam = { front: 'apart' as const, ending: 'One’s words.', raw: false, escaped: false }
      await rejoinChapter(s.deps, b.id, { sectionId: b.two, into: b.one, whole: 'Two’s words.', seam })
      await takeMoment(s.deps, b.id)
    } else await emptyAndRemove(s, b.id, b.two)
    await s.store.transaction(async (tx) => {
      const { left: marks, ...piece } = (await tx.piece(b.id))!
      await tx.putPiece(as ? { ...piece, left: { [b.two]: { how: as, at: marks![b.two]!.at } } } : piece)
    })
    const draft = (await storedPiece(s.deps, b.id))!
    const late = () =>
      savePage(s.deps, {
        draft,
        sectionId: b.two,
        holds: { words: 'Typed late.', title: 'Two' },
        from: [{ words: 'Two’s words.', title: 'Two' }],
        open: () => false,
      })
    return { s, b, late }
  }

  it.each([
    ['removed', false, 'removed'],
    ['removed', true, 'removed'],
    ['joined', true, 'rejoined'],
    ['unsplit', true, 'rejoined'],
    ['unsplit', false, 'rejoined'],
    [undefined, true, 'rejoined'],
    [undefined, false, 'rejoined'],
  ] as const)('having left as %s, with words: %s, is said to be one that was %s', async (as, withWords, said) => {
    const { s, b, late } = await left(as, withWords)
    expect(await late()).toMatchObject({ stored: true, back: said })
    const piece = (await storedPiece(s.deps, b.id))!
    expect(piece.sections.map((c) => c.sectionId)).toEqual([b.one, b.two])
    expect(piece.left).toBeUndefined()
    expect((await momentsOf(s.deps, b.id, b.one)).filter((m) => m.before)).toEqual([])
  })
})

describe('a mark an older window left behind', () => {
  /**
   * Two leaves and the book says how. Then a window from before that was kept brings it back and takes it out again:
   * it copies the piece whole, so what the book says of Two stays, and is no longer true of how it left.
   */
  async function leftAgainUnmarked(how: 'removed' | 'unsplit') {
    const s = setup()
    const b = await oneThenTwo(s)
    if (how === 'removed') await emptyAndRemove(s, b.id, b.two)
    else {
      const seam = { front: 'apart' as const, ending: 'One’s words.', raw: false, escaped: false }
      await rejoinChapter(s.deps, b.id, { sectionId: b.two, into: b.one, whole: 'Two’s words.', seam })
      await takeMoment(s.deps, b.id)
      s.clock.pass(MIN)
    }
    const put = (sections: (piece: NonNullable<Awaited<ReturnType<typeof storedPiece>>>) => { sectionId: string; title: string }[]) =>
      s.store.transaction(async (tx) => {
        const piece = (await tx.piece(b.id))!
        await tx.putPiece({ ...piece, sections: sections(piece), updatedAt: s.clock.now() })
      })
    await put((piece) => [...piece.sections, { sectionId: b.two, title: 'Two' }])
    await takeMoment(s.deps, b.id)
    s.clock.pass(MIN)
    await put((piece) => piece.sections.filter((c) => c.sectionId !== b.two))
    await takeMoment(s.deps, b.id)
    s.clock.pass(MIN)
    expect((await storedPiece(s.deps, b.id))!.left?.[b.two]?.how).toBe(how)
    return { s, b }
  }

  it('that says an undone split, of a chapter that has been in the book since: it is not known how it left, and it has its tick', async () => {
    const { s, b } = await leftAgainUnmarked('unsplit')
    const ticks = (await momentsOf(s.deps, b.id, b.one)).filter((m) => m.before)
    expect(ticks.map((m) => m.before)).toEqual([[b.two]])
    expect(await removedAt(s, b.id, ticks[0]!.at)).toEqual([b.two])
  })

  it('that says removed, of a chapter that has been in the book since: late words bring back one that had left the book', async () => {
    const { s, b } = await leftAgainUnmarked('removed')
    const late = await savePage(s.deps, {
      draft: (await storedPiece(s.deps, b.id))!,
      sectionId: b.two,
      holds: { words: 'Typed late.', title: 'Two' },
      from: [{ words: 'Two’s words.', title: 'Two' }],
      open: () => false,
    })
    expect(late).toMatchObject({ stored: true, back: 'rejoined' })
  })
})

describe('a chapter joined to the one before with Backspace', () => {
  /** One and Two, and a Three after them, so a chapter that took no part has a tape too. */
  async function three(s: Setup) {
    const b = await oneThenTwo(s)
    const { piece, sectionId } = withChapter(s.deps, (await storedPiece(s.deps, b.id))!, b.two)
    await write(s.deps, piece, sectionId, 'Three’s words.')
    await renameSection(s.deps, piece, sectionId, 'Three')
    await takeMoment(s.deps, b.id)
    s.clock.pass(MIN)
    return { ...b, three: sectionId }
  }
  const textOf = async (s: Setup, sectionId: string): Promise<string> => (await s.store.transaction((tx) => tx.working(sectionId)))!.content
  const everything = (s: Setup, b: { id: string; one: string; two: string }) =>
    s.store.transaction(async (tx) => ({
      piece: await tx.piece(b.id),
      working: await tx.workingOf(b.id),
      versions: [...(await tx.versionsOf(b.one)), ...(await tx.versionsOf(b.two))],
      outlines: await tx.outlinesOf(b.id),
    }))

  it('its text follows as its own paragraphs, its title first as a plain one, and the chapter leaves the book', async () => {
    const s = setup()
    const b = await oneThenTwo(s)
    const joined = await joinChapter(s.deps, b.id, { sectionId: b.two, into: b.one, whole: 'Two’s words.' })
    expect(joined).toMatchObject({ sectionId: b.one, content: 'One’s words.\n\nTwo\n\nTwo’s words.', joined: true })
    expect(await textOf(s, b.one)).toBe('One’s words.\n\nTwo\n\nTwo’s words.')
    expect(joined.piece.sections).toEqual([{ sectionId: b.one, title: 'One' }])
    expect(joined.piece.words).toEqual({ [b.one]: 5 })
  })

  it('a pull quote and marks stay as they were', async () => {
    const s = setup()
    const b = await oneThenTwo(s)
    const whole = '> Salt on the *windows*.\n\nAnd the **rail**.'
    await write(s.deps, (await storedPiece(s.deps, b.id))!, b.two, whole)
    const { content } = await joinChapter(s.deps, b.id, { sectionId: b.two, into: b.one, whole })
    expect(content).toBe(`One’s words.\n\nTwo\n\n${whole}`)
    expect(parse(content).slice(2)).toEqual(parse(whole))
  })

  it('a title that would read as Markdown stays the words it was, in a plain paragraph', async () => {
    const s = setup()
    const b = await oneThenTwo(s)
    await renameSection(s.deps, (await storedPiece(s.deps, b.id))!, b.two, '# Two, *again*')
    const { content } = await joinChapter(s.deps, b.id, { sectionId: b.two, into: b.one, whole: 'Two’s words.' })
    expect(parse(content)[1]).toEqual({ type: 'paragraph', spans: [{ text: '# Two, *again*', marks: [] }] })
    expect(parse(content)).toHaveLength(3)
  })

  it('the place is at the join: the end of what the chapter before held', async () => {
    const s = setup()
    const b = await oneThenTwo(s)
    const { piece } = await joinChapter(s.deps, b.id, { sectionId: b.two, into: b.one, whole: 'Two’s words.' })
    expect(piece.place).toMatchObject({ sectionId: b.one, paragraph: 0, offset: 'One’s words.'.length, caret: true })
  })

  it('every chapter’s tape has the moment from just before, with the chapter removed since, and the book says it was joined', async () => {
    const s = setup()
    const b = await three(s)
    const { piece } = await joinChapter(s.deps, b.id, { sectionId: b.two, into: b.one, whole: 'Two’s words.' })
    expect(piece.left).toEqual({ [b.two]: { how: 'joined', at: expect.any(Number) } })
    // Straight after, and once the moment that follows has been taken.
    for (const after of [false, true]) {
      if (after) await takeMoment(s.deps, b.id)
      for (const [chapter, content] of [
        [b.one, 'One’s words.'],
        [b.three, 'Three’s words.'],
      ] as const) {
        const ticks = (await momentsOf(s.deps, b.id, chapter)).filter((m) => m.before)
        expect(ticks).toEqual([expect.objectContaining({ content, before: [b.two] })])
        expect(await removedAt(s, b.id, ticks[0]!.at)).toEqual([b.two])
        expect(readingAt(await momentsOf(s.deps, b.id, b.two), ticks[0]!.at, '')).toMatchObject({ content: 'Two’s words.', title: 'Two' })
      }
    }
    // The Time Machine opens on it: it differs from now.
    const tape = await momentsOf(s.deps, b.id, b.three)
    expect(momentToOpen(tape)).toBe(tape.find((m) => m.before))
  })

  it('an empty chapter joins with nothing added, and has its tick', async () => {
    const s = setup()
    const b = await oneThenTwo(s)
    const piece = (await storedPiece(s.deps, b.id))!
    await write(s.deps, piece, b.two, '')
    await renameSection(s.deps, piece, b.two, '')
    const joined = await joinChapter(s.deps, b.id, { sectionId: b.two, into: b.one, whole: '' })
    expect(joined).toMatchObject({ content: 'One’s words.', joined: true })
    expect(joined.piece.sections.map((c) => c.sectionId)).toEqual([b.one])
    expect((await momentsOf(s.deps, b.id, b.one)).filter((m) => m.before).map((m) => m.before)).toEqual([[b.two]])
  })

  it('asked again once it is stored, as after storage dropped with the answer on its way, it is still a join, at the same place, and nothing more is written', async () => {
    const s = setup()
    const b = await three(s)
    const first = await joinChapter(s.deps, b.id, { sectionId: b.two, into: b.one, whole: 'Two’s words.' })
    const once = await everything(s, b)
    const again = await joinChapter(s.deps, b.id, { sectionId: b.two, into: b.one, whole: 'Two’s words.' })
    expect(again).toEqual(first)
    expect(again.joined).toBe(true)
    expect(await everything(s, b)).toEqual(once)
  })

  it('a chapter never stored joins nothing: the chapter before is as it was, and nothing is written', async () => {
    const s = setup()
    const b = await oneThenTwo(s)
    const before = await everything(s, b)
    const joined = await joinChapter(s.deps, b.id, { sectionId: 'never-stored', into: b.two, whole: '' })
    expect(joined).toMatchObject({ sectionId: b.two, content: 'Two’s words.', joined: false })
    expect(await everything(s, b)).toEqual(before)
  })

  it('is refused, with nothing changed, unless the words are what is stored and the chapter it joins stands right before it', async () => {
    const s = setup()
    const b = await three(s)
    const before = await everything(s, b)
    await expect(joinChapter(s.deps, b.id, { sectionId: b.two, into: b.one, whole: 'Not stored yet.' })).rejects.toThrow()
    await expect(joinChapter(s.deps, b.id, { sectionId: b.three, into: b.one, whole: 'Three’s words.' })).rejects.toThrow()
    await expect(joinChapter(s.deps, b.id, { sectionId: b.one, into: b.two, whole: 'One’s words.' })).rejects.toThrow()
    expect(await everything(s, b)).toEqual(before)
  })

  it('late words bring it back as a chapter that had left the book, not as one removed', async () => {
    const s = setup()
    const b = await oneThenTwo(s)
    const draft = (await storedPiece(s.deps, b.id))!
    await joinChapter(s.deps, b.id, { sectionId: b.two, into: b.one, whole: 'Two’s words.' })
    const late = await savePage(s.deps, {
      draft,
      sectionId: b.two,
      holds: { words: 'Typed late.', title: 'Two' },
      from: [{ words: 'Two’s words.', title: 'Two' }],
      open: () => false,
    })
    expect(late).toMatchObject({ stored: true, back: 'rejoined' })
    expect((await storedPiece(s.deps, b.id))!.sections.map((c) => c.sectionId)).toEqual([b.one, b.two])
  })
})
