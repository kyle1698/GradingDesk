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

- A **workspace** is a directory containing course folders directly: `<course>/manifests/<class>.csv` · `assignments/<assignment>/{key.pdf, key.json, <class>/<student_id>.pdf}` · `<course>/gradebook.csv` · `<course>/gradebook_rules.json`. An assignment's `key.json` is only its boxes, `{ boxes: { id: { page, region } } }`; in memory a question without a box has no `page` or `region` (check `isDrawn()`). The user picks a default workspace on first launch (`home` in `settings.json`, suggested `Documents/GradingDesk`); `userData/courses` is only for 0.1.0 test copies that already have courses there; `src/main/main.ts` keeps one mutable `root()` used by every handler.
- **`gradebook.csv` is the one record of what happened** (the user's rule: one source of truth, always): the assignments, their questions, max points, everyone's points, who turned it in and who was late. Nothing in it says how a score counts. Titles carry the max points (`q_hw1_q1_10pts`, `hw1_total_50pts`), then `_percent`, `_submitted` (`yes`, `no`, `N/A`), `_late` (`yes` or blank) and `_stale`. `readHeader()` in `src/core/courseGradebook.ts` reads the questions back from the titles, and `serializeCourseGradebook()` refuses names it couldn't read back. Total and percent are for people reading the file; they're worked out on every save, never read. It's meant to be importable on its own later, without PDFs or keys, so keep it complete.
- **Changing the format:** `version` in `gradebook_rules.json` (`FORMAT_VERSION`) covers all of a course's files. It's the release that last changed the format, not the one that saved the course, so releases with the same format can share courses. When a release changes the format, set it to that release and add the update in `readRules()` in `main.ts`, which every load goes through; keep a copy of the old files first. A course with a higher version is refused, unchanged. The CSV has no version of its own (it would break spreadsheets, or disagree with the other one): its titles are the format. So never change what an existing column means; give it a new name.
- `course:list` only lists folders with a gradebook or a rules file (`isCourse()`), because a workspace can have other folders in it. There's no marker file for workspaces: it could get lost when courses are copied. `pickWorkspace()` asks first when a picked folder contains folders that aren't courses, only files, or is itself a course. Recent workspaces and the last one open without asking. Opening a course never creates its gradebook: a missing one is an error.
- Every assignment in the gradebook needs its folder and the other way round, or the course refuses to load. Boxes for questions that aren't in the gradebook are ignored with a warning. Save the gradebook before `key.json`: it's the one that can be locked.
- **`<course>/gradebook_rules.json`** (`src/core/gradebookRules.ts`) says how scores count: sections with a weight, `combine` (`percentages` or `points`) and `dropLowest`; each assignment's section, what missing work counts as, late penalty and curve; the curve on finals; and `students`, the teacher's choices for one student's assignment (`{ dropped: true }` or `{ grade: 85 }`), by student ID. It never changes scores. It also has course metadata: each assignment's optional `due`, a map from class name to an informational `YYYY-MM-DD` due date (`pickDue()`, `withDue()`, `withoutDue()`); dates never affect scores or set late flags. One per course, shared by all classes; total points grading is a single `points` section at 100%. Every course has one, from the moment it's created. Creating, renaming, deleting or restoring an assignment must update it, and so must removing a class or unlinking one (`pickChoices()`, `withChoices()`). A new assignment starts with the missing rule and late penalty that all the others share (`sharedByAll()`), if they do.
- A rules file without a version means the course is from before 0.3.0 or damaged, and it has to be created again. Old courses aren't converted, and there's no code that recognizes them, on purpose: the user doesn't want to maintain any, and they were all tests. An old assignment's folder can still be imported as a key.
- **Export/Import key** uses a plain folder holding `key.pdf` and a `key.json` with `{ questions, maxPoints }`, since it has to work without a gradebook. Importing copies the points into the gradebook. Another assignment's own folder works too: its points come from the gradebook of its course.
- **Workspaces** (see plan): `workspace:current/open/new/recent/use-default/pick-default`, recents max 5 in `userData/settings.json`. **Open/New workspace** (native picker; New uses `createDirectory`) switches `root()`; last workspace + recents (max 5, most-recent-first) persist in `userData/settings.json`, outside the workspace. Switching clears selection/grading state and prompts if points are unsaved.
- **Classes come from `manifests/*.csv`**, not assignment folders — an assignment need not be given to every class. `assignments/<assignment>/<class>/` folders are created by `assignment:link`. UI: Courses → Classes → Assignments → Students columns on top, then a fixed bar for the selected assignment (a Key section and a Grading section, each with its status and buttons, visible while grading), then the scrolling workbench with either the grading view or the key editor.
- **Soft delete only**: `course`/`assignment`/`class` deletes move trees via `fs.rename` into `<workspace>/.trash/<timestamp>-<name>/` (class delete moves manifest + all per-assignment folders; assignment delete, class delete and unlink also save the removed grades as JSON). `trash:restore` exists but has no UI.

## Direction

The core stays generic: `<student_id>.pdf` files in, one `gradebook.csv` out. Support for other apps (Canvas etc.) comes later as per-app translators on both ends, submission import and gradebook export. Don't put app-specific formats in the core.

The README's Roadmap lists ideas for much later. Don't build toward them unless the user asks.

## Rules

- `student_id` is always a **string** — never parse as a number (leading zeros). Match by exact filename stem, case-insensitively; flag duplicates/unmatched, never guess. Submission matching lives in `src/core/submissions.ts` and covers every class linked to the assignment, whichever class is selected; Canvas-style file names need a translator in front of it.
- A `student_id` is unique across a course: a student is in one class only. Imports (and restores) that would break this are refused; IDs already shared are listed in a banner until fixed (`sharedIds()` in `src/core/manifest.ts`), but the course still opens.
- **Missing** means given but not turned in: no PDF and no points. It isn't stored, only `_submitted` is. `markSubmitted()` sets that from the PDFs on every load and save; a PDF also turns N/A into given. **Late** is a separate flag that only the teacher sets, before or after the work comes in (*Mark missing as late*, a checkbox while grading, or the gradebook). It stays when work arrives or is replaced, until the teacher unticks it or uses *Clear late tags*, which removes every one in that class, including tags set individually. Bulk marking and clearing are always scoped to the selected class + assignment, in the Classes footer. Late and Missing are separate badges, and someone can have both. Until it's turned in, late work follows the missing rule; after that, the late penalty. Due dates are edited per linked class through the Classes footer's Add/Edit due date dialog, shown as an MM/DD/YYYY badge next to the class's graded count (green through the due day, orange afterward), and are informational only.
- **Late-only undo/redo** (`src/core/lateHistory.ts`, the `latePast`/`lateFuture` stacks in `main.ts`) covers bulk late actions and individual late changes, not score choices, due dates, grades, submissions or structural edits. It stores exact before/after booleans for changed students (no file snapshots), capped at 50 actions per course per app session, in memory only. Undo refuses if a flag no longer matches the recorded result; structural actions and workspace switches invalidate the course's history. The keyboard shortcut is the fallback after native text, pen and key-editor undo.
- Typing points or drawing changes only what's on screen. *Save & next* writes every edit of that student and says what it wrote; *Save* (⌘S) writes the same but stays, and doesn't clear the question's recheck. *Next* and *Previous* write nothing. What isn't saved is worked out by comparing with `savedPoints`/`savedStrokes` (`src/core/edits.ts`), shown in a badge that always says *Saved* or *Not saved*, and leaving the student asks to save, discard or cancel. Closing or quitting asks from the main process (`unsaved` in `main.ts`), then carries on once the page has saved.
- **N/A** means the class isn't linked, or the student joined after grading of that assignment started. Students added before that get the linked work, as does a whole class where nobody has it (`giveLinked()`).
- Regions are normalized `0–1` coordinates per page. Fixed input format only: student PDFs must match the key's layout, page size, and order. Page-count mismatch → all pages of both shown, no crops. Boxes can go on any key page, and may overlap (no warning: overlap helps avoid cutting off work).
- Everyone in a class list must have a gradebook row, or they can't be graded. `loadBook()` adds missing rows (`syncClass()`), and the app says so when the course opens. People do edit `manifests/*.csv` directly: a v0.1.0 tester saved a Google Sheets download over one, and that class couldn't be graded. `gradebook.csv` is saved before the class list, so a failed save can't separate them.
- Problems are shown at the field: class `bad` plus `<Why>` (`Why.tsx`) for wrong entries, `needs` for ones not filled in yet. `formatProblems()` says which section or assignment each problem is in.
- Points: decimals (dot only, `.5` is saved as `0.5`), above max allowed, negatives rejected, empty = ungraded. Total/percent only when every question is graded. The key is *Invalid* until every question has a box and a `maxPoints` entry. Until then it can't be graded or exported. Percent stays blank until every question has points.
- Gradebook writes are atomic (temp file + rename) and all file handlers run one at a time through `handle()`; dialogs stay outside that queue. Rechecks are tracked per question (`Segment.recheck`, the `stale` column: blank, IDs left like `q2; q3`, or `true` for all). Changing a box or max points rechecks that question for students with points on it (`applyKey()`); a different `key.pdf` or a replaced student PDF rechecks everything graded. Shown as `Recheck`, not counted as graded in the class badge, cleared per question by *Save & next* or all at once by *Confirm all rechecks*. *Recheck* visits only these questions, *Grade remaining* only ungraded ones, and clicking a student does both (`isDue()` in `App.tsx`). *Redraw* and *Edit region* change a box without touching IDs or grades. *Reset table* (`KeySetup.tsx`) keeps students' points too, except on questions that are gone. Questions are always sorted by ID number (`inOrder()`), and a new one takes the lowest free number. Adding a question keeps all points. Removing one erases only its points, after the teacher confirms (`erasePoints`).
- Core logic lives in `src/core/` (pure TS, tested in `tests/core.test.ts`); main process in `src/main/`; UI in `src/renderer/`. Keep core free of Electron/DOM imports. No silent errors: validate inputs, assert state, surface failures in the UI.

## Gradebook view and final grades

- `src/core/finalGrades.ts` works out everything the view shows (`gradebook:read`) from `gradebook.csv` plus `gradebook_rules.json`, and stores nothing. A section is the average of its percentages, or points earned out of possible; the final is the weighted average of sections, scaled up over sections with nothing counted yet.
- Only `Graded` work counts, plus missing work if the assignment has `missingAs` (a percent), plus grades set by hand. Averages leave missing work out either way.
- Order for each score: assignment curve → late penalty (percentage points, so 10% turns 80% into 70%, never below 0) → a grade set by hand, which replaces both → dropped by hand → `dropLowest` per section, which always leaves one. Curves use the scores before all of that, so one student's penalty, edit or drop never changes anyone else's grade. Drop lowest is worked out every time and never stored.
- With more than one section, assignments are grouped by section (`buildGradebook()` sorts them) and get a `SectionTag`, also in the grading view. Section colors go by section order and stay away from green, red, pink, yellow and orange, which badges use or resemble (*Graded*, *Missing*, *Late* and *Recheck*, *Not saved*), and from the curve colors. They were checked together, also for color blindness; the name is always shown.
- In `src/renderer/Gradebook.tsx`, clicking a score opens it in the grading view, and ▾ next to it opens `ScoreDialog.tsx` (late, a grade set by hand, dropped). Anything that changes how a score counts belongs in `gradebook_rules.json`, never in `gradebook.csv`.
- Distributions (`src/core/stats.ts`, `src/renderer/Distribution.tsx`): one small chart per class on a shared scale. Assignment charts leave missing work out; final-grade charts follow the missing rule because finals do.
- Every move between pages goes through `visit()` in `App.tsx`, which keeps the back/forward trail and asks about unsaved work. The grading view's own selections aren't in the trail, only students opened from the gradebook.
- ⌘Z: pen strokes in the grading view, key edits in the key editor (`shortcut()`). Typing in a field undoes itself. Key undo is dropped whenever the key is reloaded, because erased points can't come back.
- Curves (`src/core/curve.ts`): one per assignment (`curve`) and one for finals (`finalCurve`), saved as the rule, so results follow the scores. They use `Graded` work only, never lower a grade, and stop at 100% unless `over100`. A curve always covers every class: worked out per class by default, or from all of them together with `lump`. Finals made only of missing work (`hasGradedWork()`) and classes with nothing above 0% aren't curved. Kinds: `topAdd` and `average` add the same to everyone, until the top score is 100% or the average hits a target; `top` multiplies until the top score is 100%.
- *Grade settings* (`GradeFormatDialog.tsx`) edits everything in `gradebook_rules.json` except the choices for single students. The *Distribution & Curves* page (`CurvePage.tsx`) edits one curve next to its charts, as a preview until *Apply*. Both use `CurveFields.tsx`. The gradebook's *Show* list is the one place that says what's shown (full course, an assignment, or the student who's open), for the table and the charts, and clicking a name in a table changes it. It uses `appearance: base-select` so options can have a badge. Gray means before any curve on this page; each curve kind has its own color (`curve-*` classes) for badges and bars. The three were checked together for color blindness, so check a fourth before adding it.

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
- **Release notes** (`.github/release-notes.md`) are for teachers, so keep them short (about 300 words) and in plain words. Rewrite them for each release, in the 0.3.0 format:
  1. The one-line description and the **DISCLAIMER**, same as the README's.
  2. *Install*: numbered steps for Windows, then Mac, and the link to the README's *Use*. If updating needs any care, its first line says so and points to *Updating*.
  3. *New in <version>*: about four main changes, one line each. Leave out small tweaks.
  4. *Updating*: only if there's something to do or lose, such as courses that won't open.
  - No *Found a problem?* section until there's a real ticket system.
  - The draft copies this file when it's made. If the notes change after that, the user has to paste them into the draft.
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

In an agent sandbox, use this instead of `npm run smoke`, then look at the screenshot (Claude Code: start it with `nonet`, see your global rules):
`npx electron --no-sandbox --disable-gpu scripts/smoke.js`
It saves the screenshot to `smoke.png` in the temp folder. Set `SMOKE_SHOT=dist-electron/smoke.png` if you can't open files there.

Unit tests cover `src/core` only, so run the app for anything else. Test with 2+ graded assignments: single-assignment tests hid a column-order bug. Screenshot: `node scripts/seed-demo.mjs /tmp/gd` then `GRADINGDESK_SCREENSHOT=/tmp/gd.png npx electron . --user-data-dir=/tmp/gd`.
