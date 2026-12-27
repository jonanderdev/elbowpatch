# 20. A save replaces only the words it was written from

Date: 2026-12-27 · Status: accepted, built in part. A page's save goes by the rule. Words put aside, the stuck save and the calm line are not built yet: for those, 0010 says what the app does

## Context
One window at a time writes a piece (0010), but the lock is asked before a save starts, not as it lands. A save that gets stuck can land after another window, or a later page of the same window, has stored newer words. Comparing dates did not settle it: a date says when something was typed or failed, never what it was typed over, and each fix by date opened another gap.

## Decision

### The rule
Every save says which stored text it was written from, and the store compares, inside the transaction that writes.

| What is stored | What happens |
|---|---|
| The text the save was written from | The save's words become the text. |
| The save's own words already | Nothing. |
| Anything else | Both are kept. |

When both are kept, the page the writer has open, in the window that holds the piece, stays the text. Any other save leaves the text as it is: one from a closed page, from a page that lost the piece, or from words put aside. The other words become a moment of that section, marked as kept, so they are never thinned.

- Titles go by the same rule, and the kept moment carries those of the page its words came from.
- The same words are never kept twice, and a save the same page has replaced since is not kept.
- A chapter that has left the book comes back when something new arrives for it: see below.
- The page says so once, with a calm line: "Other words from this chapter are kept in the Time Machine."

### A chapter that has left the book
*Changed 2026-12-27.* It was to stay out, with late words kept in its history. But the Time Machine reaches a removed chapter only from another chapter's moments, and sometimes from none, so those words could be stored where the writer cannot find them.

A chapter leaves the book when the writer removes it, or rejoins it to the one before. A save for one, from an open page, a closed one or words put aside, does one of two things:

- **It holds something new: the chapter comes back,** where it last stood, with the words and the title of that page. What it left with, unless blank, becomes a kept moment. What brought it back is a kept moment too, written in the same transaction.
- **It holds nothing new: the chapter stays out,** and nothing of it is written.

**New** is either of these, when it is not blank:
- words that are neither the chapter's stored text nor any of its versions;
- a chapter title changed on that page, that no outline gives the chapter.

**Never new:** an emptied page, words already in the chapter's history, a title the chapter has had, and whatever the page only read or has already stored, even if thinning has since taken it from history.

What follows from it:
- **Removing a chapter on its own page never brings it back by itself.** The page stores what it holds, waits for pages still closing, and is then sealed. It is not removed while words not stored yet are known to wait for it. Only words from another page that removing could not see can bring it back.
- **The same words bring a chapter back once.** They are in its history from then on, never thinned, so if the writer removes it again they are nothing new. Different words the other window still has are new, and bring it back again.
- **A rejoined chapter that comes back stands in the book twice:** in the chapter it was joined to, and by itself. Nothing is lost, and the writer removes the one they do not want.
- **The book's name and subtitle are the book's,** and never bring a chapter back. The name is stored as from any page. The subtitle is stored only over the one it was written from. Otherwise the book's stays, and the late one is not kept.

The page says it once, with a calm line instead of the one above: "A chapter you removed is back. It had words that weren't saved yet." After a rejoin it begins "A chapter that had left the book is back."

### Words are put aside first
Words typed go to `localStorage` before the database is asked, each page in a place of its own, with what they were written from. They go once stored or kept as a moment. What the last session left is settled by the same rule, at launch and when its section opens.

### A stuck save is said
After 5 seconds a save not finished counts as refused: the page says so, and tries again.

### Nothing stored changes
The database and the export stay as they are. A kept moment is a version like any other.

## Considered
- **A mark in the database of which window writes.** It stops another window's late save, but not one from the same window's closed page, and it changes what is stored.
- **Dates.** Tried, see Context.
- **Leaving a removed chapter out, with its late words in its history.** The first decision. It took a second set of rules for a text no book lists, and the Time Machine could not always reach it.
- **Leaving the other words for *Save a copy*.** It asks the writer to act, and they can be lost before then.

## Consequences
- The rule needs no lock to protect words. The lock still decides which words stay on the page.
- Now and then the Time Machine has one more moment, which is never thinned.
- A window that wakes up can believe for an instant that it still holds the piece. Its words can then become the text, and the other window's the moment. Both are kept.
- Names given in the library keep their own way (0010). Two given to one piece at almost the same instant can still end on the older one: closing that would take a date stored with every name.
- It cannot help where nothing can be stored: a crash in the second before a save, a browser that clears its storage, or a device that refuses both the database and `localStorage` until the tab closes.
