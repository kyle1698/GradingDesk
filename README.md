# GradingDesk

**D**igital **E**valuation with **S**ide-by-side **K**eys. Offline desktop app for grading by hand: each student answer appears next to the key, and you type the points. No auto grading, no network, no telemetry.

## Install and run

```sh
npm install
npm run build
npm start
```

If `npm start` says *"Electron failed to install correctly"*:

```sh
npm install-scripts approve electron esbuild
node node_modules/electron/install.js
```

## Use

1. **Course and class.** Create a course, create a class, select the class and use *Import CSV* under Students (columns `student_id,name`).
2. **Assignment.** Create an assignment, select it, and link classes with the green `+`.
3. **Key.** *Upload key PDF*, drag a box around each question, give each one points (Enter jumps to the next), then *Save key*. *Edit key* reopens it.
4. **Student work.** Name each PDF with the student ID (`001.pdf`), click *Upload student submissions*, and pick the files or their folder. Select a class first to upload to just that class.
5. **Grade.** Click *Grade*, type points, press Enter. It moves to the next question, then the next student. Drag or pinch the pages to see more.
6. **Mark up.** Pick *Pen* to draw on the student's page. Once every question is graded, the app saves `<class>/marked/<student_id>_marked.pdf` with your marks and the scores; *Marked PDFs* opens the folder.

Grades are in `<workspace>/<course>/gradebook.csv`. Deleted items go to `<workspace>/.trash/`. *Export key* saves a folder with `key.pdf` and `key.json`; *Import key* loads one, including straight from another assignment's folder.

## Limits (v1)

- Student PDFs must be the same worksheet as the key, with pages in the same order. If the page count differs, you grade from full pages.
- Tilted, skewed, upside-down and mildly curled scans are straightened to match the key. When the app isn't sure, it shows the whole page and says so.

## Develop

```sh
npm test
npm run build
npm run dist    # installers
```
