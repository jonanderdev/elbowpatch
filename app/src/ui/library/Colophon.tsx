import type { ReactElement } from 'react'
import { SOURCE_LINK } from '../components/project'

/** Help · About · Source: the library's plain links (DESIGN.md, The library). */
export function FootLinks({ atFoot }: { atFoot?: boolean }): ReactElement {
  return (
    <nav className={atFoot ? 'colophon-links at-foot' : 'colophon-links'} aria-label="About Elbowpatch">
      <a className="text-link strong" href="#/settings/help">
        Help
      </a>
      <span aria-hidden="true">·</span>
      <a className="text-link strong" href="#/settings/about">
        About
      </a>
      <span aria-hidden="true">·</span>
      <a className="text-link strong" {...SOURCE_LINK}>
        Source
      </a>
    </nav>
  )
}
