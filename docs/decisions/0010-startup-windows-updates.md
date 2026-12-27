# 10. Startup, one writing window, updates, stored format

Date: 2026-10-27 · Status: accepted

## Context
Data loss is the worst bug (MANIFESTO.md). Three ways to lose words have nothing to do with the editor: two windows saving over each other, an update reloading the app mid-sentence, and stored data that a later version cannot read.

## Decision

### Startup
The launch screen (§) shows while the app:
1. opens the database and runs its migrations
2. turns working copies left by a crash into versions (0005), then settles the words put aside (0020), joins chapters and days that never joined their piece (below) and stores the new names (below)
3. takes the lock on the last piece if it is free, and otherwise opens it read-only (never waits for it)
4. waits for the fonts (0011)
5. lays out that piece and opens it at your place.

The launch screen leaves once the first page is ready, and not before it has been on screen a moment, counted from its first frame. *Added 2026-11-04:* a launch the service worker cannot answer can be slow, so the mark lives in `index.html` and asks the network for nothing. Thinning runs afterwards, when idle. Persistent storage (`navigator.storage.persist()`) is requested after the first piece is written, not at launch, because some browsers ask the user.

### Chapters and days that never joined their piece
*Added 2026-12-27.* Until that day, a new chapter saved once while still empty could be stored without ever joining its book. A journal's new day could too, from 6 to 7 November 2026. At launch, before the library is read, such words come back:
- **A chapter** goes to the end of its book, untitled, for its title and its place were never stored. Several go in the order they were first stored.
- **A day** goes under the date it was first stored, on this device's calendar. If the journal already has that day, the words go to the end of its text, as paragraphs of their own, and the lost day's own text is emptied.
- **How they are told apart:** the piece counts the section's words, and neither the piece nor any of its outlines lists it. A chapter the writer removed or rejoined is listed in an older outline, and its count goes as it leaves. Both are asked, since for some hours on 6 November thinning could remove the last outline that listed a rejoined chapter. Blank text is left as it is.
- **Once:** each piece is one transaction, which also takes a moment, so an outline lists the section from then on. Removed by the writer later, it stays removed.
- **When unsure, nothing:** a piece another window holds, or that words put aside still wait for, is left for the next launch, and so is one storage refuses. The piece keeps its date and the writer's place.

### No launch image on iOS yet
*Added 2026-11-04.* iOS draws its own launch screen only from an `apple-touch-startup-image`, and the app has none, so an installed iPhone shows black before the launch screen. On an iPhone 16 Pro with iOS 27, in dark mode, two images did not show: one matched on `device-width` and pixel ratio, one with no media query. Both were opaque PNGs at the screen's exact size, on a fresh Home Screen icon.

iOS 27 has a known fault here: [WebKit bug 326500](https://bugs.webkit.org/show_bug.cgi?id=326500), where `device-height` is read from Safari's window, so a query that tests it never matches. Leaving `device-height` out was enough in that report, but not in this test, so this may not be the whole cause. Try again when that bug is fixed or a new iOS arrives.

### When a save fails
*Added 2026-10-27.* Safari on iOS can drop the database connection when the app goes to the background, and a full disk fails a save the same way.
- When the connection has dropped, the next read or write reopens it and tries once more. Nothing runs just because the app comes back. An open page tries a refused save again after 5 seconds. *Added 2026-12-27:* a save not finished after 5 seconds counts as refused, and is then tried further and further apart, up to a minute (0020).
- Every write can run twice safely: same ids, same result.
- If a save is still refused, the text stays in memory and one calm line shows on the page: "Can't save right now. Your words are still here." with *Save a copy*, which downloads the piece as `.md`. *Added 2026-12-27:* or the open chapter or day alone, when the rest cannot be read. In the library it is always the chapters and days that wait, a file for each. The name of a book's or journal's file says what it holds unless it is made from the stored piece and nothing else of it waits: its one chapter or day, or "some chapters", a PDF's too, and files handed over together never share a name (DESIGN.md, When a save fails).
- *Added 2026-10-28:* words not yet stored are also kept in `localStorage`, one entry per section: when a save fails, and synchronously when the page hides or unloads, since IndexedDB may not finish while a page unloads. It is a journal, not a second store: an entry goes once its words and titles are stored. A page opening the section starts from the entry if it is newer than what is stored. At launch, after crash recovery, each entry is written under the piece's lock. One no newer than its section's stored text, or whose piece another window holds, waits for *Save a copy*. While any wait, the library says so too. Export never reads it: it holds only what has not reached the database yet.
- *Changed 2026-12-27 (0020):* words typed are put aside before each save, not only when one fails, and each page has an entry of its own, which says what its words were written from. No date decides what becomes of them. An entry is settled by the rule of 0020, as a page's save is: at launch, before its section opens, before a bring back, a split, a rejoin or a removal, and every 5 seconds while any wait. Its words become the text if they were written from what is stored, and a kept moment otherwise. A page starts from an entry only if it was written from what is stored. An entry of a page still open, in any window, is left to that page. The library says "Can't save right now" only for words storage refused, or has taken 5 seconds over, those the version before left, and odd ones (0020), and *Save a copy* there hands over the words under their newest titles, hides the line in that window, and leaves them waiting to be stored. An entry left by the version before does not say what it was written from: the newer of it and the stored text, by date, becomes the text, and the other a kept moment.
- *Added 2026-12-26:* they are kept there too whenever a page closes while a save of what was typed there is waiting, running or refused. Its last save may hang, and once the page is closed nothing else would keep them as the tab closes.
- *Added 2026-12-26:* a new name given in the library is kept the same way, before the database is asked. So it is kept by Enter, by leaving the field, and by Back, a reload, closing the tab or the app going to the background with the field still open. If storage refuses it, or takes more than 2 seconds, the library shows the piece under its new name with the same line, asks again every 3 seconds, and *Save a copy* downloads the piece under that name. Being refused, or saved as a copy, is known only to the window it happened in, until it closes or reloads: another one tries, and says so, by itself. At launch the names are stored after the words. Unlike the words, a name shown from here is also the one *Export* uses for that piece.
- *Added 2026-12-26:* each name has an entry of its own, which is never changed. A window that stores a name removes that entry and the older ones it had read with it, the oldest first, and nothing it had not read. So it never writes over, or removes, a name it has not heard of yet. A name given in a window counts as newer than any that window had read, and otherwise the time it was given decides.
- *Added 2026-12-26:* the name kept here is the newest one this window has heard of. An older one can still be stored after it in two rare cases (Known limits). A name given later takes its place, whether in the library or on the piece's page, in this window or another, so it is stored whenever that works, and never compared with the piece's date, which moves with its words too and says nothing about its name. It is read again inside the transaction that stores it, which leaves alone a piece that is gone for good. That takes no writer's lock: only the title changes, and the lock is for the text. An open page of the piece puts the new name in its place, and is never read again for it, so words typed meanwhile stay, and so does the caret. A character being composed in the title is left alone, and what is typed there next is then the newest name; until then the page saves the one given. A window that writes the piece also stores a name it takes once more, since it may just have written an older one over it: the name alone, never the text for it, and with no moment. A page also, as it opens, checks that its name is still the one stored. Between windows this goes through `localStorage`; where a browser refuses that, a name still waiting in one window does not hear of one given in another.

- *Changed 2026-12-27 (0020):* an open page's saves go over a given name only with one typed there after it was heard. So a name is stored at once, without waiting for a save under way. A window that writes the piece no longer stores a name it takes once more: that could undo a newer one typed there meanwhile. So a name typed on a page that has not heard of a given one for over a second can go over it, and stay (0020, Consequences).

### Keeping the browser from clearing it
*Added 2026-10-27.* Safari deletes a site's storage after 7 days of browsing without a visit; an app added to the Home Screen keeps its own count, reset each time it opens, and is the one Safari grants persistent storage to.
- The app encourages installing it (Add to Home Screen on Safari, Install elsewhere), and, once sync exists, connecting a place.
- In Safari on an iPhone or iPad, outside the Home Screen, the library says it plainly: "Write from your Home Screen and your words stay. Here in Safari, they may be cleared if you don't open Elbowpatch for a week." with *Show me how*. Elsewhere there is no warning; a quiet reminder appears after 30 days without an export (DESIGN.md, The library). *Updated 2026-10-28; wording 2026-10-30 and 2026-11-04.*
- How the invitation looks, and its area in Settings, are not designed yet (DESIGN.md, Gaps).

### One window writes a piece
- One window at a time holds a lock per piece (the Web Locks API). A browser without it has no lock: every window there writes.
- Another window opening that piece shows it read-only, with one quiet line: "Open in another window · Write here". *Write here* asks the first window to save and let go, and takes the lock after 3 seconds if it has not. The first window becomes read-only.
- *Added 2026-12-26:* an open page starts no new save of its text once another window has taken the piece. Words typed there before that, and not stored yet, are put aside for *Save a copy*, dated when they were typed. *Changed 2026-12-27:* once that page closes, the window that holds the piece settles them, as its text or a kept moment (0020).

### Known limits
*Added 2026-12-26.* The first five need a save that hangs. Those marked fixed stay here for the record.
- **A save that hangs says nothing.** The line shows only once a save is refused. *Fixed 2026-12-27:* it shows after 5 seconds, and the page tries again without waiting for that save (0020).
- **It can succeed late,** and write what it held over words or a name stored since, in another window or this one. A page closed meanwhile does not hear that another window took the piece, and can start one more save. *Fixed 2026-12-27:* a page's late save no longer goes over other words, nor over a chapter's title or a subtitle: both are kept, the late ones as a kept moment. Nor over a newer name, which stays (0020).
- **It can fail late.** Its words are then put aside with the time of the failure, so they can look newer than words stored since. Opening the section, or the next launch, can put them over those. *Corrected 2026-12-27:* with nothing more typed after that save began, a page still open puts this right: 5 seconds later, or as it closes, it dates them when they were typed. A page already closed when the save fails does not, nor an app that stops within those seconds. *Fixed 2026-12-27:* words put aside are settled by what they were written from, never by a date (0020).
- **A title typed while a save hangs,** on a page closed before that save ends, can be lost, though the words are stored. An essay's or a chapter's title stays put aside, but *Save a copy* gives the text under the old name, then drops the new title. A book's or journal's name, or a subtitle, is dropped when that save succeeds, without a word. *Fixed 2026-12-27:* the page's last save stores what it held as it closed, titles too; an entry goes only once what it holds is stored or kept, and *Save a copy* uses its newest titles.
- **Words typed while a save hangs can be lost,** if another window then takes the piece, with both windows visible. The hung save fails late, and its older words are put aside with the time of the failure. The newer words are then put aside dated when they were typed, which is earlier, so they are dropped. Dating them now would keep them, but the next launch could then put them over what the other window wrote. *Added 2026-12-27:* the older words keep the time of the failure, so the next launch puts them over what the other window wrote. *Fixed 2026-12-27:* what is typed while a save hangs is put aside a second later, and settled as a kept moment beside what the other window wrote (0020).
- **An older name can be stored after a newer one.** Two windows name the same piece before either hears of the other, and the newer name is stored, and its entry gone, before the older one reaches that window. The older one still waits, so it is stored next, by any window or at the next launch. The newer name is lost, and no words.
- **Each section has room for one entry of words put aside,** the one with the latest date. Later words from any page replace it, and older ones are not kept beside it. So words put aside can be lost before they are saved as a copy. *Fixed 2026-12-27:* each page has an entry of its own, and no page writes over or removes another's.
- **Typing in a section can lose older words waiting there for *Save a copy*.** If the page is hidden, closed or left for another piece, chapter or day before the new words are saved, or their save is refused, they take the older words' entry, which goes once they are stored, with nothing said. § and Back save first: there it takes a save still unfinished after 1.5 seconds, and then another piece opened. *Fixed 2026-12-27:* the older words are settled before the section opens, and a page's entry never takes another's place.

### Updates never reload while you write
- A new version downloads silently and takes over on the next launch.
- While one waits, the library shows a quiet "A new version is ready · Restart". The page never shows it.

### Stored format
- The local database carries a schema version. Migrations are ordered steps, each with its own test.
- The export carries a `formatVersion` (0007).

## Consequences
- Startup costs one database open, one recovery pass and one look for chapters and days that never joined, before the first page; all are small.
- One window at a time writes a piece's text, and a name can come from any window. Known limits says where this falls short.
