import { unique } from '../../domain/export'

/** Hands the writer a file. Nothing leaves the device. */
export function download(name: string, text: string): void {
  hand(name, new Blob([text], { type: 'text/markdown;charset=utf-8' }), 1000)
}

/** For Markdown files handed over together: each gets a name of its own ("The harbour, one chapter (2).md"), so none takes another's place. */
export function numbered(hand: typeof download): typeof download {
  const used = new Set<string>()
  return (name, text) => hand(`${unique(name.replace(/\.md$/, ''), used)}.md`, text)
}

/** The same for a file made of bytes. A page's PDF can be large, and a phone slow to take it, so its address lives longer. */
export function downloadBytes(name: string, bytes: Uint8Array<ArrayBuffer>, type: string): void {
  hand(name, new Blob([bytes], { type }), 60_000)
}

function hand(name: string, blob: Blob, keep: number): void {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), keep)
}
