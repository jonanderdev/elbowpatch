import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { closeApp, START, startApp, type TestApp, type TestPage, type TestWindow } from './testWindows'

// A page that lost the piece to another window, and stays open (0020, A page still open elsewhere): once its last words
// are put aside it lets go of them, and the window that writes the piece settles them as it does a closed page's.

let app: TestApp
beforeEach(async () => {
  vi.useFakeTimers()
  app = await startApp()
})
afterEach(() => {
  closeApp()
  vi.useRealTimers()
})

const FIRST = `${START} From the first.`
const SECOND = `${START} From the second.`
/** One round of settling what is put aside, and a little more. */
const ROUND = 6000

/** A save of the first window is stuck as the second takes the piece. Both stay open. */
async function lost(what: Parameters<TestPage['type']>[0] = { markdown: FIRST }) {
  const one = await app.window()
  const first = await one.take()
  const save = first.hold()
  first.type(what)
  await app.later(1500)
  const two = await app.window()
  const second = await two.take()
  return { one, first, save, two, second }
}
const waits = async (window: TestWindow): Promise<boolean> => (await app.everywhere()).length > 0 && window.librarySaysCannotSave()

describe('a save stuck as another window took the piece, with its window still open', () => {
  it('its words are the text within one round of settling, when nothing else was written', async () => {
    const { two } = await lost()
    await app.later(ROUND)
    expect(await app.text()).toBe(FIRST)
    expect(await app.keptMoments()).toEqual([])
    expect(await waits(two)).toBe(false)
  })

  it('or a kept moment, when the other window has written: its text stays', async () => {
    const { two, second } = await lost()
    second.type({ markdown: SECOND })
    await app.later(1500)
    await app.later(ROUND)
    expect(await app.text()).toBe(second.holds().markdown)
    expect([await app.text(), ...(await app.keptMoments())]).toContain(FIRST)
    expect(await waits(two)).toBe(false)
  })

  it('words typed at the last instant, with no save asked for them yet, are among them', async () => {
    const { first, two } = await (async () => {
      const one = await app.window()
      const first = await one.take()
      first.hold()
      first.type({ markdown: FIRST })
      await app.later(1500)
      const two = await app.window()
      const taking = two.take()
      first.type({ markdown: `${FIRST} And the last.` })
      await taking
      return { first, two }
    })()
    await app.later(ROUND)
    expect(first.holds().markdown).toBe(`${FIRST} And the last.`)
    expect(await app.text()).toBe(`${FIRST} And the last.`)
    expect(await waits(two)).toBe(false)
  })

  it('landing after they were settled changes nothing, and keeps nothing, though the other window has written on', async () => {
    const { save, second } = await lost()
    await app.later(ROUND)
    expect(await app.text()).toBe(FIRST)
    second.type({ markdown: `${FIRST} And on, in the second.` })
    await app.later(1500)
    const text = await app.text()
    const kept = await app.keptMoments()
    await save.land()
    await app.later(20_000)
    expect(await app.text()).toBe(text)
    expect(await app.keptMoments()).toEqual(kept)
  })
})

describe('words of a page that lost the piece are kept once, under the name typed with them', () => {
  it('by a save that lands late, and by whoever settles them (F19)', async () => {
    const { save, second } = await lost({ markdown: FIRST, bookTitle: 'Typed name' })
    second.type({ markdown: SECOND, bookTitle: 'Second name' })
    await save.land()
    await app.later(20_000)
    const all = [await app.text(), ...(await app.keptMoments())]
    expect(all.filter((words) => words === FIRST)).toHaveLength(1)
  })
})
