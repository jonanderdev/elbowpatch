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
*Rewritten 2026-12-29, to what the app does.* Safari on iOS can drop the database connection when the app goes to the background, and a full disk fails a save the same way. Which words win is 0020's to say; this is what happens around it.
- **A dropped connection:** the next read or write opens it again and tries once more. Nothing runs just because the app comes back. Every write can run twice safely: same ids, same result.
- **A save refused, or not finished after 5 seconds,** is said on the page: "Can't save right now. Your words are still here." with *Save a copy*. The line stays until the newest words are stored. The page keeps trying by itself: 5 seconds after a refusal, and beside a stuck save further and further apart, up to a minute (0020).
- ***Save a copy*** downloads the piece as `.md`, or the open chapter or day alone when the rest cannot be read. In the library it gives the chapters, days and essays that wait, a file for each. A file that may not hold the whole book or journal says in its name what it holds, a PDF's too, and files handed over together never share a name (DESIGN.md, When a save fails).
- **Words are put aside first.** What was typed goes to `localStorage` before each save, and at once when the page hides or closes, since the database may not finish while a page unloads. Each page has an entry of its own, which says what its words were written from. An entry goes once its words are stored or kept as a moment. It is a waiting place, not a second store: no export takes words from it, but the name of a book's or a journal's file says when some wait.
- **What waits is settled by the rule of 0020,** never by a date: it becomes the text if it was written from what is stored, and a kept moment otherwise. This happens at launch after crash recovery, before its section opens, before a bring back, a split, a rejoin or a removal, and every 5 seconds while any wait. Only a window that holds the piece, or can take its lock, does it. An entry of a page still open is left to that page, unless it lost the piece. An entry of the version before does not say what it was written from: the newer of it and the stored text, by date, is the text, and the other a kept moment, but for two left for one journal day (*Known limits*).
- **The library says "Can't save right now"** only for words storage refused or has taken 5 seconds over, for those the version before left, and for odd ones (0020). *Save a copy* there hides the line in that window, and the words still wait to be stored.
- **A new name given in the library** is put aside too, before the database is asked: by Enter, by leaving the field, and by Back, a reload, closing the tab or the app going to the background with the field still open.
  - **Refused, or not stored after 2 seconds,** the piece shows under its new name with the same line, and storage is asked again every 3 seconds. *Save a copy* downloads the piece under that name, and *Export* uses it too. That it was refused, or saved as a copy, is known only to the window it happened in, until it closes or reloads.
  - **Each name has an entry of its own,** never changed. A window that stores a name removes that entry and the older ones it had read with it, and no other, so it never removes a name it has not heard of. A name given in a window counts as newer than any that window had read; otherwise the time it was given decides. At launch names are stored after the words.
  - **It takes no writer's lock:** only the name changes. It is never compared with the piece's date, which moves with its words too, and a piece gone for good is left alone.
  - **An open page takes it** without being read again, so words typed meanwhile stay, and so does the caret. A character being composed in the title is left alone, and what is typed there next is then the newest name. Only the library stores the given one; a page's save goes over it only with one typed there after it was heard (0020). Between windows this goes through `localStorage`: where a browser refuses that, one window does not hear of a name given in another.

### Keeping the browser from clearing it
*Added 2026-10-27.* Safari deletes a site's storage after 7 days of browsing without a visit; an app added to the Home Screen keeps its own count, reset each time it opens, and is the one Safari grants persistent storage to.
- The app encourages installing it (Add to Home Screen on Safari, Install elsewhere), and, once sync exists, connecting a place.
- In Safari on an iPhone or iPad, outside the Home Screen, the library says it plainly: "Write from your Home Screen and your words stay. Here in Safari, they may be cleared if you don't open Elbowpatch for a week." with *Show me how*. Elsewhere there is no warning; a quiet reminder appears after 30 days without an export (DESIGN.md, The library). *Updated 2026-10-28; wording 2026-10-30 and 2026-11-04.*
- How the invitation looks, and its area in Settings, are not designed yet (DESIGN.md, Gaps).

### One window writes a piece
*Rewritten 2026-12-29, to what the app does.*
- One window at a time holds a lock per piece (the Web Locks API). A browser without it has no lock: every window there writes.
- Another window opening that piece shows it read-only, with one quiet line: "Open in another window · Write here". *Write here* asks the first window to save and let go, and takes the lock after 3 seconds if it has not. The first window becomes read-only.
- **The lock decides whose words stay on the page.** It is not what keeps the others safe. It is asked before a save starts, and a save can land long after, so every save also goes by the rule of 0020: it replaces only the words it was written from, and otherwise both are kept.
- **A page that lost the piece** starts no new save. Its last words are put aside and it lets go of them, so the window that writes settles them, as its text or a kept moment, though that page stays open (0020).

### Known limits
*Rewritten 2026-12-29.* The ways to lose words listed here before are closed by 0020. This is what is left. Only the last two groups can lose words from the text; the one before them can lose a name or a subtitle.

**Two windows**
- **A window that is asleep does not know it lost the piece,** so the words it had put aside wait until it wakes or closes. Until then the window that writes cannot bring back, split, rejoin or remove that chapter, and nothing says why.
- **A window waking up can believe for an instant that it still holds the piece.** Its words can then be the text, and the other window's the kept moment.
- ***Write here* can pause** about 1.5 seconds for each set of words waiting in that section, before the page opens.
- **A page that loses the piece in the middle of a split** that then fails lets go of what it put aside only when it closes. Until then those words wait, as a sleeping window's do.
- **A book or a journal put away in another window** while it is open here still opens its other chapters or days, but without their stored text: blank, or on words that wait there. What is typed then goes by the rule, so both texts are kept, and the piece stays put away.

**Words that come back or move**
- **Deleted words can be the text again.** A save gets stuck, the writer leaves and comes back, and deletes back to exactly the earlier text. If the old save then lands, it was written from what is stored, so its words become the text.
- **A lost day's words can be added to a day twice,** if a window still on a version from before 27 December 2026 has a stuck save for that day, which lands after the words were joined to it (*Chapters and days that never joined their piece*, above).
- **A day's joined text can become a kept moment and not the day's text,** if another window read that day just before the join and then types there.
- **In a book never stored, while storage refuses,** turning back from chapter 2 to chapter 1 takes chapter 2 out of Contents. Its words wait, and it is there again once storage works.

**What is said**
- **The calm line can go unsaid,** when a window closes or crashes in the instant after a save is stored, or when a save lands but its answer is lost. The other words are in the Time Machine all the same.
- **The note that keeps a chapter in the book until that line is said can itself be missing** (0020). The chapter can then be removed or rejoined with nothing said of its other words. They stay in its history.

**Names and subtitles**
- **Two names given to one piece at almost the same instant** can end on the older one. So can one given in the library while the piece's page is open in another window, if a name is typed there and that page hears of the new one more than a second late.
- **A name typed on a page that closes, or loses the piece,** before its own save finds an older name from another window gives way to that older one.
- **Without window locks,** a name typed earlier on an open page can go over a newer one typed on another page.
- **A page where nobody typed a name** can show an old one until it is opened again.
- **A name typed back can give way to the later try.** Its save gets stuck, the page is left, and the earlier name is typed again. If the stuck save then lands, the piece has the later name, as with words above.
- **With `localStorage` full,** a name put aside and not stored can come back at the next launch, if a newer one was given, then the piece's earlier name was given back, and the window died there.
- **Words an earlier version left that are not stored at the first launch** lose the name, the chapter title and the subtitle left with them if anything newer is stored for their piece before they are: it counts as a save that overtook them. Their words are stored all the same.
- **Two entries an earlier version left for one journal day** can end with the older words as the day's text and the newer as the kept moment. It happens when something was stored for the journal after the older was left, or when an entry of this version is settled first. Both are in the day's history.
- **A subtitle typed on the page of a first chapter that has since left the book** is not kept, if the book was given another subtitle meanwhile. The book's stays.

**A window still on an earlier version**
- **Its stuck save still writes without comparing.** A window left open on a version from before the update stores what it holds over whatever is there. If such a save lands late, it goes over words the new version stored since, and those are lost unless a moment of them was taken. *Restart* reloads the other windows that know of the update, so it takes one that does not.

**What nothing can store**
- A crash before the last words are put aside, about a second after a pause and at most 5 seconds into steady typing; a browser that clears its storage; or a device that refuses both the database and `localStorage` until the tab closes: those words are lost.
- **Letters typed while a chapter is split or joined** wait on the screen alone until it ends (0003). If the window closes or crashes before then, they are lost; the split or join itself is stored whole or not at all.

### Updates never reload while you write
- A new version downloads silently and takes over on the next launch.
- While one waits, the library shows a quiet "A new version is ready · Restart". The page never shows it.

### Stored format
- The local database carries a schema version. Migrations are ordered steps, each with its own test.
- The export carries a `formatVersion` (0007).

## Consequences
- Startup costs one database open, one recovery pass and one look for chapters and days that never joined, before the first page; all are small.
- One window at a time writes a piece's text, and a name can come from any window. Known limits says where this falls short.
