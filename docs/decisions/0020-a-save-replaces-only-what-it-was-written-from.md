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
- A chapter that has left the book is not put back by a late save. Its words become a moment of the removed chapter. *Corrected 2026-12-27:* its words go by the rule, as its text out of the book, where the Time Machine has it, and the book's name and subtitle as from any page. Written from what the chapter left with, they become that text, as the first row says. Other words become a kept moment of it. A late save's title is kept with its words, and the chapter keeps the title it left with. A title typed on a page still open after its chapter left is not followed.
- The page says so once, with a calm line: "Other words from this chapter are kept in the Time Machine."

### Words are put aside first
Words typed go to `localStorage` before the database is asked, each page in a place of its own, with what they were written from. They go once stored or kept as a moment. What the last session left is settled by the same rule, at launch and when its section opens.

### A stuck save is said
After 5 seconds a save not finished counts as refused: the page says so, and tries again.

### Nothing stored changes
The database and the export stay as they are. A kept moment is a version like any other.

## Considered
- **A mark in the database of which window writes.** It stops another window's late save, but not one from the same window's closed page, and it changes what is stored.
- **Dates.** Tried, see Context.
- **Leaving the other words for *Save a copy*.** It asks the writer to act, and they can be lost before then.

## Consequences
- The rule needs no lock to protect words. The lock still decides which words stay on the page.
- Now and then the Time Machine has one more moment, which is never thinned.
- A window that wakes up can believe for an instant that it still holds the piece. Its words can then become the text, and the other window's the moment. Both are kept.
- Names given in the library keep their own way (0010). Two given to one piece at almost the same instant can still end on the older one: closing that would take a date stored with every name.
- It cannot help where nothing can be stored: a crash in the second before a save, a browser that clears its storage, or a device that refuses both the database and `localStorage` until the tab closes.
