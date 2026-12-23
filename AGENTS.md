# Product rules

Read PRODUCT.md, docs/brief.md and MANIFESTO.md before changing anything. When in doubt, choose the quieter, simpler option.

- A feature belongs only if it makes the page quieter, the history more trustworthy, or the writing more the writer's own.
- Add nothing to the writing view without a reason.
- No network call carries writing unless the writer connected a place.
- Keep the bundle small, and justify every dependency.
- Data loss is the worst bug: test moments, restore, import, export and sync edge cases.
- Human language in everything the writer sees. No Git words.
- Record decisions in `docs/decisions/`.
- Keep commits small and the app runnable at every step.

# Tests while building a spec

- A ticket: typecheck, lint, unit tests, and only the e2e specs it wrote or changed, in Chromium. A ticket touching saving, moments or bring back also runs `page` and `windows`.
- A merge to the integration branch: typecheck, lint and unit tests.
- The whole e2e suite, in every browser, runs once: on the integration branch, when every ticket is in, with nothing else running.

# Public repository

This repo is public and open source (MIT). Everything committed is published.

- No secrets, tokens or `.env` files, no personal notes, and no feedback notes written for other tools.
- Docs speak in our own words: no names of other products, competitors or designers.
- Other people's images, fonts or text go in only when their licence allows it, with credit.

Check `git diff --cached` against this list before committing. Mention it only if something is wrong.

# Versions and releases

Versions and releases follow `docs/decisions/0012-versioning-and-releases.md`. Change `SCHEMA_VERSION` or `FORMAT_VERSION` only with a migration and its test. Bump the app version or push a release tag only when asked. Write PR titles for someone who uses the app, since they become the release notes.

## Agent skills

### Issue tracker

Issues live in this repo's GitHub Issues, handled with the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

The five default labels: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Single context: one `GLOSSARY.md` at the root, and decision records in `docs/decisions/`. See `docs/agents/domain.md`.
