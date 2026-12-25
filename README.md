# gradingApp

Offline Electron + React/TypeScript app: course → assignment → class. Define a template (PDF, one box per question) and a key PDF, then grade handwritten student PDFs manually — student crop vs. key crop side by side, points entered by hand. No auto grading, no network, no telemetry.

## Install and run

```sh
npm install
npm run build
npm start
```

If `npm start` fails with *"Electron failed to install correctly"*, approve the install script and fetch the binary:

```sh
npm install-scripts approve electron esbuild
node node_modules/electron/install.js
```

## How to use it

1. **Workspaces & columns.** Pick a workspace (Open/New/Reset, Recent ≤5 in `userData/settings.json`, outside the workspace). Use the Courses → Assignments → Classes columns (`+` to create, ✕ soft-deletes to `.trash/`, Rename moves manifest + per-assignment folders + gradebooks). Classes come from `manifests/*.csv`; `+ Class` creates a header-only manifest and no assignment folder.
2. **Import the roster.** Use the `.csv` file input (not the dialog button) to import a manifest with columns `student_id,name`. Student IDs are treated as text, so leading zeros (`00123`) are preserved.
3. **Template and key.** Click *Upload template PDF*, then drag a box on the page for each question (each becomes `q1`, `q2`, … with a default max of 10 — edit it if needed). Click *Upload key PDF* (a completed worksheet with the same layout), then *Save template.json / key.json*.
4. **Add student PDFs.** Copy them into the app's data folder, named by student ID:
   ```
   ~/Library/Application Support/gradingApp/courses/<course>/assignments/<assignment>/<class>/
     00123.pdf
   ```
5. **Grade.** Click a student. You'll see the student crop beside the key crop for each question (use *Show original* to see the full page, and *Previous*/*Next* to move between questions). Type points in the box — decimals and above-max values are allowed, negatives are rejected — then *Confirm & save*. Nothing is saved until you confirm.
6. **Compile.** Click *Regenerate course gradebook.csv* to build the course-wide long-form gradebook from all per-class gradebooks.

## Layout

`<workspace>/<course>/manifests/<class>.csv` (workspace = folder containing course folders directly; default `userData/courses`) · `assignments/<assignment>/{template.pdf, template.json, key.pdf, key.json, <class>/<student_id>.pdf, gradebook/<class>.csv}` · `<course>/gradebook.csv` (compiled, long form).

## Develop

```sh
npm test        # core logic tests
npm run build   # type-check + bundle
npm run dist    # packaged builds (macOS dmg, Windows nsis, Linux AppImage)
```

## Known limits (v1)

- Page 1 only for templates/questions; PDF templates only (no image uploads yet).
- Student PDFs must match the template's layout, page size, and order — no deskew or alignment. A page-count mismatch falls back to full-page manual grading.
- Manual grading only; auto transcription/verdicts are a later phase.
