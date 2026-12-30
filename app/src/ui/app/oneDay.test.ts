import { afterEach, describe, expect, it } from 'vitest'
import { withDay } from '../../domain/pieces'
import { printOf } from '../../domain/savePage'
import { closeApp, startApp } from './testWindows'

// A day is its date (docs/decisions/0020, #179): a page, or words put aside, for a journal's day not stored yet, when
// the journal has got that date under another id meanwhile.

const THEIRS = 'Rain on the quay.'
const MINE = 'Fog, and no ferry.'
const LINE = 'Other words from this day are kept in the Time Machine.'

afterEach(closeApp)

/** A page open on today, which nothing stores yet; then the journal gets today from somewhere no window hears of. */
async function todayTwice(theirs = THEIRS) {
  const app = await startApp('journal')
  const window = await app.window()
  const page = await window.open()
  expect(page.holds().markdown).toBe('')
  await app.storeToday(theirs)
  return { app, window, page }
}

describe('a page open on a day the journal got under another id', () => {
  it('keeps its words as the text, says once that others are kept, and lists the day once', async () => {
    const { app, page } = await todayTwice()
    page.type({ markdown: MINE })
    await app.later(1500)
    expect(await app.today()).toEqual([{ text: MINE, kept: [THEIRS] }])
    expect(page.says()).toBe(LINE)
    expect(page.contents()).toHaveLength(3)
    await app.later(10_000)
    expect(page.says()).toBeNull()

    // It goes on saving there, with no moment kept at each save.
    for (const more of [' Then it came.', ' And left.']) {
      page.type({ markdown: `${page.holds().markdown}${more}` })
      await app.later(6000)
      expect(page.says()).toBeNull()
    }
    expect(await app.today()).toEqual([{ text: `${MINE} Then it came. And left.`, kept: [THEIRS] }])
    expect(page.contents()).toHaveLength(3)
  })

  /** How long before the page hears: at once, or with a second save of it tried meanwhile, and heard with the first. */
  const waits = [
    ['one save', 1000],
    ['two saves', 7000],
  ] as const

  it.each(waits)('is that day as soon as its words are saved there, though they were deleted before it heard of %s', async (_, ms) => {
    const { app, page } = await todayTwice()
    const answers = page.holdAnswers()
    page.type({ markdown: MINE })
    await app.later(ms)
    expect(await app.today()).toEqual([{ text: MINE, kept: [THEIRS] }])
    page.type({ markdown: '' })
    await answers.land()
    await app.later(100)
    expect(page.section()).toBe((await app.piece()).sections.at(-1)!.sectionId)
    // After a late one, "Can't save right now" goes first: once the emptied page is stored too.
    await app.later(1500)
    expect(page.says()).toBe(LINE)
    await app.later(20_000)
    expect(await app.today()).toEqual([{ text: '', kept: [THEIRS] }])
  })

  it.each(waits)('is not that day yet when an empty save lands, though something was typed before it heard of %s', async (_, ms) => {
    const { app, page } = await todayTwice()
    const own = page.section()
    const answers = page.holdAnswers()
    page.type({ markdown: '' })
    await app.later(ms)
    page.type({ markdown: 'F' })
    await answers.land()
    expect(page.section()).toBe(own)
    expect(await app.today()).toEqual([{ text: THEIRS, kept: [] }])
    await app.later(1100)
    expect(page.section()).toBe((await app.piece()).sections.at(-1)!.sectionId)
    expect(await app.today()).toEqual([{ text: 'F', kept: [THEIRS] }])
  })

  it('is that day once the first of several stuck saves lands with what it holds by then, and nothing of its own is kept', async () => {
    const { app, page } = await todayTwice()
    const saves = page.hold()
    page.type({ markdown: MINE })
    await app.later(12_000)
    page.type({ markdown: `${MINE} Then it came.` })
    await saves.land()
    await app.later(100)
    expect(page.section()).toBe((await app.piece()).sections.at(-1)!.sectionId)
    expect(page.says()).toBe(LINE)
    await app.later(20_000)
    expect(await app.today()).toEqual([{ text: `${MINE} Then it came.`, kept: [THEIRS] }])
    expect(page.saysCannotSave()).toBe(false)
  })

  it('left empty, changes nothing of that day', async () => {
    const { app, window } = await todayTwice()
    await window.leave()
    await app.launch()
    expect(await app.today()).toEqual([{ text: THEIRS, kept: [] }])
  })

  it('left while its save hangs, opens again on the words it left with', async () => {
    const { app, window, page } = await todayTwice()
    page.type({ markdown: MINE })
    await app.later(1500)
    const save = page.hold()
    page.type({ markdown: `${MINE} Then it came.` })
    await app.later(1000)
    const again = await window.open()
    expect(again.holds().markdown).toBe(`${MINE} Then it came.`)
    await save.land()
    await app.later(10_000)
    expect(await app.today()).toEqual([{ text: `${MINE} Then it came.`, kept: [THEIRS] }])
  })

  it('closed, its late save is a kept moment of that day, said on the page open there', async () => {
    const app = await startApp('journal')
    const window = await app.window()
    const page = await window.open()
    const save = page.hold()
    page.type({ markdown: MINE })
    await app.later(1000)
    const other = await window.open(app.sectionIds[0])
    await app.storeToday(THEIRS)
    await save.land()
    await app.later(1000)
    expect(await app.today()).toEqual([{ text: THEIRS, kept: [MINE] }])
    expect(other.says()).toBeNull()
    const today = await window.open()
    expect(today.holds().markdown).toBe(THEIRS)
    expect(today.says()).toBe(LINE)
  })
})

describe('words put aside for a day the journal got under another id', () => {
  /** Words of today that a window long gone put aside, for a day the journal did not have. */
  async function leftAside(theirs: string, versionBefore?: { at: number }) {
    const { app } = await todayTwice(theirs)
    const day = crypto.randomUUID()
    const { piece } = withDay({ ids: { next: () => day } }, { ...(await app.piece()), sections: (await app.piece()).sections.slice(0, 2) }, isoToday())
    const entry = { piece, pieceId: piece.id, sectionId: day, name: 'x.md', markdown: MINE, title: null, titles: {}, from: [{ print: printOf('') }] }
    if (versionBefore) localStorage.setItem(`elbowpatch.unsaved.${day}`, JSON.stringify({ ...entry, titles: undefined, from: undefined, ...versionBefore }))
    else localStorage.setItem(`elbowpatch.unsaved.${day}.gone`, JSON.stringify({ ...entry, at: Date.now(), page: 'gone' }))
    return app
  }
  const isoToday = (): string => new Date().toLocaleDateString('sv')

  it('are a kept moment of that day at launch, and its page says so', async () => {
    const app = await leftAside(THEIRS)
    const page = await (await app.launch()).open()
    expect(await app.today()).toEqual([{ text: THEIRS, kept: [MINE] }])
    expect(page.says()).toBe(LINE)
  })

  it('are its text when it is empty', async () => {
    const app = await leftAside('')
    await app.launch()
    expect(await app.today()).toEqual([{ text: MINE, kept: [] }])
  })

  it.each([
    ['older', -60_000, THEIRS, MINE],
    ['newer', 60_000, MINE, THEIRS],
  ])('left by the version before, and %s than its text, go by date as they did, and the other is kept', async (_, by, text, kept) => {
    const app = await leftAside(THEIRS, { at: Date.now() + by })
    await app.launch()
    expect(await app.today()).toEqual([{ text, kept: [kept] }])
  })

  it('are settled before that day opens', async () => {
    const app = await leftAside('')
    const page = await (await app.window()).open()
    expect(page.holds().markdown).toBe(MINE)
  })
})
