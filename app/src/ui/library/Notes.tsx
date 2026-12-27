import { type ReactElement, useState } from 'react'
import type { Piece } from '../../domain/model'
import { download } from '../files/download'
import { lastExport } from '../files/everything'
import { update } from '../stores/settings'
import { copyOf, type Unsaved, unsaved } from '../stores/unsaved'

/** Words a closed page could not store (0010): said here too, since the page that said it is gone. And new names, given here. */
export function UnsavedLine({ waiting, onSaveNames }: { waiting: Unsaved[]; onSaveNames(): Promise<void> }): ReactElement {
  return (
    <div className="library-line" role="alert">
      Can't save right now. Your words are still here.{' '}
      <button
        type="button"
        onClick={() => {
          for (const u of waiting) {
            const file = copyOf(u)
            download(file.name, file.text)
            // A copy is in the writer's hands: it is no longer said in this window, and still waits to be stored.
            unsaved.copied(u)
          }
          void onSaveNames()
        }}
      >
        Save a copy
      </button>
    </div>
  )
}

export function PutAwayLine({ onUndo }: { onUndo(): void }): ReactElement {
  return (
    <div className="library-line" role="status">
      Put away for 30 days.{' '}
      <button type="button" onClick={onUndo}>
        Undo
      </button>
    </div>
  )
}

/** Only in the library, never on the page: restarting here cannot cut off a sentence (0010). */
export function UpdateLine({ onRestart }: { onRestart(): void }): ReactElement {
  return (
    <div className="library-line" role="status">
      A new version is ready ·{' '}
      <button type="button" onClick={onRestart}>
        Restart
      </button>
    </div>
  )
}

/**
 * Safari deletes a site's storage after 7 days away unless it is on the Home Screen (0010): the one real risk,
 * said once, there only.
 */
export function SafariNote({ atFoot }: { atFoot?: boolean }): ReactElement | null {
  if (!safariOutsideHomeScreen()) return null
  return (
    <div className={atFoot ? 'first-run at-foot' : 'first-run'}>
      <p>Write from your Home Screen and your words stay. Here in Safari, they may be cleared if you don't open Elbowpatch for a week.</p>
      <div className="links">
        <a className="text-link" href="#/settings/help/home-screen">
          Show me how
        </a>
        <span aria-hidden="true">·</span>
        <button type="button" className="text-link" onClick={() => update({ firstRunDone: true })}>
          Not now
        </button>
      </div>
    </div>
  )
}

/** A place to keep a copy can be connected (Settings › Backup & sync). Sync comes after dogfooding. */
const CAN_CONNECT = false

/** Whether 30 days have gone without a copy, counted from the oldest piece if there never was one. */
export function exportDue(pieces: Piece[]): boolean {
  const since = lastExport() ?? Math.min(...pieces.map((p) => p.createdAt))
  return pieces.length > 0 && Date.now() - since >= 30 * DAY
}

/**
 * A quiet reminder, only while an export is due: "Last exported 5 weeks ago · Export", and "Connect a
 * place" once there is one to connect (DESIGN.md, The library).
 */
export function ExportReminder({ onExport, onDone }: { onExport(): Promise<string>; onDone(line: string): void }): ReactElement {
  const [busy, setBusy] = useState(false)
  const last = lastExport()
  return (
    <div className="library-line export-reminder">
      {last ? `Last exported ${ago(Date.now() - last)}` : 'Not exported yet'} ·{' '}
      <button
        type="button"
        disabled={busy}
        onClick={async () => {
          setBusy(true)
          try {
            onDone(`Everything is in ${await onExport()}.`)
          } catch {
            onDone("Couldn't export just now. Nothing has changed; try again.")
          } finally {
            setBusy(false)
          }
        }}
      >
        Export
      </button>
      {CAN_CONNECT && (
        <>
          {' '}
          · <a href="#/settings/sync">Connect a place</a>
        </>
      )}
    </div>
  )
}

const DAY = 86_400_000

/** "12 days ago", "5 weeks ago", "3 months ago". */
function ago(ms: number): string {
  const days = Math.floor(ms / DAY)
  if (days < 14) return `${days} days ago`
  if (days < 60) return `${Math.floor(days / 7)} weeks ago`
  const months = Math.floor(days / 30)
  return months < 24 ? `${months} months ago` : `${Math.floor(days / 365)} years ago`
}

export function safariOutsideHomeScreen(): boolean {
  const ua = navigator.userAgent
  const safari = /Safari\//.test(ua) && !/Chrome|Chromium|CriOS|FxiOS|Edg|Android/.test(ua)
  // An iPad's Safari says it is a Mac: only its touch screen tells them apart.
  const phoneOrTablet = /iPhone|iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)
  const standalone = matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true
  return safari && phoneOrTablet && !standalone
}
