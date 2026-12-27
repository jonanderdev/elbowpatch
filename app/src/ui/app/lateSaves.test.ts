import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Kind } from '../../domain/model'
import { closeApp, type HeldSaves, type OnPage, START, startApp, type TestApp, type TestPage, type TestWindow } from './testWindows'

// The known ways to lose words, a title or a name (docs/decisions/0010, Known limits), each as it should end
// (docs/decisions/0020). `it.fails` marks what is not so yet, case 9: it goes red once the case is fixed, and
// then loses its `.fails`. What happens is played in `beforeAll`, outside what may fail, so a case that cannot be
// played is red too.

const FIRST = `${START} Typed in the first window.`
const MORE = `${FIRST} And typed on.`
const since = (words: string): string => `${words} Written in the second window.`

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
  it(`the text is "${words}"`, async () => {
    expect(await app.text()).toBe(words)
  })

const isKept = (words: string): void =>
  it(`"${words}" is a kept moment`, async () => {
    expect(await app.keptMoments()).toContain(words)
  })

/** The loss itself: they are not the text, nor a moment, nor put aside. */
const isNotLost = (words: string): void =>
  it(`"${words}" is not lost`, async () => {
    expect(await app.everywhere()).toContain(words)
  })

/** What a late save must leave as it found it, also once the page has tried again and the app is launched anew. */
async function andLater(): Promise<void> {
  await app.later(10_000)
  await app.launch()
}

/** The second window opens the piece on what it finds, takes it, and writes after that. Its words are stored. */
async function secondWrites(finds: string): Promise<{ window: TestWindow; page: TestPage }> {
  const window = await app.window()
  const page = await window.take()
  expect(page.holds().markdown).toBe(finds)
  page.type({ markdown: since(finds) })
  await app.later(1500)
  expect(await app.text()).toBe(since(finds))
  return { window, page }
}

/** The first window's page, its save of FIRST held, and any it tries after. */
async function firstHangs(): Promise<{ window: TestWindow; page: TestPage; save: HeldSaves }> {
  app = await startApp()
  const window = await app.window()
  const page = await window.open()
  const save = page.hold()
  page.type({ markdown: FIRST })
  await app.later(1000)
  expect(save.waits()).toBe(true)
  return { window, page, save }
}

describe('with nothing held, windows and pages take turns', () => {
  afterAll(closeApp)

  it('and every word is the text, wherever it was typed', async () => {
    app = await startApp()
    const window = await app.window()
    const page = await window.open()
    page.type({ markdown: FIRST })
    await window.leave()
    const again = await window.open()
    expect(again.holds().markdown).toBe(FIRST)
    again.type({ markdown: MORE })
    const second = await app.window()
    const taken = await second.take()
    expect(taken.holds().markdown).toBe(MORE)
    expect(() => again.type({ markdown: FIRST })).toThrow('read-only')
    taken.type({ markdown: since(MORE) })
    second.hide()
    const launched = await app.launch()
    expect(await app.text()).toBe(since(MORE))
    expect(launched.librarySaysCannotSave()).toBe(false)
  })

  it('and a save refused is said, in every window, then stored', async () => {
    app = await startApp()
    const window = await app.window()
    const other = await app.window()
    const page = await window.open()
    const save = page.hold()
    page.type({ markdown: FIRST })
    await app.later(1000)
    await save.refuse()
    await app.later(100)
    expect(page.saysCannotSave()).toBe(true)
    expect([window.librarySaysCannotSave(), other.librarySaysCannotSave()]).toEqual([true, true])
    await app.later(10_000)
    expect(page.saysCannotSave()).toBe(false)
    expect([window.librarySaysCannotSave(), other.librarySaysCannotSave()]).toEqual([false, false])
    expect(await app.text()).toBe(FIRST)
  })

  it('and an ordinary save under way is never said in the library, in this window or another', async () => {
    app = await startApp()
    const window = await app.window()
    const other = await app.window()
    const page = await window.open()
    const save = page.hold()
    page.type({ markdown: FIRST })
    await app.later(1100)
    // The words are put aside, and their save has not landed.
    expect(save.waits()).toBe(true)
    expect(await app.text()).toBe(START)
    expect(await app.everywhere()).toContain(FIRST)
    expect([page.saysCannotSave(), window.librarySaysCannotSave(), other.librarySaysCannotSave()]).toEqual([false, false, false])
    await save.land()
    await app.later(100)
    expect(await app.text()).toBe(FIRST)
    expect([window.librarySaysCannotSave(), other.librarySaysCannotSave()]).toEqual([false, false])
  })

  it('and Save a copy in the library gives the words under their newest titles, in that window alone, and they still wait to be stored', async () => {
    app = await startApp()
    const window = await app.window()
    const other = await app.window()
    const page = await window.open()
    const save = page.hold()
    page.type({ markdown: FIRST, title: 'New title', bookTitle: 'New name', subtitle: 'New subtitle' })
    await app.later(1000)
    await save.refuse('for good')
    await app.later(100)
    expect([window.librarySaysCannotSave(), other.librarySaysCannotSave()]).toEqual([true, true])

    expect(await other.saveCopy()).toEqual([{ name: 'New name.md', text: `# New name\n\n*New subtitle*\n\n## New title\n\n${FIRST}\n` }])
    expect([window.librarySaysCannotSave(), other.librarySaysCannotSave()]).toEqual([true, false])
    // Pressed again, there is nothing more to hand over, and nothing was removed.
    expect(await other.saveCopy()).toEqual([])
    expect(await app.everywhere()).toContain(FIRST)

    // The app is launched again, and storage works: they are stored, titles and all.
    await app.launch()
    expect(await app.text()).toBe(FIRST)
    expect(await app.piece()).toMatchObject({ title: 'New name', subtitle: 'New subtitle', sections: [{ title: 'New title' }, {}] })
  })

  it('and words a closed page left, stored by the round that tries again, have the library read again: a new essay is listed (F5)', async () => {
    app = await startApp()
    const window = await app.window()
    const page = await window.open()
    const save = page.hold()
    page.type({ markdown: FIRST })
    await app.later(1000)
    const left = window.leave()
    await app.later(2000)
    await left
    await save.refuse()
    await app.later(100)
    expect(await app.text()).toBe(START)
    expect(window.librarySaysCannotSave()).toBe(true)
    const before = window.libraryReadAgain()
    // Storage works again, and the round comes by.
    await app.later(6000)
    expect(await app.text()).toBe(FIRST)
    expect(window.librarySaysCannotSave()).toBe(false)
    expect(window.libraryReadAgain()).toBe(before + 1)
    // With nothing more to settle, it is not read again.
    await app.later(20_000)
    expect(window.libraryReadAgain()).toBe(before + 1)
  })

  it.each([
    ['storage still refuses', true],
    ['storage works again', false],
  ])('and a journal day never stored, whose words wait, is the day that opens again while %s: never a second day of that date (F6)', async (_, broken) => {
    app = await startApp('journal')
    const window = await app.window()
    // Today, which nothing stores until it has words.
    const page = await window.open()
    expect(page.holds().markdown).toBe('')
    const save = page.hold()
    page.type({ markdown: 'Written today.' })
    await app.later(1000)
    const left = window.leave()
    await app.later(2000)
    await left
    await save.refuse(broken ? 'for good' : undefined)
    await app.later(100)
    const days = async () => (await app.piece()).sections.length
    const before = await days()

    // Opened again at once, before any round comes by.
    const again = await window.open()
    expect(again.holds().markdown).toBe('Written today.')
    again.type({ markdown: 'Written today. And more.' })
    await app.later(8000)
    await app.launch()
    await app.later(8000)
    expect(await days()).toBe(before + 1)
    const { sections, words } = await app.piece()
    expect(new Set(sections.map((d) => d.title)).size).toBe(sections.length)
    expect(Object.values(words ?? {}).filter((n) => n > 0)).toHaveLength(before + 1)
  })

  it('and a new name from the library is there in the other window', async () => {
    app = await startApp()
    const window = await app.window()
    await window.rename('New name')
    const page = await (await app.window()).open()
    expect(page.holds().bookTitle).toBe('New name')
  })
})

describe('words', () => {
  known(
    '1. a save hangs, another window takes the piece and writes, the save lands',
    async () => {
      const { save } = await firstHangs()
      await secondWrites(START)
      await save.land()
      await andLater()
    },
    () => {
      isNotLost(since(START))
      theTextIs(since(START))
      isKept(FIRST)
      it('and nothing else is', async () => {
        expect(await app.keptMoments()).toEqual([FIRST])
      })
    },
  )

  known(
    '2. a save hangs, the piece is left, opened again in the same window and written in, the save lands',
    async () => {
      const { window, save } = await firstHangs()
      await window.leave()
      const again = await window.take()
      expect(again.holds().markdown).toBe(FIRST)
      again.type({ markdown: MORE })
      await app.later(1500)
      expect(await app.text()).toBe(MORE)
      await save.land()
      await andLater()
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
      await secondWrites(START)
      await save.refuse()
      await app.later(10_000)
      await app.launch()
    },
    () => {
      isNotLost(MORE)
      isKept(MORE)
      theTextIs(since(START))
    },
  )

  describe('4. a save fails after another window took the piece, and the app is launched again', () => {
    known(
      'the app stops before the page tries again',
      async () => {
        const { save } = await firstHangs()
        await secondWrites(START)
        await save.refuse()
        await app.launch()
      },
      () => {
        theTextIs(since(START))
        isKept(FIRST)
      },
    )
    known(
      'the page was closed before that, and the other window opened on its words',
      async () => {
        const { window, save } = await firstHangs()
        await window.leave()
        await secondWrites(FIRST)
        await save.refuse()
        await app.launch()
      },
      () => {
        theTextIs(since(FIRST))
        isKept(FIRST)
      },
    )
  })

  describe('5. words wait for Save a copy, and the writer types in that section', () => {
    const typed = `${since(START)} And more.`

    /** FIRST waits, left by a window that lost the piece and could store nothing more. The second window has it. */
    async function wordsWait() {
      const { window: gone, save } = await firstHangs()
      const second = await secondWrites(START)
      await save.refuse('for good')
      await app.later(10_000)
      gone.close()
      await app.later(100)
      expect(await app.everywhere()).toContain(FIRST)
      return second
    }
    async function andThen(): Promise<void> {
      await app.later(5000)
      await app.launch()
    }
    const bothStay = (): void => {
      isNotLost(FIRST)
      isKept(FIRST)
      theTextIs(typed)
    }

    known(
      'then hides the tab',
      async () => {
        const { window, page } = await wordsWait()
        page.type({ markdown: typed })
        window.hide()
        await andThen()
      },
      bothStay,
    )
    known(
      'then goes to another chapter at once',
      async () => {
        const { window, page } = await wordsWait()
        page.type({ markdown: typed })
        await window.open(app.sectionIds[1])
        await andThen()
      },
      bothStay,
    )
    known(
      'then goes to another piece during a slow save',
      async () => {
        const { window, page } = await wordsWait()
        const slow = page.hold()
        page.type({ markdown: typed })
        await window.leave()
        await slow.land()
        await andThen()
      },
      bothStay,
    )
  })

  known(
    '6. a closed page starts one more save after another window took the piece',
    async () => {
      // A save is one transaction now, so what hangs is the save before: the closed page's last one waits behind it,
      // and starts only once it lands, after the other window took the piece.
      const { window, page, save } = await firstHangs()
      page.type({ markdown: MORE })
      await window.leave()
      await secondWrites(MORE)
      await save.land()
      await andLater()
    },
    () => {
      isNotLost(since(MORE))
      theTextIs(since(MORE))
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

  const FIELDS: [string, Kind, OnPage][] = [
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
          const window = await app.window()
          const page = await window.open(app.sectionIds[0])
          const save = page.hold()
          page.type({ markdown: FIRST })
          await app.later(1000)
          page.type(typed)
          await window.leave()
          await save.land()
          await app.later(5000)
          await app.launch()
        },
        () => {
          it('is stored', async () => {
            expect(await titles()).toMatchObject(typed)
          })
          theTextIs(FIRST)
        },
      )
  })

  describe('8. an older name from a page’s save does not go over a newer one', () => {
    /** The first window's page, closed, with its save of an older name held. */
    async function olderHangs() {
      app = await startApp()
      const window = await app.window()
      const page = await window.open()
      const save = page.hold()
      page.type({ bookTitle: 'Older name' })
      await app.later(1000)
      await window.leave()
      return { window, save }
    }
    const theNameIs = (name: string): void =>
      it(`the name is "${name}"`, async () => {
        expect((await titles()).bookTitle).toBe(name)
      })
    const newerInAnother = async (): Promise<void> => {
      const page = await (await app.window()).take()
      expect(page.holds().bookTitle).toBe('Older name')
      page.type({ bookTitle: 'Newer name' })
      await app.later(1500)
    }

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
          () => {
            theNameIs('Newer name')
          },
        )

    known(
      'a page still open: its save hangs, a newer one is given in the library of another window, and the save lands',
      async () => {
        app = await startApp()
        const page = await (await app.window()).open()
        const save = page.hold()
        page.type({ bookTitle: 'Older name', markdown: FIRST })
        await app.later(1000)
        await (await app.window()).rename('Newer name')
        expect(page.holds().bookTitle).toBe('Newer name')
        expect((await titles()).bookTitle).toBe('Newer name')
        await save.land()
        await andLater()
      },
      () => {
        theNameIs('Newer name')
        theTextIs(FIRST)
      },
    )

    known(
      'a name is given during a hang, another window takes the piece and gives a newer one, and the save lands',
      async () => {
        const { window, page, save } = await firstHangs()
        await window.rename('Given')
        expect(page.holds().bookTitle).toBe('Given')
        const other = await (await app.window()).take()
        expect(other.holds().bookTitle).toBe('Given')
        other.type({ bookTitle: 'Newer name' })
        await app.later(1500)
        await save.land()
        await andLater()
      },
      () => theNameIs('Newer name'),
    )

    for (const left of ['open', 'closed'])
      for (const back of ['a different one', 'a different one, then the first again'])
        known(
          `a name storage refused, on a page ${left} since, followed by ${back}`,
          async () => {
            app = await startApp()
            const window = await app.window()
            const page = await window.open()
            const save = page.hold()
            page.type({ bookTitle: 'Refused name' })
            await app.later(1000)
            if (left === 'closed') await window.leave()
            await save.refuse('for good')
            const other = await app.window()
            await other.rename('Newer name')
            if (back !== 'a different one') await other.rename('First name')
            await andLater()
          },
          () => theNameIs(back === 'a different one' ? 'Newer name' : 'First name'),
        )

    known(
      'a closed page’s save hangs, and the library gives a newer name, then the first again',
      async () => {
        const { window, save } = await olderHangs()
        await window.rename('Newer name')
        await window.rename('First name')
        await save.land()
        await andLater()
      },
      () => theNameIs('First name'),
    )

    describe('given a newer name after the page closed, then the first one back', () => {
      /** Every name but the first is the closed page's or gone. `typed`: also one waiting behind the save that hangs. */
      async function givenBack(typed: boolean) {
        app = await startApp()
        const window = await app.window()
        await window.rename('First name')
        const page = await window.open()
        const save = page.hold()
        page.type({ bookTitle: 'Older name' })
        await app.later(1000)
        if (typed) page.type({ bookTitle: 'Older still waiting' })
        await window.leave()
        await window.rename('Newer name')
        await window.rename('First name')
        return save
      }
      for (const typed of [false, true])
        for (const late of ['land', 'refuse'] as const)
          known(
            `${typed ? 'with another name waiting behind it, ' : ''}the save ${late === 'land' ? 'lands' : 'is refused'}`,
            async () => {
              const save = await givenBack(typed)
              await save[late]()
              await andLater()
            },
            () => theNameIs('First name'),
          )
    })

    known(
      'a page whose piece another window took keeps none of its names once one is given: typed there again, it stays',
      async () => {
        app = await startApp()
        const window = await app.window()
        await window.rename('First name')
        const page = await window.open()
        page.hold()
        page.type({ bookTitle: 'Older name' })
        await app.later(1000)
        const second = await app.window()
        const other = await second.take()
        await second.rename('Newer name')
        other.type({ bookTitle: 'Older name' })
        await app.later(1500)
        expect((await titles()).bookTitle).toBe('Older name')
        window.close()
        await andLater()
      },
      () => theNameIs('Older name'),
    )

    known(
      'a page left with two names, one in a save that hangs and one behind it, and a newer one given in another window',
      async () => {
        app = await startApp()
        const window = await app.window()
        const page = await window.open()
        const save = page.hold()
        page.type({ bookTitle: 'Older name' })
        await app.later(1000)
        page.type({ bookTitle: 'Older still waiting' })
        await window.leave()
        const other = await (await app.window()).take()
        other.type({ bookTitle: 'Newer name' })
        await app.later(1500)
        expect((await titles()).bookTitle).toBe('Newer name')
        await save.land()
        await andLater()
      },
      () => theNameIs('Newer name'),
    )

    known(
      'a name typed on the open page after one given elsewhere is the one stored',
      async () => {
        app = await startApp()
        const page = await (await app.window()).open()
        await (await app.window()).rename('Given elsewhere')
        page.type({ bookTitle: 'Typed after it' })
        await andLater()
      },
      () => theNameIs('Typed after it'),
    )
  })
})

describe('what is said', () => {
  let says: boolean

  known(
    '9. a save hangs for a minute, and so does every one tried after it',
    async () => {
      const { page } = await firstHangs()
      await app.later(2000)
      // An ordinary slow save says nothing.
      expect(page.saysCannotSave()).toBe(false)
      await app.later(58_000)
      says = page.saysCannotSave()
    },
    () =>
      it.fails('the page says it can’t save', () => {
        expect(says).toBe(true)
      }),
  )

  const WRITTEN = 'Salt on the windows.\n\n\n\nThe ferry at seven.'
  known(
    '10. a text written with more blank lines than the page keeps is only read, and the tab hides',
    async () => {
      app = await startApp('book', WRITTEN)
      const window = await app.window()
      await window.open()
      window.hide()
      await app.later(60_000)
      says = window.librarySaysCannotSave()
      await app.launch()
    },
    () => {
      it('nothing says it can’t save', () => {
        expect(says).toBe(false)
      })
      it('and it stays as it was written', async () => {
        expect(await app.text()).toBe(WRITTEN)
      })
    },
  )

  const BROKEN = ['elbowpatch.unsaved.broken', '{"piece":'] as const
  known(
    '11. an entry of words put aside cannot be read, and another waits behind it',
    async () => {
      app = await startApp()
      localStorage.setItem(...BROKEN)
      const page = await (await app.window()).open()
      const save = page.hold()
      page.type({ markdown: FIRST })
      await app.later(1000)
      await save.refuse()
      await app.launch()
    },
    () => {
      theTextIs(FIRST)
      it('it stays where it is', () => {
        expect(localStorage.getItem(BROKEN[0])).toBe(BROKEN[1])
      })
    },
  )
})
