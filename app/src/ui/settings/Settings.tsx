import { type ReactElement, useCallback, useEffect, useRef, useSyncExternalStore } from 'react'
import type { Piece } from '../../domain/model'
import type { Deps } from '../../domain/pieces'
import { longDate, number } from '../../domain/words'
import { Path } from '../components/Path'
import { APP_VERSION } from '../components/project'
import { ScrollMark } from '../components/ScrollMark'
import { usePhone } from '../components/usePhone'
import { useScrolled } from '../components/useScrolled'
import { lastExport } from '../files/everything'
import { RailToggle } from '../page/Contents'
import { RAIL_WIDTH, useRail } from '../page/useRail'
import { About } from './About'
import { AreasRail } from './AreasRail'
import { ExportImport } from './ExportImport'
import { Help, HomeScreen } from './Help'
import { goesIn, PutAway, waiting } from './PutAway'

// Settings (DESIGN.md, Settings): opened from the library only. The areas
// here are the ones that work today: Export & import, Put away, About & privacy and Help.
// shortcut: Writing, Appearance, Time Machine and Backup & sync arrive as they are built.

export type Area = 'list' | 'export' | 'put-away' | 'help' | 'home-screen' | 'about'

const TITLES: Record<Area, string> = {
  list: 'Settings',
  export: 'Export & import',
  'put-away': 'Put away',
  help: 'Help',
  'home-screen': 'On your Home Screen',
  about: 'About & privacy',
}

/** What the rail lists, in the order of the list. *On your Home Screen* is inside Help. */
const AREAS = (['export', 'put-away', 'about', 'help'] as const).map((area) => ({ area, title: TITLES[area] }))

/** The text column is 544px wide, centred on the window (styles.css): the rail has room when it fits beside it. */
const beside = matchMedia(`(min-width: ${544 + 2 * RAIL_WIDTH}px)`)

function useRoomBeside(): boolean {
  return useSyncExternalStore(
    (changed) => {
      beside.addEventListener('change', changed)
      return () => beside.removeEventListener('change', changed)
    },
    () => beside.matches,
  )
}

interface Props {
  deps: Deps
  area: Area
  /** Every piece, put-away ones included. */
  pieces: Piece[]
  go(to: string): void
  /** Save the open page first, so an export holds its last words. */
  beforeExport(): Promise<void>
  onChanged(): Promise<void>
}

export function Settings(props: Props): ReactElement {
  const heading = useRef<HTMLHeadingElement>(null)
  const scroller = useRef<HTMLElement>(null)
  const scrolled = useScrolled(scroller)
  const rail = useRail(useRoomBeside())
  const railToggle = useRef<HTMLButtonElement>(null)
  // Each area opens at its top, with the focus on its heading, for screen readers and the keyboard. A rail opened over the text lets go.
  const { letGo } = rail
  const show = useCallback(() => {
    letGo()
    scroller.current?.scrollTo(0, 0)
    heading.current?.focus()
  }, [letGo])
  // biome-ignore lint/correctness/useExhaustiveDependencies: the area is the trigger, not read inside.
  useEffect(show, [props.area])
  const back =
    props.area === 'home-screen' ? { word: 'Help', onClick: () => props.go('/settings/help') } : { word: 'Settings', onClick: () => props.go('/settings') }
  // On desktop Escape goes back one place: an area to Settings, Settings to the library. It reads where it
  // is from a ref: re-attached on each change, an Escape could reach the listener from before it.
  const phone = usePhone()
  const railed = props.area !== 'list' && !phone
  const up = useRef(back.onClick)
  up.current = () => {
    // What is open closes first: a rail opened over the text.
    if (rail.letGo()) return
    if (props.area === 'list') props.go('/')
    else back.onClick()
  }
  useEffect(() => {
    if (phone) return
    const onKey = (e: KeyboardEvent): void => {
      // Already answered: a sheet in the area closes first.
      if (e.key !== 'Escape' || e.defaultPrevented || e.repeat || e.isComposing) return
      e.preventDefault()
      up.current()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [phone])
  return (
    <main ref={scroller} className="settings">
      <div className="settings-head" data-scrolled={scrolled || undefined}>
        {/* § goes home; an area inside Settings adds the way back to it (DESIGN.md, The path). */}
        <div className="head-path">
          <Path onHome={() => props.go('/')} crumbs={props.area === 'list' ? [] : [back]} />
          {railed && <RailToggle label="Areas" open={rail.open} onToggle={rail.toggle} buttonRef={railToggle} />}
        </div>
        {railed && (
          <AreasRail
            areas={AREAS}
            current={props.area === 'home-screen' ? 'help' : props.area}
            open={rail.open}
            onOpen={(area) => {
              // The one already open has nowhere to go: it shows its top again.
              if (area === props.area) show()
              else props.go(`/settings/${area}`)
            }}
            onLeave={() => {
              rail.letGo()
              railToggle.current?.focus()
            }}
          />
        )}
      </div>
      <div className="settings-inner">
        <h1 ref={heading} tabIndex={-1} className="settings-title">
          {TITLES[props.area]}
        </h1>
        {props.area === 'list' && <List pieces={props.pieces} go={props.go} />}
        {props.area === 'export' && <ExportImport deps={props.deps} beforeExport={props.beforeExport} onChanged={props.onChanged} />}
        {props.area === 'put-away' && <PutAway deps={props.deps} pieces={props.pieces} onChanged={props.onChanged} />}
        {props.area === 'help' && <Help />}
        {props.area === 'home-screen' && <HomeScreen />}
        {props.area === 'about' && <About />}
      </div>
      <ScrollMark scroller={scroller} />
    </main>
  )
}

function List({ pieces, go }: Pick<Props, 'pieces' | 'go'>) {
  const away = waiting(pieces)
  const last = lastExport()
  return (
    <ul className="rows">
      <ListRow
        title="Export & import"
        meta={last ? `Last exported ${longDate(last, Date.now())}` : 'Never exported yet'}
        onOpen={() => go('/settings/export')}
      />
      <ListRow
        title="Put away"
        meta={away.length === 0 ? 'Nothing put away' : `${number(away.length)} ${away.length === 1 ? 'piece' : 'pieces'} · the next goes ${goesIn(away[0]!)}`}
        onOpen={() => go('/settings/put-away')}
      />
      <ListRow title="About & privacy" meta={`Version ${APP_VERSION}`} onOpen={() => go('/settings/about')} />
      <ListRow title="Help" meta="How Elbowpatch works" onOpen={() => go('/settings/help')} />
    </ul>
  )
}

function ListRow({ title, meta, onOpen }: { title: string; meta: string; onOpen(): void }) {
  return (
    <li>
      <button type="button" className="row" onClick={onOpen}>
        <span className="row-title">{title}</span>
        <span className="row-meta">{meta}</span>
      </button>
    </li>
  )
}
