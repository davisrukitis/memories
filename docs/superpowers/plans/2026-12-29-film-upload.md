# Film Upload Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Add a roll of film from any browser in a couple of minutes, and fix the archive issues found in the review.

**Architecture:** Static React site on Cloudflare Pages. A lazy-loaded `/admin` route prepares rolls in the browser and commits them through the GitHub REST API. The build generator reuses images already on the live site and writes a real HTML page per roll and photograph.

**Tech Stack:** Existing (React 19, Vite 8, Sharp, tsx) plus `@zip.js/zip.js` for lab zips. Tests use Node's own runner through tsx.

**Spec:** `docs/superpowers/specs/2026-12-29-film-upload-design.md`

## Global Constraints

- `npm run build` keeps producing `dist/`; Cloudflare's settings are not touched.
- No change to photograph ids, colors or fonts.
- The public bundle must not include upload-page code.

## Review Focus

1. macOS zips contain `__MACOSX/._RR (1).jpg` junk: ignore it.
2. A folder with more than 100 scans: `readEntries` returns 100 at a time; read all.
3. Publishing fails halfway: labels and finished uploads survive, and retry continues.
4. The repository changed since the page loaded: rebuild the commit on the new head, never force.
5. File names with `#`, `%` or accents: sanitised so image URLs work.

## Tasks

- [ ] **1. Shared rules and generator.** `src/lib/dates.ts` (`dateToIso`, `formatDate`), `src/lib/photos.ts` (`frameNumber`, `photoTitle`, `photoKey`, `isScanner`, `compareRolls`), `scripts/reuse.ts` (`loadManifest`, `reuseImages`), `scripts/generate-gallery.ts`, Film in `FilterBar`. Tests: `tests/dates.test.ts`, `tests/photos.test.ts`, `tests/reuse.test.ts`.
- [ ] **2. Pages and caching.** `scripts/write-pages.ts` (`renderPage`), `/g/<roll>/<photo>` route, share button, `public/_headers`. Tests: `tests/pages.test.ts`; check statuses with the Pages emulator.
- [ ] **3. Upload logic.** `src/admin/roll.ts` (`rollFromFiles`, `rollToFiles`), `intake.ts` (`groupScans`, `readDrop`), `resize.ts`, `github.ts` (`createGitHub`). Tests: `tests/roll.test.ts` round-trips all existing rolls without changing a label; `tests/intake.test.ts`; `tests/github.test.ts` with a fake GitHub.
- [ ] **4. Upload interface.** `src/admin/AdminPage.tsx`, `RollEditor.tsx`, `admin.css`.
- [ ] **5. Finish.** Browser run-through on desktop and phone with GitHub faked, README, remove `.github/workflows/deploy.yml`, review.
