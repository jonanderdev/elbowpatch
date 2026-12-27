import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Kind } from '../../domain/model'
import { closeApp, START, startApp, type TestApp, type TestPage, type Typed } from './testWindows'

// The known ways to lose words, a title or a name (docs/decisions/0010, Known limits), each as it should end
// (docs/decisions/0020). `it.fails` marks what is not so yet: it goes red once the case is fixed, and then loses its
// `.fails`. What happens is played in `beforeAll`, outside what may fail, so a case that cannot be played is red too.

const FIRST = `${START} Typed in the first window.`
const MORE = `${FIRST} And typed on.`
const SECOND = `${START} Written in the second window.`

let app: TestApp

/** One case: `happens` is played once, then each test looks at how it ended. */
function known(name: string, happens: () => Promise<void>, ends: () => void): void {
  describe(name, () => {
    beforeAll(happens)
    afterAll(closeApp)
    ends()
  })
}

const theTextIs = (words: string): void =>
  it.fails(`the text is "${words}"`, async () => {
    expect(await app.text()).toBe(words)
  })

const isKept = (words: string): void =>
  it.fails(`"${words}" is a kept moment`, async () => {
    expect(await app.keptMoments()).toContain(words)
  })

/** The loss itself: they are not the text, nor a moment, nor put aside. */
const isNotLost = (words: string): void =>
  it.fails(`"${words}" is not lost`, async () => {
    expect(await app.everywhere()).toContain(words)
  })

/** The second window takes the piece, writes in it, and its words are stored. */
async function secondWrites(): Promise<TestPage> {
  const page = await app.window().take()
  page.type({ markdown: SECOND })
  await app.later(1500)
  expect(await app.text()).toBe(SECOND)
  return page
}

/** The first window's page, its save of FIRST held. */
async function firstHangs() {
  app = await startApp()
  const window = app.window()
  const page = await window.open()
  const save = page.hold()
  page.type({ markdown: FIRST })
  await app.later(1000)
  return { window, page, save }
}

describe('with nothing held, windows and pages take turns', () => {
  afterAll(closeApp)

  it('and every word is the text, wherever it was typed', async () => {
    app = await startApp()
    const window = app.window()
    const page = await window.open()
    page.type({ markdown: FIRST })
    await window.leave()
    const again = await window.open()
    expect(again.words()).toBe(FIRST)
    again.type({ markdown: MORE })
    const taken = await app.window().take()
    expect(taken.words()).toBe(MORE)
    taken.type({ markdown: `${MORE} Taken.` })
    taken.hide()
    await app.launch()
    expect(await app.text()).toBe(`${MORE} Taken.`)
    expect(app.librarySaysCannotSave()).toBe(false)
  })

  it('and a save refused is said, then stored', async () => {
    app = await startApp()
    const page = await app.window().open()
    const save = page.hold()
    page.type({ markdown: FIRST })
    await app.later(1000)
    await save.refuse()
    expect(page.saysCannotSave()).toBe(true)
    expect(app.librarySaysCannotSave()).toBe(true)
    await app.later(10_000)
    expect(page.saysCannotSave()).toBe(false)
    expect(app.librarySaysCannotSave()).toBe(false)
    expect(await app.text()).toBe(FIRST)
  })
})

describe('words', () => {
  known(
    '1. a save hangs, another window takes the piece and writes, the save lands',
    async () => {
      const { save } = await firstHangs()
      await secondWrites()
      await save.land()
    },
    () => {
      isNotLost(SECOND)
      theTextIs(SECOND)
      isKept(FIRST)
    },
  )

  known(
    '2. a save hangs, the piece is left, opened again in the same window and written in, the save lands',
    async () => {
      const { window, save } = await firstHangs()
      await window.leave()
      const again = await window.open()
      expect(again.words()).toBe(FIRST)
      again.type({ markdown: MORE })
      await app.later(1500)
      expect(await app.text()).toBe(MORE)
      await save.land()
    },
    () => {
      isNotLost(MORE)
      theTextIs(MORE)
      isKept(FIRST)
    },
  )

  known(
    '3. a save hangs, the writer types on, another window takes the piece, the save fails',
    async () => {
      const { page, save } = await firstHangs()
      page.type({ markdown: MORE })
      await secondWrites()
      await save.refuse()
      await app.later(10_000)
      await app.launch()
    },
    () => {
      isNotLost(MORE)
      isKept(MORE)
    },
  )

  describe.each(['the app stops before the page tries again', 'the page was closed before that'])(
    '4. a save fails after another window took the piece, and the app is launched again',
    (how) => {
      known(
        how,
        async () => {
          const { window, save } = await firstHangs()
          if (how.startsWith('the page')) await window.leave()
          await secondWrites()
          await save.refuse()
          await app.launch()
        },
        () => {
          theTextIs(SECOND)
          isKept(FIRST)
        },
      )
    },
  )

  describe('5. words wait for Save a copy, and the writer types in that section', () => {
    /** FIRST waits, from a window that lost the piece; the window that took it types. */
    async function typesWhileWaiting() {
      const { save } = await firstHangs()
      const window = app.window()
      const page = await window.take()
      page.type({ markdown: SECOND })
      await app.later(1500)
      await save.refuse()
      await app.later(10_000)
      expect(await app.everywhere()).toContain(FIRST)
      return { window, page, more: { markdown: `${SECOND} And more.` } }
    }

    const firstIsKept = (): void => {
      isNotLost(FIRST)
      isKept(FIRST)
    }

    known(
      'then hides the tab',
      async () => {
        const { page, more } = await typesWhileWaiting()
        page.type(more)
        page.hide()
        await app.later(5000)
        await app.launch()
      },
      firstIsKept,
    )
    known(
      'then goes to another chapter at once',
      async () => {
        const { window, page, more } = await typesWhileWaiting()
        page.type(more)
        await window.open(app.sectionIds[1])
        await app.later(5000)
        await app.launch()
      },
      firstIsKept,
    )
    known(
      'then goes to another piece during a slow save',
      async () => {
        const { window, page, more } = await typesWhileWaiting()
        const slow = page.hold()
        page.type(more)
        await window.leave()
        await slow.land()
        await app.later(5000)
        await app.launch()
      },
      firstIsKept,
    )
  })

  known(
    '6. a closed page starts one more save after another window took the piece',
    async () => {
      app = await startApp()
      const window = app.window()
      const page = await window.open()
      // Its words are stored: what hangs is a later step of the same save, which changes nothing by landing.
      const step = page.hold(2)
      page.type({ markdown: FIRST })
      await app.later(1000)
      expect(await app.text()).toBe(FIRST)
      page.type({ markdown: MORE })
      await window.leave()
      await secondWrites()
      await step.land()
    },
    () => {
      isNotLost(SECOND)
      theTextIs(SECOND)
      isKept(MORE)
    },
  )
})

describe('titles and names', () => {
  /** What the first section's page has in its title fields, as stored. */
  const titles = async () => {
    const { title: bookTitle, subtitle, sections } = await app.piece()
    return { title: sections[0]!.title, bookTitle, subtitle }
  }

  const FIELDS: [string, Kind, Typed][] = [
    ['a chapter’s title', 'book', { title: 'New title' }],
    ['a book’s name', 'book', { bookTitle: 'New name' }],
    ['a journal’s name', 'journal', { bookTitle: 'New name' }],
    ['a book’s subtitle', 'book', { subtitle: 'New subtitle' }],
  ]
  describe('7. typed while a save hangs, on a page then closed', () => {
    for (const [name, kind, typed] of FIELDS)
      known(
        name,
        async () => {
          app = await startApp(kind)
          const window = app.window()
          const page = await window.open()
          const save = page.hold()
          page.type({ markdown: FIRST })
          await app.later(1000)
          page.type(typed)
          await window.leave()
          await save.land()
          await app.later(5000)
          await app.launch()
          expect(await app.text()).toBe(FIRST)
        },
        () =>
          it.fails('is stored', async () => {
            expect(await titles()).toMatchObject(typed)
          }),
      )
  })

  describe('8. an older name from a page’s save does not go over a newer one', () => {
    /** The first window's page, closed, with its save of an older name held. */
    async function olderHangs() {
      app = await startApp()
      const window = app.window()
      const page = await window.open()
      const save = page.hold()
      page.type({ bookTitle: 'Older name' })
      await app.later(1000)
      await window.leave()
      return { window, save }
    }
    const newerInAnother = async (): Promise<void> => {
      const page = await app.window().take()
      page.type({ bookTitle: 'Newer name' })
      await app.later(1500)
    }
    const theNewerStays = (): void =>
      it.fails('the newer one stays', async () => {
        expect((await titles()).bookTitle).toBe('Newer name')
      })

    for (const windows of ['two windows', 'one window'])
      for (const late of ['land', 'refuse'] as const)
        known(
          `${windows}, the save ${late === 'land' ? 'lands' : 'is refused, and the app is launched again'}`,
          async () => {
            const { window, save } = await olderHangs()
            await (windows === 'two windows' ? newerInAnother() : window.rename('Newer name'))
            expect((await titles()).bookTitle).toBe('Newer name')
            await save[late]()
            if (late === 'refuse') await app.launch()
          },
          theNewerStays,
        )
  })
})

describe('what is said', () => {
  let page: TestPage

  known(
    '9. a save hangs for a minute',
    async () => {
      ;({ page } = await firstHangs())
      await app.later(60_000)
    },
    () =>
      it.fails('the page says it can’t save', () => {
        expect(page.saysCannotSave()).toBe(true)
      }),
  )

  known(
    '10. a text written with more blank lines than the page keeps is only read, and the tab hides',
    async () => {
      app = await startApp('book', 'Salt on the windows.\n\n\n\nThe ferry at seven.')
      page = await app.window().open()
      page.hide()
      await app.later(60_000)
    },
    () =>
      it.fails('nothing says it can’t save', () => {
        expect(app.librarySaysCannotSave()).toBe(false)
      }),
  )

  known(
    '11. an entry of words put aside cannot be read, and another waits behind it',
    async () => {
      app = await startApp()
      localStorage.setItem('elbowpatch.unsaved.broken', '{"piece":')
      page = await app.window().open()
      const save = page.hold()
      page.type({ markdown: FIRST })
      await app.later(1000)
      await save.refuse()
      await app.launch()
    },
    () => theTextIs(FIRST),
  )
})
