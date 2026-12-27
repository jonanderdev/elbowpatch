import { afterEach, describe, expect, it } from 'vitest'
import type { Kind } from '../../domain/model'
import { closeApp, START, startApp, type TestApp, type TestPage } from './testWindows'

// What the page says when a save kept both (docs/decisions/0020): one calm line, once, in the window that holds the
// piece, whichever window the words came from.

const FIRST = `${START} Typed in the first window.`
const SECOND = `${START} Written in the second window.`
const other = (section: string): string => `Other words from this ${section} are kept in the Time Machine.`
const REMOVED = "A chapter you removed is back. It had words that weren't saved yet."
const REJOINED = "A chapter that had left the book is back. It had words that weren't saved yet."

afterEach(closeApp)

/** The first window's save hangs; the second takes the piece and writes. */
async function twoWindows(kind: Kind = 'book') {
  const app = await startApp(kind)
  const first = await app.window()
  const late = await first.open(app.sectionIds[0])
  const save = late.hold()
  late.type({ markdown: FIRST })
  await app.later(1000)
  const second = await app.window()
  const page = await second.take(app.sectionIds[0])
  page.type({ markdown: SECOND })
  await app.later(1500)
  expect(await app.text()).toBe(SECOND)
  return { app, first, late, save, second, page }
}

/** What a page says, each line once, for as long as it is watched. */
async function heard(app: TestApp, page: TestPage, ms: number): Promise<string[]> {
  const lines: string[] = []
  let last: string | null = null
  for (let at = 0; at < ms; at += 100) {
    const line = page.says()
    if (line && line !== last) lines.push(line)
    last = line
    await app.later(100)
  }
  return lines
}

describe('other words were kept', () => {
  for (const [kind, section] of [
    ['book', 'chapter'],
    ['journal', 'day'],
    ['essay', 'essay'],
  ] as const)
    it(`the open page says so in the window that holds the ${kind}, once, and the words are there`, async () => {
      const { app, late, save, page } = await twoWindows(kind)
      await save.land()
      await app.later(100)
      expect(page.says()).toBe(other(section))
      expect(late.says()).toBeNull()
      expect(await app.keptMoments()).toEqual([FIRST])
      expect(page.holds().markdown).toBe(SECOND)
      await app.later(4000)
      expect(page.says()).toBeNull()
      expect(await heard(app, page, 30_000)).toEqual([])
    })

  it('with that section closed, it waits until it opens, also after a relaunch', async () => {
    const { app, save, second } = await twoWindows()
    const elsewhere = await second.open(app.sectionIds[1])
    await save.land()
    expect(await heard(app, elsewhere, 10_000)).toEqual([])
    const launched = await app.launch()
    expect(await heard(app, await launched.open(app.sectionIds[1]), 10_000)).toEqual([])
    expect(await heard(app, await launched.open(app.sectionIds[0]), 10_000)).toEqual([other('chapter')])
    expect(await heard(app, await (await app.launch()).open(app.sectionIds[0]), 10_000)).toEqual([])
  })

  it('words a dead window put aside: settled at launch, they are said on the page that opens', async () => {
    const { app } = await twoWindows()
    const launched = await app.launch()
    expect(await app.keptMoments()).toEqual([FIRST])
    expect(await heard(app, await launched.open(app.sectionIds[0]), 10_000)).toEqual([other('chapter')])
  })

  it('words settled while the app runs, on the page open then', async () => {
    const { app, first, page } = await twoWindows()
    first.close()
    expect(await heard(app, page, 20_000)).toEqual([other('chapter')])
    expect(await app.keptMoments()).toEqual([FIRST])
  })

  it('stored words this page wrote over are said too', async () => {
    const { app, page } = await twoWindows()
    const mine = page.hold()
    page.type({ markdown: `${SECOND} And on.` })
    await app.later(1000)
    // The first window woke up believing it still held the piece: what it stored is not what this page wrote from.
    await app.store(FIRST)
    await mine.land()
    await app.later(100)
    expect(page.says()).toBe(other('chapter'))
    expect(await app.keptMoments()).toEqual([FIRST])
  })

  it('a lost day joined to this one just after the page read it is said as any other (#178)', async () => {
    const app = await startApp('journal')
    const page = await (await app.window()).open(app.sectionIds[0])
    const joined = `${START}\n\nThe lost day.`
    await app.store(joined)
    page.type({ markdown: FIRST })
    expect(await heard(app, page, 10_000)).toEqual([other('day')])
    expect(await app.text()).toBe(FIRST)
    expect(await app.keptMoments()).toEqual([joined])
  })

  it('stored words this page wrote over are said though they were a kept moment before, also while the writer types on', async () => {
    const app = await startApp('journal')
    const page = await (await app.window()).open(app.sectionIds[0])
    await app.leftAside(SECOND, 'something else')
    expect(await heard(app, page, 15_000)).toEqual([other('day')])
    await app.store(SECOND)
    const save = page.hold()
    page.type({ markdown: FIRST })
    await app.later(1000)
    page.type({ markdown: `${FIRST} And on.` })
    await app.later(1000)
    await save.land()
    expect(await heard(app, page, 10_000)).toEqual([other('day')])
    expect(await app.keptMoments()).toEqual([SECOND])
  })

  it('several at once are one line', async () => {
    const { app, first, page } = await twoWindows()
    first.close()
    await app.leftAside(`${START} From a third.`, START)
    await app.leftAside(`${START} From a fourth.`, START)
    expect(await heard(app, page, 30_000)).toEqual([other('chapter')])
    expect((await app.keptMoments()).sort()).toEqual([`${START} From a fourth.`, `${START} From a third.`, FIRST].sort())
  })
})

describe('it says nothing', () => {
  it('when an emptied text was kept', async () => {
    const app = await startApp()
    await app.store(SECOND)
    const page = await (await app.window()).open(app.sectionIds[0])
    await app.leftAside(' ', START)
    expect(await heard(app, page, 15_000)).toEqual([])
    expect(await app.keptMoments()).toEqual([' '])
  })

  it('when only a title was kept', async () => {
    const app = await startApp()
    const page = await (await app.window()).open(app.sectionIds[0])
    const save = page.hold()
    page.type({ title: 'Mine' })
    await app.later(1000)
    await app.retitle('Theirs')
    await save.land()
    expect(await heard(app, page, 10_000)).toEqual([])
  })

  it('when words were stored as any are', async () => {
    const app = await startApp()
    const window = await app.window()
    const page = await window.open(app.sectionIds[0])
    page.type({ markdown: FIRST })
    expect(await heard(app, page, 10_000)).toEqual([])
    expect(await heard(app, await window.open(app.sectionIds[1]), 10_000)).toEqual([])
  })
})

describe('it waits its turn', () => {
  it('behind "Open in another window"', async () => {
    const { app, first, second, late, save } = await twoWindows()
    await second.leave()
    const third = await second.open(app.sectionIds[1])
    await save.land()
    expect(await heard(app, late, 6000)).toEqual([])
    expect(await heard(app, third, 6000)).toEqual([])
    expect(await heard(app, await first.take(app.sectionIds[0]), 10_000)).toEqual([other('chapter')])
  })

  it('behind "Can\'t save right now", and is then said in full', async () => {
    const { app, save, page } = await twoWindows()
    const mine = page.hold()
    page.type({ markdown: `${SECOND} And on.` })
    await app.later(1000)
    await mine.refuse()
    await app.later(100)
    await save.land()
    await app.later(1000)
    expect(page.saysCannotSave()).toBe(true)
    expect(page.says()).toBeNull()
    expect(await heard(app, page, 20_000)).toEqual([other('chapter')])
  })

  it('cut short by "Can\'t save right now", it is said again', async () => {
    const { app, save, page } = await twoWindows()
    await save.land()
    await app.later(100)
    expect(page.says()).toBe(other('chapter'))
    const mine = page.hold()
    page.type({ markdown: `${SECOND} And on.` })
    await app.later(1000)
    await mine.refuse()
    await app.later(100)
    expect([page.saysCannotSave(), page.says()]).toEqual([true, null])
    expect(await heard(app, page, 20_000)).toEqual([other('chapter')])
  })

  it('in a tab behind another, until the writer comes back to it', async () => {
    const { app, save, second, page } = await twoWindows()
    second.hide()
    await save.land()
    expect(await heard(app, page, 10_000)).toEqual([])
    second.show()
    expect(await heard(app, page, 10_000)).toEqual([other('chapter')])
  })
})

describe('a chapter that had left the book came back', () => {
  /** The first window's save of the second chapter hangs, the chapter leaves, and the second window writes the book. */
  async function chapterLeft(how: 'removed' | 'rejoined') {
    const app = await startApp()
    const first = await app.window()
    const late = await first.open(app.sectionIds[1])
    const save = late.hold()
    late.type({ markdown: 'Typed before it left.' })
    await app.later(1000)
    await app.chapterLeaves(how)
    const second = await app.window()
    const page = await second.take(app.sectionIds[0])
    expect(page.contents()).toEqual([0])
    return { app, first, save, second, page }
  }

  for (const [how, line] of [
    ['removed', REMOVED],
    ['rejoined', REJOINED],
  ] as const)
    it(`${how}: said on the page open in the window that holds the book, with the chapter in every window's Contents, and the page as it was`, async () => {
      const { app, save, second, page } = await chapterLeft(how)
      const reads = await (await app.window()).open(app.sectionIds[0])
      const held = page.holds()
      await save.land()
      await app.later(100)
      expect(page.says()).toBe(line)
      expect(reads.says()).toBeNull()
      expect([page.contents(), reads.contents()]).toEqual([
        [0, 1],
        [0, 1],
      ])
      expect(page.holds()).toEqual(held)
      await app.later(4000)
      expect(await heard(app, page, 10_000)).toEqual([])
      // Instead of the other line, not before it: the chapter's own page has nothing more to say.
      expect(await heard(app, await second.open(app.sectionIds[1]), 10_000)).toEqual([])
    })

  it('by words put aside, with no page of the book open: said on the next to open, after a relaunch', async () => {
    const { app } = await chapterLeft('removed')
    await app.launch()
    const launched = await app.launch()
    const page = await launched.open(app.sectionIds[0])
    expect(page.contents()).toEqual([0, 1])
    expect(await heard(app, page, 10_000)).toEqual([REMOVED])
  })

  it('and left again before a page could say it: it is not said', async () => {
    const { app, second, save } = await chapterLeft('removed')
    await second.leave()
    await save.land()
    await app.later(100)
    await app.chapterLeaves('removed')
    expect(await heard(app, await second.open(app.sectionIds[0]), 10_000)).toEqual([])
  })

  it('and other words of the open chapter were kept by another save: each is said, one after the other', async () => {
    const { app, page, save } = await chapterLeft('removed')
    page.type({ markdown: SECOND })
    await app.later(1500)
    await app.leftAside(FIRST, START)
    await save.land()
    expect(await heard(app, page, 30_000)).toEqual([REMOVED, other('chapter')])
  })
})

it('a closed page’s stuck save that lands long after its words were settled as a kept moment does not say them again', async () => {
  const app = await startApp()
  const window = await app.window()
  const page = await window.open(app.sectionIds[0])
  const save = page.hold()
  page.type({ markdown: FIRST })
  await app.later(1000)
  await app.store(SECOND)
  await window.leave()
  const again = await window.open(app.sectionIds[0])
  expect(await heard(app, again, 15_000)).toEqual([other('chapter')])
  await save.land()
  expect(await heard(app, again, 15_000)).toEqual([])
  expect(await app.keptMoments()).toEqual([FIRST])
})

describe('a closed page’s stuck save lands after its words were settled as the text, and written on since', () => {
  async function lands(): Promise<{ kept: string[]; lines: string[] }> {
    const app = await startApp()
    const window = await app.window()
    const page = await window.open(app.sectionIds[0])
    const save = page.hold()
    page.type({ markdown: FIRST })
    await app.later(1000)
    await window.leave()
    // Words put aside are settled as the section opens.
    const again = await window.open(app.sectionIds[0])
    expect(await app.text()).toBe(FIRST)
    again.type({ markdown: `${FIRST} And on.` })
    await app.later(1500)
    expect(await app.text()).toBe(`${FIRST} And on.`)
    await save.land()
    const lines = await heard(app, again, 15_000)
    return { kept: await app.keptMoments(), lines }
  }

  it('its words are kept', async () => {
    expect((await lands()).kept).toEqual([FIRST])
  })
  it('and said', async () => {
    expect((await lands()).lines).toEqual([other('chapter')])
  })
})
