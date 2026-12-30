# Elbowpatch

A quiet place to write journals, essays and books, with a memory, for people who want to do the writing themselves.

Why it exists, and what it will never do, is in [MANIFESTO.md](MANIFESTO.md). The words used here are defined in [GLOSSARY.md](GLOSSARY.md). The look is in [DESIGN.md](DESIGN.md).

## What it is

An installable web app that opens on one page and nothing else. The writer writes with no save button. Behind the page, the app keeps moments of the writing as it grows, so the writer can look back through a piece and bring back what they lost. The writing stays on the device as plain Markdown and leaves only for a place the writer connects.

It is a static site with no server of its own. It runs in the browser, installs on phone, tablet and desktop, and works offline. The maintainer hosts the main copy at elbowpatch.app; anyone can host their own.

## Who it is for

- **First, the maintainer:** writing every day on a phone and a desktop. Before Elbowpatch they used a notes app and a plain text editor, with no real history.
- **Later, journalers and personal writers**, then essayists and novelists, who want a calm place to write on their own.

What they do today instead: they give up one of a page they love, real history, files they own, or every device. Minimal editors write beautifully but remember little; version control remembers everything but is ugly for prose; the big writing apps want an account, a monthly fee and, now, the creative part too.

## What the writer does

1. **Write on the page.** Open the app, land at your place, and write.
2. **Find a piece in the library.** A journal, an essay or a book, or start a new one.
3. **Look back and bring words back.** Walk through a piece as it was at a moment, then bring back a chapter, a day, an essay or one passage, or keep a copy as a draft.
4. **Take everything with you.** Everything as a zip of Markdown with its full history, one piece as Markdown or PDF, and an import that never replaces what is here.

## Where it stands

- **v1 is built:** all four flows, on phone and desktop. That includes a library of books, journals and essays as objects, with the last one written in lying open; the Time Machine with keep a copy; chapters and Contents; the journal calendar; PDF export; and an About & privacy page.
- **Released:** v0.1.0 on 2026-11-04. Chapters, the journal calendar, the Time Machine, PDF export, removing an empty chapter and the new library came after it and are not in a release yet.
- **Not yet for others:** the README says the app is not ready for writing a writer cannot afford to lose.

## What success looks like

- **Each flow works:**
  - the words are there on the next launch, offline or not;
  - one tap opens a piece at your place;
  - old words return and nothing later is lost;
  - the exported writing opens without this app.
- **The maintainer writes in it every day**, on a phone and a desktop, and it feels good.
- **No word is ever lost.** Data loss is the worst failure the product can have.

## Later

Nothing blocks these. Each starts when the maintainer says so, and only if it makes the page quieter, the history more trustworthy, or the writing more the writer's own. None is urgent, sync least of all.

- comparing drafts;
- sync to one place the writer connects (ideas so far in docs/decisions/0013);
- search;
- collections;
- reordering chapters.

## Out of scope

- AI on the page.
- Subscriptions, a paid tier, or accounts.
- A proprietary cloud, or any server that holds writing.
- Real-time collaboration.
- Streaks, goals, scores or metrics in the editor.
- Plugins.
- Git words in the interface.
- Matching the big writing apps feature for feature.

## Constraints

- **Never lose a word.** The latest text is saved as they write, the writer can always go back, and older moments thin out with age. A piece put away can come back for 30 days.
- **Offline, private, no account.** It works fully offline. No writing leaves the device unless the writer connects a place. No cookies, no tracking in the editor; analytics, if any, are cookieless, page-level and off for self-hosters by default (docs/decisions/0014).
- **Free forever and open source** under the MIT License, as a static site anyone can host.
- **Each piece has its own language**, for hyphenation and spellcheck.
- **Accessible:** keyboard, screen reader, enough contrast and reduced motion all work.
- **Human language only:** moments, drafts, bring this back. Never Git words.
- **Small:** the bundle stays small and every dependency is justified.
- **Fixed already in the code:** the stack, the history engine, the stored format and how versions and releases work are recorded in docs/decisions/.

## Visual

Elbowpatch has visual output, and its look is defined in [DESIGN.md](DESIGN.md), with the exact screens in the Brilliant design file it names.

- **Screens, on phone and desktop, in paper and night:**
  - the Page, with its running head, folio and tools;
  - the Library;
  - the Time Machine;
  - the sheets over the page: Contents, Days, text settings, export and import, confirmations;
  - Settings, and About & privacy.
- **Printed pieces:** the PDF of an essay, a journal or a book: its printed pages, and a book's or a journal's title page.
- **The mark:** the app icon, the wordmark, and the picture shown when a link to the app is shared.
