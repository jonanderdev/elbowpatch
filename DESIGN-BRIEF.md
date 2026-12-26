# Library redesign

## What it is
A new look for the library, the app's main screen, and for the sidebar on desktop. It is built in code. The writing page stays as it is.

## Who it is for
The writer, every day, on a phone and a desktop: finding a piece and going back into it, or starting a new one.

## The feeling
Modern and super clean. The pieces feel like things you could pick up, not rows in a tool.

## Direction
- **Pieces are objects.** A book, a notebook for a journal, loose pages for an essay. The writer's own title is the cover.
- **The piece you are in comes first,** larger than the rest.
- **No sidebar in the library.** Books, Journal and Essays are a few words. Inside a book, a journal and settings the sidebar stays, but lighter.
- **Depth from soft shade,** not outlines.

## Constraints
- Black, white and grey, in paper and night. No accent colour.
- The app's own typefaces.
- Phone and desktop. Keyboard, screen reader, contrast and reduced motion all work.
- No invented covers or pictures: only the title, the text and what the app already knows.
- The objects need greys and shadows the identity does not have yet. They are decided at the design-file step, with the rules in DESIGN.md that this changes: the desktop rail in the library, the outlined shelf, the rail's edge and its filled row, the page moving when the rail opens (decision 0018), and the counts in the head.

## References
- A dark journal app with a grey notebook, stacked pages and serif titles: the objects and the lack of colour.
- A reading app whose current book lies open above the closed ones: the order of importance.
- A moving library that shows one large book at a time: browsing piece by piece.
- A bookshop grid of small covers, hairlines and tiny labels: a clean desktop overview.
- Rounded cards where a page of text fades out behind its title: where you left off.

## Decided
- **Brief:** approved with the concepts. The pieces are objects, in black, white and grey.
- **Material:** none given. The app's own typefaces are already in the repo.
- **Wireframes:** `Wireframes/Library.bl`, Concept 1, the open book: `Concept 1 · 1440`, `Concept 1 · 390`, its states `One piece`, `Essay last` and `Nothing open`, and the shared `Empty`. They already carry the app's type and greys.
- **Refine:** `Wireframes/Library.bl`. The library and its menus on desktop are `Refine 1` (`Library · 1440`, `Library · Night · 1440`, `Write open · 1440`, `Piece menu · 1440`). On a phone they are `Refine 3` (`Library`, `Library · Night`, `Write open`), `Refine 4` (`Library · Short screen`, paper and night) and `Refine 5` (a piece held: `Book held`, `Journal held`, night and short screen); the phone frames of `Refine 1`, and `Refine 3 · Piece menu` and `Short screen`, are replaced by them. The rest is `Refine 2` (`Book`, `Book · Sidebar closed`, `Book · Night`, `Long book`, `Journal`, `Settings`, `Contents · 390`); `Refine 1 · Book`, `Journal` and `Settings` are replaced by it. What a later step needs:
  - The sidebar has no edge and no filled row. The current row is in the title colour with a thin line under it, the rest in secondary grey. The phone's Contents does the same.
  - The page stays centred on the window with the sidebar open or closed, in a book as in a journal. Settings and the library share that centre. The Time Machine follows.
  - Nothing is said twice: a book's sidebar starts with its chapters, the head keeps only the words, the page number is at the foot. A journal day's words are at its foot only.
  - *+ New chapter* stands apart from the chapters, in the title colour.
  - A long list opens with the current chapter in view, fades at both ends, and keeps *+ New chapter* at the foot of the window.
  - On a phone *Write* is flat: a thin edge, no shadow. Open, its bar is the same. It has space of its own when nothing more is below, and at the end of a list. A longer list runs to the bottom of the screen and passes under it, never cut above it. The open book gives up the height, in every state, `Essay last` included.
  - On a short screen the open book and the pieces get smaller, so all of it fits with no fade at the foot. Still to draw: a little of the next piece showing at the right, so the row reads as one that scrolls.
  - Holding a piece on a phone: the piece grows a little and stays full, everything else goes quiet, and the menu sits 8px above it, centred on it and kept 24px from the left edge and 16px from the right. It keeps its shadow, since it floats. Words it would cut across go while it is open. A piece partly off the screen comes into view first.
  - No animation of the book opening into the page: the app stays calm, and the book's page and the writing page are different colours. The library keeps the fade it has.
- **Content:** skipped. The frames already carry the app's own words and sample pieces.
