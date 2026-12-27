import { expect, it } from 'vitest'
import { numbered } from './download'

it('files handed over together each keep a name of their own, and all their words', () => {
  const given: [string, string][] = []
  const hand = numbered((name, text) => void given.push([name, text]))
  for (const [i, name] of ['Salt, one chapter.md', 'Salt, one chapter.md', 'salt, One chapter.md', 'Salt.md', 'Salt, one chapter (2).md'].entries())
    hand(name, `${i}`)
  expect(given).toEqual([
    ['Salt, one chapter.md', '0'],
    ['Salt, one chapter (2).md', '1'],
    ['salt, One chapter (3).md', '2'],
    ['Salt.md', '3'],
    ['Salt, one chapter (2) (2).md', '4'],
  ])
})
