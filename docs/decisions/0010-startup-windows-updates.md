# 10. Startup, one writing window, updates, stored format

Date: 2026-10-27 · Status: accepted

## Context
Data loss is the worst bug (MANIFESTO.md). Three ways to lose words have nothing to do with the editor: two windows saving over each other, an update reloading the app mid-sentence, and stored data that a later version cannot read.

## Decision

### Startup
The launch screen (§) shows while the app:
1. opens the database and runs its migrations
2. turns working copies left by a crash into versions (0005), then writes the journal and the new names (below)
3. takes the lock on the last piece if it is free, and otherwise opens it read-only (never waits for it)
4. waits for the fonts (0011)
5. lays out that piece and opens it at your place.

The launch screen leaves once the first page is ready, and not before it has been on screen a moment, counted from its first frame. *Added 2026-11-04:* a launch the service worker cannot answer can be slow, so the mark lives in `index.html` and asks the network for nothing. Thinning runs afterwards, when idle. Persistent storage (`navigator.storage.persist()`) is requested after the first piece is written, not at launch, because some browsers ask the user.

### No launch image on iOS yet
*Added 2026-11-04.* iOS draws its own launch screen only from an `apple-touch-startup-image`, and the app has none, so an installed iPhone shows black before the launch screen. On an iPhone 16 Pro with iOS 27, in dark mode, two images did not show: one matched on `device-width` and pixel ratio, one with no media query. Both were opaque PNGs at the screen's exact size, on a fresh Home Screen icon.

iOS 27 has a known fault here: [WebKit bug 326500](https://bugs.webkit.org/show_bug.cgi?id=326500), where `device-height` is read from Safari's window, so a query that tests it never matches. Leaving `device-height` out was enough in that report, but not in this test, so this may not be the whole cause. Try again when that bug is fixed or a new iOS arrives.

### A save never fails silently
*Added 2026-10-27.* Safari on iOS can drop the database connection when the app goes to the background, and a full disk fails a save the same way.
- The store reopens its connection when the app comes back (`visibilitychange`, `pageshow`) and retries.
- Every write can run twice safely: same ids, same result.
- If a save still cannot complete, the text stays in memory and one calm line shows on the page: "Can't save right now. Your words are still here." with *Save a copy*, which downloads the piece as `.md`.
- *Added 2026-10-28:* words not yet stored are also kept in `localStorage`, one entry per section: when a save fails, and synchronously when the page hides or unloads, since IndexedDB may not finish while a page unloads. It is a journal, not a second store: an entry goes as soon as its words are stored. At launch, after crash recovery, each entry is written under the piece's lock, unless its section was stored later (another window), in which case it waits for *Save a copy*. While any wait, the library says so too. Export never reads it: it holds only what has not reached the database yet.
- *Added 2026-12-26:* a new name given in the library is kept the same way, one entry per piece, before the database is asked. So it is kept by Enter, by leaving the field, and by Back, a reload, closing the tab or the app going to the background with the field still open. If storage refuses it, the library shows the piece under its new name with the same line, asks again every 3 seconds, and *Save a copy* downloads the piece under that name. At launch the names are stored after the words. Unlike the words, a name shown from here is also the one *Export* uses for that piece.
- *Added 2026-12-26:* the name kept is always the newest one. A name given later takes its place, whether in the library or on the piece's page, in this window or another, so it is stored whenever that works and no dates are compared: a piece's date moves with its words too, and says nothing about its name. It is read again inside the transaction that stores it, which leaves alone a piece that is gone for good. That takes no writer's lock: only the title changes, and the lock is for the text. An open page of the piece puts the new name in its place, and is never read again for it, so words typed meanwhile stay, and so does the caret. A character being composed in the title is left alone, and what is typed there next is then the newest name; until then the page saves the one given. A window that writes the piece also stores a name it takes once more, since it may just have written an older one over it: the name alone, never the text for it, and with no moment. A page also, as it opens, checks that its name is still the one stored. Between windows this goes through `localStorage`; where a browser refuses that, a name still waiting in one window does not hear of one given in another.

### Keeping the browser from clearing it
*Added 2026-10-27.* Safari deletes a site's storage after 7 days of browsing without a visit; an app added to the Home Screen keeps its own count, reset each time it opens, and is the one Safari grants persistent storage to.
- The app encourages installing it (Add to Home Screen on Safari, Install elsewhere), and, once sync exists, connecting a place.
- In Safari on an iPhone or iPad, outside the Home Screen, the library says it plainly: "Write from your Home Screen and your words stay. Here in Safari, they may be cleared if you don't open Elbowpatch for a week." with *Show me how*. Elsewhere there is no warning; a quiet reminder appears after 30 days without an export (DESIGN.md, The library). *Updated 2026-10-28; wording 2026-10-30 and 2026-11-04.*
- How the invitation looks, and its area in Settings, are not designed yet (DESIGN.md, Gaps).

### One window writes a piece
- One window at a time holds a lock per piece (the Web Locks API). A browser without it has no lock: every window there writes.
- Another window opening that piece shows it read-only, with one quiet line: "Open in another window · Write here". *Write here* asks the first window to save and let go, and takes the lock after 3 seconds if it has not. The first window becomes read-only.
- *Added 2026-12-26:* a window that knows it does not hold the piece starts no save of its text and puts none of its words aside, whatever asks for it. The one exception is words typed while it did hold the piece and not stored when another took over: they wait for *Save a copy*, dated when they were typed, so the next launch does not put them over what the other window wrote after that.
- *Known limit:* this does not stop a save already under way when another window takes the piece. If that save hangs and then succeeds, it goes over what the other window wrote. If it hangs and then fails, its words are put aside with the time of the failure, so they can look newer than the other window's, and the next launch can put them over those. A page still open dates them again, as typed, a few seconds later; a page that has closed, or crashes first, does not.
- *Known limit:* each section has room for one entry of words put aside. A page that holds the section later replaces it when it puts unsaved words of its own aside, for example when it is hidden in the middle of typing. That can be the other window, or the only window after a relaunch. Words put aside earlier and not saved as a copy by then are lost.

### Updates never reload while you write
- A new version downloads silently and takes over on the next launch.
- While one waits, the library shows a quiet "A new version is ready · Restart". The page never shows it.

### Stored format
- The local database carries a schema version. Migrations are ordered steps, each with its own test.
- The export carries a `formatVersion` (0007).

## Consequences
- Startup costs one database open and one recovery pass before the first page; both are small.
- One window at a time starts saves of a piece's text. Two saves can still meet when one hangs while another window takes the piece (above). A name can come from any window, and the newest is the one kept (above), but a save that hangs in the same way can still bring an older one back.
