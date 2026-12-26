# 15. The library: why it looks as it does

Date: 2026-11-04 · Status: accepted · Changed on 2026-12-26: a new look, with the pieces as objects

DESIGN.md holds the library's rules, and the design file holds how it looks. These notes keep the reasons.

## Decision

### The pieces as objects
- **Objects, not rows** (2026-12-26): the list read as rows in a tool, and the outlined shelf as a diagram of books. A closed book, a journal and loose sheets, with the writer's own title as the cover, feel like things to pick up. This replaces the list, the shelf and the choice between them: one good view needs no switch.
- **The last piece lies open** (2026-12-26): most visits are to go on with it, so it comes first and largest: a book at the page the writer left, a journal at today, an essay at its first page. It replaces *Continue*, a card that said the same in words.
- **The open piece is not in the row under it** (2026-12-26): it would stand twice on one screen. It is closed among its own kind, so no piece is missing where a writer looks for it. This turns round the ruling of 2026-10-28 for *Continue*.
- **Greys and soft shade** (2026-12-26): outlines made every object a frame. Four greys are enough to tell neighbours apart, and stay inside black, white and grey. No made-up covers: the app would be decorating someone else's work.
- **No rail in the library** (2026-12-26): it held three words. As words in the head, they leave the window to the pieces and let the library centre on the page's own line (0018).
- **Rows wrap on desktop** (2026-10-27): chosen over rows running out to the window edge. Sideways scrolling is awkward with a mouse wheel. On a phone a row does scroll sideways, where a swipe is natural and height is short.
- **No book opening into the page** (2026-12-26): the app stays calm, and the book's paper and the writing page are different colours.
- **Marks, not drawings** (2026-10-27), in the *Write* menu: chosen from 36 marks Literata draws itself, over line drawings, which felt busier than §.

### Actions
- ***Write*** (2026-10-30): one word, in place of "new piece" and of a bare +.
- **Marks in one column in the *Write* menu** (2026-10-30): each mark at its own width (&, the day's date, ¶) started the words at three places.
- ***Write* floats on a phone, with room only where a list ends** (2026-12-26): a strip of its own was drawn and left, because it cut a longer list off above the foot of the screen. The first screen and the end of a list stay clear of the button, and in between the pieces pass under it. It stays flat: its surface and thin edge are enough to tell it from a cover.
- **Everything else goes quiet while a piece is held** (2026-12-26): the menu then clearly belongs to one piece, and nothing under it is pressed by mistake.
- **An empty kind** (2026-12-26): one line and its one start object. Its mark went, as the object already says the kind.
- **The piece menu** (2026-10-28): this also settled what pressing and holding a piece does. *Undo* was chosen over a confirmation, which would be tapped through. The piece that lies open has the same menu (2026-12-26): a piece is found once under *All*, so it has to be renamed, exported and put away from there.

### Empty and the foot
- **The empty library** (2026-10-28): chosen over an illustration, which the Imagery rules leave out. The start objects are the library's own, blank.
- **No *Write* in the empty library** (2026-12-26): the three start objects already offer the same three things.
- **Help, About and Source** (2026-10-30): the mark as a link to help was left, because nobody presses what looks like decoration. A third icon at the top was left too: the head stays two icons.
- **The export reminder** (2026-10-28): chosen over a storage note for everyone on first run, which overstated a risk most browsers do not have.
- **The Safari wording** (2026-10-30): the earlier one read like a warning for everyone, and mixed in exporting and connecting. It names no other browser because on an iPhone every browser runs on Safari's engine, and the Home Screen is the fix known to work. *Show me how* opens help because the app cannot do it for the writer.
- **Where a line in the library sits** (2026-12-26): beside *Write*, on a phone and on desktop. At the bottom left of a desktop it would lie over the pieces.

### Settled for the build, still to be confirmed
Taken on 2026-12-26, where the design left a point open. Each is small and easy to change.
- **A cover's grey comes from the piece's id:** the same id always gives the same one of the four greys, for a book and a journal alike. Nothing new is stored, the grey survives a rename and an export, and it is the same on every device. Two neighbours can still get the same grey. Greys by age or by order were left, since putting one piece away would change the others.
- **The library always opens on *All*,** where the open piece is. The word chosen last is not remembered.
- **An essay's first lines come from what is stored,** read together with the pieces, so the library never shows its sheets blank first. What was read is remembered until the piece is written in again. Left by the Back button, the page is covered and saves at once, and the library shows when that is done, or after 1.5 seconds. Storing the lines on the piece was left: it would change the format for a picture. Bold, italic and pull quotes show; text settings do not reach them.
- **The sheets of an open book are a picture of the text at your place,** set at the library's own size. A sheet holds less than a page does, so its words are the ones around your place, and its number is that of the page you left. Text settings do not reach the sheets of any open piece.
- **An open book's sheets are set as the page is,** in columns from the chapter's start, one for each sheet: the column that holds your place lies on the right and the one before it on the left. So only whole lines show, and a sheet can begin in the middle of a paragraph. Cutting the text to start at a paragraph was left: the sheets would no longer follow the text as it runs.
- **Under an open book or essay the day is the one the piece last changed:** its words, its title or subtitle, or its chapters, so a new name given today makes it read "today" with nothing written. Today reads "today", and any other day its date. A closed one shows the same day, always as a date.
- **An open journal always says "nothing yet today"** until today is begun, however long ago its last written day is, since today lies open on the right. Closed, an older journal gives the date of its last written day. Once today is begun it says today's words: "214 days · 312 words today".
- **An open journal's days and an open essay start at their beginning,** not at your place: a day is known by its date and an essay by its title. Pressing them still goes to today, and to your place.
- **An open essay with no words says "Begin anywhere."** under its title, as its own page does.
- **An open piece is heard as its title, its kind, then where you were:** "The harbour in winter, Book, Page 18 of 48, today". A closed one is heard the same way, with its size and date.
- **If the text of an open piece cannot be read,** its sheets are blank and its name stands under it, an essay's too, so it can still be told from the others.
- **The day in the library turns** at midnight and on coming back to the app. It looks at the date once a minute, since a timer set for midnight stands still while a computer sleeps.
- **A book's or a journal's title page on the left sheet carries its subtitle too,** as its own title page does. An untitled one says "Untitled" there in secondary grey.
- **A row under the open piece that is not full starts at the left,** under the row above it.
- **The open piece's menu stands under it,** in its caption's place, since there is no room above it. Its new name is written there too, over *Page 18 of 48*; an essay's, whose name is on its page, in place of its one line. Nothing moves while the name is written.
- **On desktop the piece menu is centred over its piece,** 12px above it and inside the window. Nothing goes quiet there: the pointer already says which piece it belongs to. Words under the menu stay for the same reason, except the open piece's own caption, whose place it takes.
- **A held piece grows as one, by a twentieth, in 160ms,** and at once with reduced motion. Its title grows with it and keeps its lines, so nothing on it moves under the finger. The open piece grows the same.
- **A piece partly off the screen comes into view at once,** not in a slide, as its menu opens.
- **Tabbing out of the piece menu, either way, closes it** and gives the focus back to the piece. On a phone nothing else can be reached meanwhile, so there is nowhere else to go.
- **On a phone the library's words go as a whole** when the menu would cut any of them. One word missing from the row would read as a fault.
- **A finger may wander 10px and still hold.** A finger is never quite still, and past that it is a scroll.
- **The open piece gives up height before anything else does.** Its sheets hold fewer lines, never smaller ones, and are laid out again at your place whenever the window changes size. They are never taller than drawn, nor shorter than on the short phone's frame, 226px, on desktop too; past that the library scrolls. A size between two frames is worked out from them. Scaling the open piece as one was left: its text would shrink with it. While a piece is renamed, under any of the library's words, everything keeps its size and its place, for on Android the keyboard shortens the window.
- **On a phone the smaller row starts under 726px tall.** By there the open piece is as short as it is drawn, with the row still at its full size. "Nothing yet" stands under the open journal there too, and a screen reader still hears "nothing yet today".
- **More pieces than one row holds** depends on the width: four at 700px, eight from 1358px. When there are more, at least 44px of the next row show at the foot of any window at least 720px tall. Where the open piece's name is on its left sheet and not under it, the row stands higher and more of the next one shows. In a window tall enough for the open piece at its full size, more of it shows.
- **One piece alone:** a journal grows as a book does, and an essay's sheets as much as the book, both ways: 320 × 426px on a phone and 414 × 512px on desktop. On desktop it stands a little above the window's middle, as drawn, at every height.
- **A phone narrower than 360px narrows the open book's sheets,** so the right one stays whole on the screen. On one wider than 390px the book's fold stays where it is drawn and the extra room goes to its right, or half-words of the left sheet would show at the edge. From 600px both sheets fit, and both show.
- **A title page on a short sheet** loses the room over its title first, then the title gets smaller. It takes up to five lines, then an ellipsis. A subtitle with no room left does not show.
- **With larger letters a caption takes more lines,** so it never runs into the next piece's, and on a phone the library's words scroll sideways when they are wider than the screen.
