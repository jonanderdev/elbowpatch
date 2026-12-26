import { type CSSProperties, type ReactElement, type ReactNode, useEffect, useRef } from 'react'
import { countLine, countSaid, number } from '../../domain/words'
import { Icon, IconButton } from '../components/Icon'
import { ThemeButton } from '../components/ThemeButton'
import { type Settings, theme, update, useSettings } from '../stores/settings'

/** A journal's count goes by the day ("26 Oct"), not by pages. */
function shownCount(props: { page?: number; count?: number; day?: string }, wordsShown: string): string {
  return props.day ? `${props.day}  ·  ${wordsShown}` : countLine(props.page, props.count, wordsShown)
}

/** What a screen reader hears of the count. */
function saidCount(props: { page?: number; count?: number; words: number; day?: string }): string {
  return props.day ? `${props.day}, ${number(props.words)} words` : countSaid(props.page, props.count, props.words)
}

export function ToolsBar(props: {
  page?: number
  count?: number
  words: number
  /** The day on the page, in a journal. */
  day?: string
  /** A book's count opens Contents and a journal's Days, from a page with no running head. */
  onContents?(from: HTMLElement): void
  /** Contents is open. */
  contentsOpen?: boolean
  onClose(): void
  onTextSettings(): void
  onExport(): void
  onTimeMachine(): void
}): ReactElement {
  const settings = useSettings()
  const night = theme(settings) === 'night'
  const ref = useRef<HTMLDivElement>(null)
  const full = shownCount(props, `${number(props.words)} words`)

  // Opened from the page button: focus moves into the bar, and Escape folds it back.
  useEffect(() => {
    ref.current?.querySelector<HTMLElement>('button:not(.count)')?.focus()
  }, [])

  // On a narrow phone a long count drops its last word; the label still says it in full. The buttons
  // and the bar's edges take about 256px with the screen's margins, and a character about 5.2px.
  const short = typeof window !== 'undefined' && window.innerWidth < 400 && full.length > Math.min(22, (window.innerWidth - 256) / 5.2)
  const said = saidCount(props)
  const shown = short ? shownCount(props, number(props.words)) : full
  const { onContents } = props
  return (
    <div ref={ref} className="bar surface tools" role="toolbar" aria-label="Tools">
      {onContents ? (
        <button
          type="button"
          className="count"
          aria-label={`${said}. Open ${props.day ? 'Days' : 'Contents'}`}
          aria-haspopup="dialog"
          aria-expanded={!!props.contentsOpen}
          onClick={(e) => onContents(e.currentTarget)}
        >
          {shown}
        </button>
      ) : (
        <span className="count">
          <span aria-hidden="true">{shown}</span>
          <span className="visually-hidden">{said}</span>
        </span>
      )}
      <span className="bar-separator" />
      <IconButton icon="export" label="Export" onClick={props.onExport} />
      <IconButton icon="history" label="Time Machine" onClick={props.onTimeMachine} />
      <button type="button" className="icon-button" aria-label="Text settings" onClick={props.onTextSettings}>
        <span className="aa" aria-hidden="true">
          Aa
        </span>
      </button>
      <IconButton icon={night ? 'sun' : 'moon'} label={night ? 'Paper' : 'Night'} onClick={() => update({ theme: night ? 'paper' : 'night' })} />
      <span className="bar-separator" />
      <IconButton icon="close" label="Close tools" onClick={props.onClose} />
    </div>
  )
}

/**
 * The tools in the desktop head (DESIGN.md, Layout): the words, then the icon buttons, unraised and
 * resting in secondary grey. The one whose sheet is open keeps the pressed tint. The page is at the
 * foot, so only a screen reader hears it here; a journal's words are at the foot too, so its head has
 * the buttons alone.
 */
export function HeadTools(props: {
  page?: number
  count?: number
  words: number
  journal: boolean
  sheet: 'text' | 'export' | null
  onTextSettings(from: HTMLElement): void
  onExport(from: HTMLElement): void
  onTimeMachine(): void
}): ReactElement {
  return (
    <div className="head-tools" role="toolbar" aria-label="Tools">
      {props.journal ? null : (
        <>
          <span className="count">
            <span aria-hidden="true">{`${number(props.words)} words`}</span>
            <span className="visually-hidden">{countSaid(props.page, props.count, props.words)}</span>
          </span>
          <span className="bar-separator" />
        </>
      )}
      <button
        type="button"
        className="icon-button quiet"
        aria-label="Export"
        aria-pressed={props.sheet === 'export'}
        onClick={(e) => props.onExport(e.currentTarget)}
      >
        <Icon name="export" />
      </button>
      <IconButton icon="history" label="Time Machine" quiet onClick={props.onTimeMachine} />
      <button
        type="button"
        className="icon-button quiet"
        aria-label="Text settings"
        aria-pressed={props.sheet === 'text'}
        onClick={(e) => props.onTextSettings(e.currentTarget)}
      >
        <span className="aa" aria-hidden="true">
          Aa
        </span>
      </button>
      <ThemeButton />
    </div>
  )
}

function Segments<K extends keyof Settings>(props: { legend: string; setting: K; options: { value: Settings[K]; label: string; content?: ReactNode }[] }) {
  const settings = useSettings()
  return (
    <div className="setting" role="radiogroup" aria-label={props.legend}>
      <span className="setting-label" aria-hidden="true">
        {props.legend}
      </span>
      <div className="segments">
        {props.options.map((o) => {
          const checked = settings[props.setting] === o.value
          return (
            // biome-ignore lint/a11y/useSemanticElements: a segmented control: buttons with radio semantics, in one bar.
            <button
              key={String(o.value)}
              type="button"
              role="radio"
              aria-checked={checked}
              aria-label={o.label}
              tabIndex={checked ? 0 : -1}
              className="segment"
              onClick={() => update({ [props.setting]: o.value } as Partial<Settings>)}
              onKeyDown={(e) =>
                arrowsMove(
                  e,
                  props.options.map((x) => x.value),
                  settings[props.setting],
                  (v) => update({ [props.setting]: v } as Partial<Settings>),
                )
              }
            >
              {o.content ?? o.label}
            </button>
          )
        })}
      </div>
    </div>
  )
}

/** Arrow keys move the choice within a radio group. */
function arrowsMove<T>(e: KeyboardEvent, values: T[], current: T, set: (v: T) => void) {
  const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0
  if (!step) return
  e.preventDefault()
  const next = values[(values.indexOf(current) + step + values.length) % values.length]!
  const group = (e.currentTarget as HTMLElement).parentElement
  set(next)
  requestAnimationFrame(() => (group?.querySelector('[aria-checked="true"]') as HTMLElement | null)?.focus())
}

function Toggle(props: { label: string; setting: 'dropcap' | 'indent' }) {
  const settings = useSettings()
  const on = settings[props.setting]
  return (
    <label className="toggle">
      {props.label}
      <button type="button" role="switch" aria-checked={on} className="switch" aria-label={props.label} onClick={() => update({ [props.setting]: !on })} />
    </label>
  )
}

/** Text settings: a sheet over the page, applied live (DESIGN.md, Control). */
export function TextSettings(props: { onDone(): void; style?: CSSProperties }): ReactElement {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    ;(ref.current?.querySelector('[aria-checked="true"]') as HTMLElement | null)?.focus()
  }, [])
  return (
    <div ref={ref} className="sheet surface" role="dialog" aria-label="Text settings" style={props.style}>
      <Segments
        legend="Text size"
        setting="size"
        options={[
          { value: 's', label: 'Small', content: <span style={{ fontSize: 14 }}>A</span> },
          { value: 'm', label: 'Medium', content: <span style={{ fontSize: 18 }}>A</span> },
          { value: 'l', label: 'Large', content: <span style={{ fontSize: 23 }}>A</span> },
        ]}
      />
      <Segments
        legend="Line spacing"
        setting="leading"
        options={[
          { value: 'tight', label: 'Tight' },
          { value: 'normal', label: 'Normal' },
          { value: 'loose', label: 'Loose' },
        ]}
      />
      <Segments
        legend="Alignment"
        setting="align"
        options={[
          { value: 'left', label: 'Left', content: <Icon name="alignLeft" /> },
          { value: 'justify', label: 'Justified', content: <Icon name="justify" /> },
        ]}
      />
      <ThemeSegments />
      <Segments
        legend="Width"
        setting="measure"
        options={[
          { value: 'narrow', label: 'Narrow' },
          { value: 'wide', label: 'Wide' },
        ]}
      />
      <Toggle label="Drop cap" setting="dropcap" />
      <Toggle label="Indent paragraphs" setting="indent" />
      <div className="sheet-foot">
        <button type="button" className="text-link" onClick={props.onDone}>
          Done
        </button>
      </div>
    </div>
  )
}

/** The theme row shows what is in use, even while it still follows the system. */
function ThemeSegments() {
  const current = theme(useSettings())
  const options = [
    { value: 'paper' as const, label: 'Paper' },
    { value: 'night' as const, label: 'Night' },
  ]
  return (
    <div className="setting" role="radiogroup" aria-label="Page">
      <span className="setting-label" aria-hidden="true">
        Page
      </span>
      <div className="segments">
        {options.map((o) => (
          // biome-ignore lint/a11y/useSemanticElements: a segmented control: buttons with radio semantics, in one bar.
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={current === o.value}
            tabIndex={current === o.value ? 0 : -1}
            className="segment"
            onClick={() => update({ theme: o.value })}
            onKeyDown={(e) => arrowsMove(e, ['paper', 'night'] as const, current, (v) => update({ theme: v }))}
          >
            <span className={`swatch ${o.value}`} aria-hidden="true" />
            {o.label}
          </button>
        ))}
      </div>
    </div>
  )
}
