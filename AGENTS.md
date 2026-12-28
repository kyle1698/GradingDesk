# GradingDesk — agent notes

## Student data never goes in this repo

This comes before everything else here.

- Never commit student data of any kind: names, IDs, class lists, grades, submissions, scans, marked PDFs, or screenshots showing them. This includes test data that looks real, and commit messages.
- Workspaces live outside the repo. Don't copy one in, even briefly; use a temp folder for experiments.
- Tests and docs use obviously made-up students (`Ann`, `Bob`, `001`), built in code rather than loaded from files.
- `.gitignore` blocks `*.pdf` and `*.csv` because the repo doesn't need any today. If one is ever really needed (say, a made-up test file), ask the user about relaxing the rule first, and prefer a narrow exception like `!tests/fixtures/*.pdf`. Never use `git add -f` to get around it.
- Before every commit, read `git status` and stage files by name, not with `git add -A` or `git add .`.
- If student data is ever committed, stop and tell the user before doing anything else. Don't push. Deleting the file in a later commit doesn't remove it from history.

## What it is

Offline Electron + React/TypeScript desktop app for manual grading: course → assignment → class. One key PDF with a box per question, then student crop vs. key crop side by side, teacher enters points. There is no blank template: the boxes are drawn on the key. No auto grading, no network, no telemetry.

## Stack

- Electron + React/TypeScript only — **no Python**. PDF rendering/cropping in the renderer with `pdf.js` + canvas (`canvas.toBlob()`); file I/O and CSV handling in the Electron main process.
- `tsconfig.json` must stay `module: CommonJS` (Electron loads `dist-electron/src/main/main.js` as CJS). `vite.config.ts` must keep `base: './'` or `file://` loads break.
- `package.json` `"main"` is `dist-electron/src/main/main.js`; renderer loads `../../../dist/index.html` from there. Preload exposes a plain `{ invoke }` object via `contextBridge` — never a Proxy (structured-clone failure).

## Layout & workspaces

- A **workspace** is a directory containing course folders directly: `<course>/manifests/<class>.csv` · `assignments/<assignment>/{key.pdf, key.json, <class>/<student_id>.pdf}` · `<course>/gradebook.csv` (the only place grades live). `key.json` is `{ questions: [{ id, page?, region? }], maxPoints: { id: number } }` (no `page` or `region` until that question's box is drawn: check `isDrawn()`). The user picks a default workspace on first launch (`home` in `settings.json`, suggested `Documents/GradingDesk`); `userData/courses` is only for 0.1.0 test copies that already have courses there; `src/main/main.ts` keeps one mutable `root()` used by every handler.
- **`gradebook.csv` columns must match every assignment's `key.json` exactly**, or the whole course refuses to load. A handler that creates, renames, deletes or edits an assignment must update both. Total, max and percent are worked out from the points and key on every save, never read back. Column order comes only from `columnsFor()` in `src/core/courseGradebook.ts`.
- **`<course>/grade_format.json`** (`src/core/gradeFormat.ts`) says how final grades are worked out: sections with a weight and `combine` (`percentages` or `points`), each assignment's section, what missing work counts as, and curves. One per course, shared by all classes; total points grading is a single `points` section at 100%. It never changes scores. Required when creating a course; null for older courses until set from *Grade settings* (the course's ⋯ menu, or the gradebook). Creating, renaming, deleting or restoring an assignment must update it.
- **Export/Import key** uses a plain folder holding `key.pdf` and `key.json`, so another assignment's folder can be imported directly.
- **Workspaces** (see plan): `workspace:current/open/new/recent/use-default/pick-default`, recents max 5 in `userData/settings.json`. **Open/New workspace** (native picker; New uses `createDirectory`) switches `root()`; last workspace + recents (max 5, most-recent-first) persist in `userData/settings.json`, outside the workspace. Switching clears selection/grading state and prompts if points are unsaved.
- **Classes come from `manifests/*.csv`**, not assignment folders — an assignment need not be given to every class. `assignments/<assignment>/<class>/` folders are created by `assignment:link`. UI: Courses → Classes → Assignments → Students columns on top, then a fixed bar for the selected assignment (a Key section and a Grading section, each with its status and buttons, visible while grading), then the scrolling workbench with either the grading view or the key editor.
- **Soft delete only**: `course`/`assignment`/`class` deletes move trees via `fs.rename` into `<workspace>/.trash/<timestamp>-<name>/` (class delete moves manifest + all per-assignment folders; assignment delete, class delete and unlink also save the removed grades as JSON). `trash:restore` exists but has no UI.

## Direction

The core stays generic: `<student_id>.pdf` files in, one `gradebook.csv` out. Support for other apps (Canvas etc.) comes later as per-app translators on both ends, submission import and gradebook export. Don't put app-specific formats in the core.

The README's Roadmap lists ideas for much later. Don't build toward them unless the user asks.

## Rules

- `student_id` is always a **string** — never parse as a number (leading zeros). Match by exact filename stem, case-insensitively; flag duplicates/unmatched, never guess. Submission matching lives in `src/core/submissions.ts` and covers every class linked to the assignment, whichever class is selected; Canvas-style file names need a translator in front of it.
- A `student_id` is unique across a course: a student is in one class only. Imports (and restores) that would break this are refused; IDs already shared are listed in a banner until fixed (`sharedIds()` in `src/core/manifest.ts`), but the course still opens.
- **Missing** in the gradebook means linked, no PDF, no points. It's a label worked out from the PDFs in `saveBook()` and on opening a course (`gradebook:refresh`), and reads back as blank; it never counts as 0.
- Typing points or drawing changes only what's on screen. *Save & next* writes every edit of that student and says what it wrote; *Save* (⌘S) writes the same but stays, and doesn't clear the question's recheck. *Next* and *Previous* write nothing. What isn't saved is worked out by comparing with `savedPoints`/`savedStrokes` (`src/core/edits.ts`), shown in a badge that always says *Saved* or *Not saved*, and leaving the student asks to save, discard or cancel. Closing or quitting asks from the main process (`unsaved` in `main.ts`), then carries on once the page has saved.
- **N/A** means the class isn't linked, or the student joined after grading of that assignment started. Students added before that get the linked work, as does a whole class where nobody has it (`giveLinked()`). A PDF on disk makes them gradable anyway (late students).
- Regions are normalized `0–1` coordinates per page. Fixed input format only: student PDFs must match the key's layout, page size, and order. Page-count mismatch → all pages of both shown, no crops. Boxes can go on any key page, and may overlap (no warning: overlap helps avoid cutting off work).
- Everyone in a class list must have a gradebook row, or they can't be graded. `loadBook()` adds missing rows (`syncClass()`), and the app says so when the course opens. People do edit `manifests/*.csv` directly: a v0.1.0 tester saved a Google Sheets download over one, and that class couldn't be graded. `gradebook.csv` is saved before the class list, so a failed save can't separate them.
- Problems are shown at the field: class `bad` plus `<Why>` (`Why.tsx`) for wrong entries, `needs` for ones not filled in yet. `formatProblems()` says which section or assignment each problem is in.
- Points: decimals (dot only, `.5` is saved as `0.5`), above max allowed, negatives rejected, empty = ungraded. Total/percent only when every question is graded. The key is *Invalid* until every question has a box and a `maxPoints` entry. Until then it can't be graded or exported. Percent stays blank until every question has points.
- Gradebook writes are atomic (temp file + rename) and all file handlers run one at a time through `handle()`; dialogs stay outside that queue. Rechecks are tracked per question (`Segment.recheck`, the `stale` column: blank, IDs left like `q2; q3`, or `true` for all). Changing a box or max points rechecks that question for students with points on it (`applyKey()`); a different `key.pdf` or a replaced student PDF rechecks everything graded. Shown as `Recheck`, not counted as graded in the class badge, cleared per question by *Save & next* or all at once by *Confirm all rechecks*. *Recheck* visits only these questions, *Grade remaining* only ungraded ones, and clicking a student does both (`isDue()` in `App.tsx`). *Redraw* and *Edit region* change a box without touching IDs or grades. *Reset table* (`KeySetup.tsx`) keeps students' points too, except on questions that are gone. Questions are always sorted by ID number (`inOrder()`), and a new one takes the lowest free number. Adding a question keeps all points. Removing one erases only its points, after the teacher confirms (`erasePoints`).
- Core logic lives in `src/core/` (pure TS, tested in `tests/core.test.ts`); main process in `src/main/`; UI in `src/renderer/`. Keep core free of Electron/DOM imports. No silent errors: validate inputs, assert state, surface failures in the UI.

## Gradebook view and final grades

- `src/core/finalGrades.ts` works out everything the view shows (`gradebook:read`) from `gradebook.csv` plus `grade_format.json`, and stores nothing. A section is the average of its percentages, or points earned out of possible; the final is the weighted average of sections, scaled up over sections with nothing counted yet.
- Only `Graded` work counts. Missing work counts only if the assignment has `missingAs` (a percent, in `grade_format.json`). Averages leave missing work out either way.
- With more than one section, assignments are grouped by section (`buildGradebook()` sorts them) and get a `SectionTag`, also in the grading view. Section colors go by section order and avoid the curve colors; the name is always shown.
- `src/renderer/Gradebook.tsx` is view only: clicking a score opens it in the grading view. Rules that change final grades belong in `grade_format.json`, never in `gradebook.csv`.
- Distributions (`src/core/stats.ts`, `src/renderer/Distribution.tsx`): one small chart per class on a shared scale. Assignment charts leave missing work out; final-grade charts follow the missing rule because finals do.
- Every move between pages goes through `visit()` in `App.tsx`, which keeps the back/forward trail and asks about unsaved work. The grading view's own selections aren't in the trail, only students opened from the gradebook.
- ⌘Z: pen strokes in the grading view, key edits in the key editor (`shortcut()`). Typing in a field undoes itself. Key undo is dropped whenever the key is reloaded, because erased points can't come back.
- Curves (`src/core/curve.ts`): one per assignment (`curve`) and one for finals (`finalCurve`), saved as the rule, so results follow the scores. Order: assignment curves → sections → final → final curve. They use `Graded` work only, never lower a grade, and stop at 100% unless `over100`. A curve always covers every class: worked out per class by default, or from all of them together with `lump`. Finals made only of missing work (`hasGradedWork()`) and classes with nothing above 0% aren't curved. Kinds: `topAdd` and `average` add the same to everyone, until the top score is 100% or the average hits a target; `top` multiplies until the top score is 100%.
- *Grade settings* (`GradeFormatDialog.tsx`) edits everything in `grade_format.json`. The *Distribution & Curves* page (`CurvePage.tsx`) edits one curve next to its charts, as a preview until *Apply*. Both use `CurveFields.tsx`. The gradebook's *Show* list is the one place that says what's shown (full course, an assignment, or the student who's open), for the table and the charts, and clicking a name in a table changes it. It uses `appearance: base-select` so options can have a badge. Gray means before any curve on this page; each curve kind has its own color (`curve-*` classes) for badges and bars. The three were checked together for color blindness, so check a fourth before adding it.

## Straightening

- `src/core/align.ts` matches printed strokes on the key page to the student page: rough search → patches + consensus homography → optional smooth bend for curled paper. `locate()` decides per question whether to trust it and how much margin to add; unsure → whole page plus a notice, never a silent guess. Originals are never modified.
- `GradingPages.tsx` holds where each viewer was moved to, as a `Shift` relative to its starting crop, so *Link movement* can share one between the student's page and the key even when their crops differ.
- Runs in web workers via `src/renderer/aligner.ts`, in the background after upload. Saved to `<class>/alignment/<student>.json`, keyed on size+mtime of both PDFs and `ALIGN_VERSION` (bump it when results change).
- Tuned on simulated photos only (in the last run 0 of 1188 trusted answers were >3% off; earlier runs had about 0.1-0.3%, all cut-off or curled pages). When changing it, score it on random photos it wasn't tuned on, and count *trusted but wrong* first.

## Marks and marked PDFs

- Pen strokes (`src/core/marks.ts`) are stored in original-page positions in `<class>/marks/<student>.json`, saved with *Save & next*. `placer()`/`unplacer()` convert to and from the straightened view.
- `src/main/markedPdf.ts` (pdf-lib) writes `<class>/marked/<student>_marked.pdf` over the original pages. Generated output: `marked:pending` compares a hash of everything it was made from (`marked/.made.json`), so it's rewritten when points, key, marks or scan change, and removed when a student is no longer fully graded or is marked `Recheck`.
- Replacing a submission moves its marks and marked PDF to the trash with it.

## Performance & stability

- **Fast/responsive is a top priority** — no hangs or large load times. `PdfCache` (`src/renderer/pdf.ts`) keeps the key and the current student only; rendered pages are ~12 MB each, so `drop()` the rest. PDFs cross IPC as bytes, not base64.
- **Stable**: call the main process only through `invoke()` in `App.tsx`, and wrap UI actions in `attempt()` (shows errors) or `change()` (also saves/asks about unsaved work first; use it for anything that leaves or replaces the current view). Loads that can overlap take a number and drop outdated results. Validate names/existence/duplicates in main handlers.

## Releases

- Raise `version` in `package.json` and `package-lock.json`, update the release notes, and title the commit `Release v<version>`. It must be the last commit in the push: that runs the **Installers** workflow instead of **CI**. Installers can also be started from GitHub's Actions tab. It tests, builds, installs and starts the app on real Windows and Mac machines, and adds the installers to a *draft* release that's made at the start; the user publishes it, as soon as one system is done if they like (`installers.yml` makes the draft, `build-installer.yml` is each system's part). Notes for testers: `.github/release-notes.md`.
- Unsigned for now. Mac builds are ad-hoc signed (`identity: '-'`) so macOS offers *Open Anyway* instead of calling the app damaged.
- `scripts/licenses.js` runs in every build and writes `THIRD-PARTY-LICENSES.txt` (Help > *Open source licenses*) from the packages `src/` imports. It stops the build if a shipped package has no license file.
- Installers go in `release/`. Only `pdf-lib` is a real dependency; everything the renderer uses is bundled by Vite, so it belongs in `devDependencies`.
- `overrides` in `package.json` forces newer `tar`, `minimatch` and `semver` than electron-builder asks for, because its versions have known security issues. Drop them once `npm audit` is clean without them.
- Windows: a file open in another program can't be replaced. Use `rename()` in `main.ts` (retries briefly), never `fs.rename`; `handle()` turns the failure into `lockedMessage()`.
- There is no way to report a problem from the app yet, on purpose: v0 testers tell the user directly. GitHub issues were ruled out because testers don't have accounts.
- Reopening: the renderer keeps the last place (course, class, assignment, student or gradebook page) in `localStorage` as `lastPlace`, and `reopen()` in `App.tsx` goes back there at launch. Anything deleted since is left out, and it stops if the user clicks something first.
- Closing: the page blocks unloading while work is unsaved, and `will-prevent-unload` in `main.ts` asks. Only one copy of the app runs at a time.

## Verify

```sh
npm test        # core tests
npm run build   # tsc + vite
npm run smoke   # a whole grading session with made-up students, no visible window on Mac
npm start       # launch (downloads Electron the first time)
```

Unit tests cover `src/core` only, so run the app for anything else. Test with 2+ graded assignments: single-assignment tests hid a column-order bug. Screenshot: `node scripts/seed-demo.mjs /tmp/gd` then `GRADINGDESK_SCREENSHOT=/tmp/gd.png npx electron . --user-data-dir=/tmp/gd`.
