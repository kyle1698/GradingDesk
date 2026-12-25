# gradingApp — agent notes

## What it is

Offline Electron + React/TypeScript desktop app for manual grading: course → assignment → class. Template (PDF, one box per question) + key PDF, then student crop vs. key crop side by side, teacher enters points. No auto grading, no network, no telemetry.

## Stack

- Electron + React/TypeScript only — **no Python**. PDF rendering/cropping in the renderer with `pdf.js` + canvas (`canvas.toBlob()`); file I/O and CSV handling in the Electron main process.
- `tsconfig.json` must stay `module: CommonJS` (Electron loads `dist-electron/src/main/main.js` as CJS). `vite.config.ts` must keep `base: './'` or `file://` loads break.
- `package.json` `"main"` is `dist-electron/src/main/main.js`; renderer loads `../../../dist/index.html` from there. Preload exposes a plain `{ invoke }` object via `contextBridge` — never a Proxy (structured-clone failure).

## Layout & workspaces

- A **workspace** is a directory containing course folders directly: `<course>/manifests/<class>.csv` · `assignments/<assignment>/{template.pdf, template.json, key.pdf, key.json, <class>/<student_id>.pdf, gradebook/<class>.csv}` · `<course>/gradebook.csv` (compiled, generated). Default workspace is `app.getPath('userData')/courses`; `src/main/main.ts` keeps one mutable `root()` used by every handler.
- **Workspaces** (see plan): `workspace:current/open/new/reset/recent`, recents max 5 in `userData/settings.json`. **Open/New workspace** (native picker; New uses `createDirectory`) switches `root()`; last workspace + recents (max 5, most-recent-first) persist in `userData/settings.json`, outside the workspace. Switching clears selection/grading state and prompts if points are unsaved.
- **Classes come from `manifests/*.csv`**, not assignment folders — an assignment need not be given to every class. `assignments/<assignment>/<class>/` folders are created lazily by `pdf:copy`/`gradebook:save`. UI: Courses → Assignments → Classes columns on top, full-width workbench below.
- **Soft delete only**: `course`/`assignment`/`class` deletes move trees via `fs.rename` into `<workspace>/.trash/<timestamp>-<name>/` (class delete moves manifest + all per-assignment folders/gradebooks). Renames validate case-insensitive duplicates and move manifest + all per-assignment targets.

## Rules

- `student_id` is always a **string** — never parse as a number (leading zeros). Match by exact filename stem, case-insensitively; flag duplicates/unmatched, never guess.
- Regions are normalized `0–1` coordinates per page. Fixed input format only: student PDFs must match the template's layout, page size, and order. Page-count mismatch → full-page manual grading, no crops.
- Points: decimals (dot only), above max allowed, negatives rejected, empty = ungraded. Status `ungraded`/`partial`/`graded`; total/percent only when every question has points.
- Gradebook writes are atomic (temp file + rename). Re-visiting preserves entered points; editing `template.json`/`key.json` or replacing a PDF flags rows stale.
- Core logic lives in `src/core/` (pure TS, tested in `tests/core.test.ts`); main process in `src/main/`; UI in `src/renderer/`. Keep core free of Electron/DOM imports. No silent errors: validate inputs, assert state, surface failures in the UI.

## Performance & stability

- **Fast/responsive is a top priority** — no hangs or large load times. Cache parsed PDF docs and rendered page data URLs in refs keyed by `course/assignment/class/file + page`; store template as a data URL, never an `HTMLCanvasElement` in state. Load lazily on selection (`course:list` → `assignment:list` → `class:list` → manifest/template/key); memoize columns; save points only on *Confirm & save*.
- **Stable**: never capture `window.api` at module load — use a lazy accessor plus one `call()` wrapper that guards the preload and catches all rejections. Validate names/existence/duplicates in main handlers; a bad state must show a clear message, never crash or require a refresh.

## Verify

```sh
npm test        # core tests
npm run build   # tsc + vite
npm start       # launch (needs Electron binary; approve install scripts if missing)
```
