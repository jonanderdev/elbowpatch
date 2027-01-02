# 20. A save replaces only the words it was written from

Date: 2026-12-27 · Status: accepted, built. A page's save goes by the rule, and so do words put aside and the piece's name. A stuck save is said, and the page says with the calm line that both were kept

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
- The same words are never kept twice, and words their own page has replaced before the store got to them are not kept.
- A chapter that has left the book comes back when something new arrives for it: see below.
- The page says so once, with a calm line: "Other words from this chapter are kept in the Time Machine."

### A day is its date
*Added 2026-12-27.* Two windows can each open a journal on a day it does not have yet, each under an id of its own. A save for a day the journal does not list, whose date it lists under another id, is a save for the day listed, from an open page, a closed one or words put aside. The table then decides: the words were written from an empty day, so they become the text if that day is empty, and otherwise both are kept. The date is never there twice.

- **The open page is that day once its words are saved there.** Until then Days lists the day as stored, and opens it, also from a window that only reads. From then on it goes on saving there, keeps no moment at each save, and says the line about other words. The Time Machine opens on the day listed either way.
- **A day left empty was never here,** as before: its page, or a name typed on it, changes nothing of the day listed.
- **A day listed under its own id** is saved as ever, also in an imported journal with two days of one date. Those two stay as they are, and words for a third go to the one the app opens for that date.
- **A lost day** (0010) is another case: nothing says what its words were written from, so they go to the end of that day's text.

### The piece's name
*Added 2026-12-27.* A name typed on a page goes by the first two rows, on its own: it replaces only a name it was written from, whatever becomes of the words saved with it, and whoever saves it. Over any other name it is not written, and no moment is kept for it: names are stored letter by letter, and from two places, so keeping both would make a moment for each race.

- **What a name was written from:** the one its page read or last found stored, and that page's own names that may be stored since: tried in a save, or typed there, which the library may store at any step of the typing (0010). What is put aside says the same. An entry of an earlier version does not, and goes by its date, as those versions did: its name is stored over any, with its chapter's title and its subtitle, unless a later save overtook them: something was stored for the piece after the entry. Then none of the three is stored; if the entry's words are kept as a moment, it stands under the title and subtitle they were left with. Such an entry is stored with its own date, never moving the piece's back, and a piece's are settled the oldest first, each with the older ones before it: so none looks overtaken by the one before, and a newer name goes over an older one.
- **One given in the library** reaches every page of the piece, closed ones too while a save of theirs is under way, and an open page shows it. From then on such a page has no name of its own until one is typed there: no save of it writes the older one, not even one under way, and nothing it puts aside has it. Only the library stores it: a page never does.
- **An open page that finds a name it had not heard of** leaves it for the moment. If a name was typed there, it is written from the found one now, and goes over it with the next save, about a second later, unless the page hears of the other meanwhile. A page that has closed, or lost the piece, does not: its name was the late one.
- **When words are kept beside others,** the kept moment stands under the name typed on its page, and the piece still takes that name if it was written from the one stored.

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
- **The book's name and subtitle are the book's,** and never bring a chapter back. Each is stored only over the one it was written from. Otherwise the book's stays, and the late one is not kept.
- **In the Time Machine, its tick for what it left with shows the joined words in both chapters:** the one they were joined to, and this one. At that moment the book lists it again, and the chapter before still ends with them.

The page says it once, with a calm line instead of the one above: "A chapter you removed is back. It had words that weren't saved yet." That is for a chapter the writer removed, with words or without, by what the book keeps of how it left (0008). After a rejoin, or where it is not known how the chapter left, it begins "A chapter that had left the book is back."

### Words are put aside first
Words typed go to `localStorage` before the database is asked, each page in a place of its own, with what they were written from. They go once stored or kept as a moment. What the last session left is settled by the same rule, at launch and when its section opens.

*Added 2026-12-27, as built:*
- **What is written from** is kept as a short fingerprint of the text, with the titles, not the text itself: a long chapter is put aside once, not twice. An entry lists every text it may have been written from: what its page read or last stored, and each text the store was given since without the page being told it is stored.
- **Who settles an entry:** its own page, by saving, while that page is open and has not let go of it. After that, any window that holds the piece or can take its lock: at launch, before the section opens, before a bring back, a split, a rejoin or a removal, and every 5 seconds while any wait. One for a day under another id than the journal's is not settled before a bring back: it is a few seconds later. An entry is removed only if it still holds what was stored or kept.
- **A page still open elsewhere** holds a Web Lock of its own for as long as it lives, which the browser lets go when its window dies. Entries of such pages are left alone, and no page starts from them, until the page lets go of them (below). A browser without Web Locks has no such mark, as it has no writer's lock (0010).
- **A page that lost the piece lets go.** Once another window writes the piece and this page knows it, its last words are put aside, and only then is its mark on them gone. From there they are as a closed page's: the window that writes settles them within a round, or starts from them if it opens the section, and nothing of them stands in the way of a bring back, a split, a rejoin or a removal. A page still waiting to learn who writes the piece does not let go, nor does one that writes.
  - **Its own saves still under way do the same as anyone.** One the store gets to later settles that entry, words and name together, if it still waits. If somebody did so first, it writes nothing, whatever was written since.
  - **When `localStorage` takes no more,** the last words are in that window's memory alone, where the other cannot see them. They are settled by a save of that page landing late, or once its window can hold the piece again. Older ones it had put there before may be settled first: both are then kept.
  - **Letting go is for good.** A page that comes to write again without opening anew goes on as a new page would: under a new mark, with a place of its own for what it puts aside. With nothing typed since, it writes nothing. The words it let go of may be the text by now, so they are among those its next ones are written from. The name that went with them is no longer its own, as after one given in the library.
- **A page starts from an entry** only when it was written from what is stored. Any other is settled first, and is then a kept moment. On *Write here* it can wait for the next round instead, a few seconds later.
- **The library says so** only for entries storage refused or has taken 5 seconds over, left by the version before, or odd (below). *Save a copy* hands the words over and leaves the entry.
- **An entry read a while ago** is asked for again inside the transaction that settles it: one its page settled or wrote again meanwhile writes nothing.
- **When `localStorage` takes no more,** a page's newer words wait in memory, over the older ones it could not replace there, which stay for a window that dies. Both go once the newer are stored. A name put aside there stays the same way when a newer one is given, so if the window dies, and the piece has its earlier name back, the older one can be stored.
- **An odd entry,** whose draft is not a piece that could be stored with its section in it, is never written from: it would break the library, or leave words where no chapter lists them. It stays where it is, stops nothing, and the library offers its words with *Save a copy*.
- **A split** settles what other pages put aside for the chapter first, then stores what its own page holds once more, typed or not, so the page's words are the text it splits and the others are kept. This holds too for words settled under the page in a round before. A split refused asks for that no more: a save of it still stuck then stores nothing by itself.
- **A removal or a rejoin** stores only what waits on its page. A chapter that turns out to hold something stays in the book:
  - **With nothing typed on its page,** words settled under it stay its text, and the removal or the rejoin is refused. The writer finds them as the chapter opens again.
  - **With something typed there, or undone, before,** the page's save has found them and kept them as a moment. The chapter then stays until its page has said the calm line about them in full: Contents offers no removal of it, and neither a removal already pressed nor a rejoin goes ahead, however often it is asked. On a phone the line waits while Contents is open or the keyboard is up, and the chapter with it. Once said, both go ahead. Words put aside and settled as a kept moment while the removal runs hold it the same way.
  - **Refused so, neither says anything,** for no save failed.
  - **What leaves no line holds nothing up.** When only a title was kept, nothing is said, and the chapter can leave with that title in its history alone. So it can where the note itself is missing: when a window closed in the instant before it was written, or when `localStorage` took no more and the save was another window's.
- **A bring back** stores only what waits on its page too. Words settled under it are in the moment taken before the text changes.
- **A journal's day not stored yet** opens again as the day its waiting words were put aside for, not as a second day of that date, in a journal never stored too.
- **An entry of the version before** says no more than a date. The newer of it and the stored text stays the text, as that version had it, and the other is now kept as a moment, but for two left for one journal day (0010, *Known limits*).

### The calm line waits to be said
*Added 2026-12-27, as built.* `savePage` answers what was kept or came back, and whoever asked it to save leaves a note of that in `localStorage`, with no words in it, until a page has said it. DESIGN.md says when that is. A save can land with no page open, or in another window, so the page that says it is not always the one that saved.
- **One note** for each section whose other words were kept, and one for each chapter that came back: several at once are one line.
- **Once for the same words.** `savePage` also answers when the kept moment was there already. A save whose own words were kept already leaves a note only if they were still put aside, for then whoever kept them had not come to say so. A page that wrote over stored words always leaves one.
- **Only for words to read.** A kept title alone, or a text with no words, leaves no note.
- **A chapter is said to be back only while the book lists it.** One that left again first is not said.
- **It can go unsaid** when a window closes or crashes in the instant after the save is stored and before the note is written, after a tab closes while its last save is landing, or when a save lands but its answer is lost: the next try finds its own words stored, and nothing to say. The words are kept all the same.

### A stuck save is said
After 5 seconds a save not finished counts as refused: the page says so, and tries again.

*Added 2026-12-27, as built:*
- **A save takes the page's words only when the store gets to it,** inside its transaction, not when it is asked. So however many wait, none holds an older text. The first to get through stores the newest words, and the others find nothing left to store and write nothing. They can land in any order.
- **The page does not wait for the stuck save.** It tries again beside it, 5 seconds later, then 10, 20, 40, and every minute from then on, whatever is typed meanwhile. More tries would not get through sooner. An hour of it is about 60 tries, and none holds a copy of the text. Leaving the page, hiding the tab or keeping a moment tries at once. Once one lands, the next is as soon as ever.
- **When every save is slow but none is stuck,** they do not pile up: the one that waits its turn takes all that was typed until then.
- **The piece's name is taken in the same instant as the words,** with every name it was written from, by whichever save gets through. A save asked before the page found a name it had not heard of leaves the name alone: the page may hear of that one yet. It answers for the words only, so the name typed there still waits, put aside, though the page has closed since. One that lost the piece is settled whole, name and all (above).
- **An answer can come late.** The page goes by the newest save it knows has landed. An older one's answer changes nothing it believes, though the calm line still says what that save kept.
- **The line stays until the newest words are stored.** What waits is then tried at once. A window that slept while a save was under way gives its answer one more second before the line shows.
- **A closed page has finished closing** when none of its saves can write any more, so a split or a removal waits for those that can, and refuses if they take too long. One that never got through can write nothing once the page's words are stored by another. The page does not know when somebody else settled its words, so there it still waits.
- **The library** says it for a closed page's words when that page's last save, or settling them, has taken 5 seconds. A new name keeps its 2 seconds (0010).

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
- Names given in the library keep their own way (0010). Two given to one piece in two windows, before either hears of the other, can still end on the older one: closing that would take a date stored with every name. An open page can go over a given name it has not heard of; hearing normally takes an instant. One stored that the page's name was not written from is safe for about a second after the page's save finds it. One that the page's name was written from, being the earlier name given back, is gone over at once. Then the name typed there stays, though once the page hears, it shows the given one until it is opened again or a name is typed there. An older name can also stay when it is typed on a page, when that page closes, or loses the piece, before a save of its own finds the older one stored; one that lost it does not put that name back by writing again.
- In a browser without window locks, two pages can both write, and neither hears of a name typed on the other. As with words, the page still open stays, so a name typed there earlier can go over a newer one typed on the other.
- What is compared is the text or the name itself, not when it was there. So a late save can still go over one brought back, by typing, to exactly what that save was written from: words deleted back to the earlier text, or a name typed back to the earlier one. Then the later try stands, though the writer had undone it.
- It cannot help where nothing can be stored: a crash in the few seconds before words are put aside, a browser that clears its storage, or a device that refuses both the database and `localStorage` until the tab closes.
