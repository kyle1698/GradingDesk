# GradingDesk

**D**igital **E**valuation with **S**ide-by-side **K**eys. Offline desktop app for grading by hand: each student answer appears next to the key, and you type the points. No auto grading, no network, no telemetry.

## Install

Download the installer for Windows or Mac from [Releases](https://github.com/kyle1698/GradingDesk/releases), and follow the steps there to get past the "unknown developer" warning.

## Run from source

```sh
npm install
npm run build
npm start
```

The first `npm start` downloads Electron, so it needs the internet once.

## Use

1. **Where things are kept.** The first time you open it, GradingDesk asks where to keep your courses. They're normal files in that folder, so back it up like any other. *Default workspace* at the top opens it, and *Settings* in the menu bar changes it.
2. **Course and class.** Create a course and choose how its final grades work: total points, or weighted sections like Homework 40% and Tests 60% (change it later from the course's ⋯ menu). Create a class, with its manifest if you have one: a CSV file of its students, with the columns `student_id,name`. *Edit students* and *Import manifest* change the list later.
3. **Assignment.** Create an assignment, pick its section if the course has several, select it, and use *Link all classes*, or the green `+` for just some.
4. **Key.** *Upload key PDF*, enter the number of questions and, if most are worth the same, the default points, then *Create table*. Drag a box around each question in turn. *Redraw* replaces a box, and *Edit region* moves or resizes it. The key is *Valid* once every question has a box and points. *Reset table* starts over. Only removing a question erases students' points, and only that question's.
5. **Student work.** Name each PDF with the student ID (`001.pdf`), click *Upload student submissions* under Assignments, and pick the files or their folder. Each file goes to that student's class, so there's no need to select one. If some students already have a PDF, you can add just the new ones or replace them.
6. **Grade.** *Grade remaining* goes through questions without points yet, *Recheck* through ones that changed after grading, and *Grade all* through every question of every student, keeping points until you change them. They start with the selected class, then do the others. Type points, press Enter (*Save & next*). *Save* (⌘S, or Ctrl+S) saves without moving on. *Next* and *Previous* only look around: *Not saved* lists anything you still have to save. Clicking one student grades just them. Pick *Move* to drag the page and zoom by scrolling; pinching and the +/− buttons always work. *Link movement* moves the student's page and the key together.
7. **Mark up.** Draw on the student's page with the pen, which is on by default. Once every question is graded, the app saves `<class>/marked/<student_id>_marked.pdf` with your marks and the scores; *Marked PDFs* opens the folder.
8. **Late work.** *Mark all missing as late* flags everyone who hasn't turned in the assignment, and *Mark all late as missing* undoes it for those who still haven't. For one student, use the *Late* checkbox while grading. The flag stays when the work comes in.
9. **Gradebook.** Switch to *Gradebook* at the top to see a whole course, grouped by section, with section and final grades. *Show* picks the full course or one assignment, and clicking an assignment, a student or a score goes deeper. Only finished work counts. *Distribution & Curves* charts scores class by class, for final grades or one assignment, and lets you try a curve before applying it. *Grade settings* has the rules for final grades: sections and weights, dropping the lowest scores, what missing work counts as, the late penalty, and curves. ▾ next to a score marks it late, sets the grade by hand or drops it, for that student only. Scores themselves never change.

GradingDesk opens where you left off. Back and forward: ← → at the top, a mouse's side buttons, or ⌘[ and ⌘]. ⌘Z (Ctrl+Z on Windows) undoes pen marks and key edits; add Shift to redo.

Grades are in `<workspace>/<course>/gradebook.csv`: each question's points, with what it's out of in the column title, plus the total and percent per assignment. *submitted* is `yes`, `no`, or `N/A` if the assignment wasn't given to that student (their class isn't linked, or they joined after grading started). *late* is `yes` or blank. How scores count is kept apart, in `gradebook_rules.json`. *stale* (*Recheck* in the app) lists questions that changed after they were graded, or `true` for all of them. Changing a question's box or points rechecks only that question; a new key PDF or student PDF rechecks everything graded. Confirm them one by one with *Recheck*, or use *Confirm all rechecks* if the change doesn't affect grades. Deleted items go to `<workspace>/.trash/`. *Export key* saves a folder with `key.pdf` and `key.json`; *Import key* loads one, including straight from another assignment's folder.

## Limits (v1)

- A student ID can only be in one class per course.
- Student PDFs must be the same worksheet as the key, with pages in the same order. If the page count differs, you grade from full pages.
- Tilted, skewed, upside-down and mildly curled scans are straightened to match the key. When the app isn't sure, it shows the whole page and says so.

## Roadmap

Ideas for later, not started yet:

- **Grading assistant:** suggests a score for each answer using computer vision, with no AI chatbot involved. The teacher still approves every score.
- **Assignment templates:** type in the problems and get a worksheet to print, spaced so it's easy to grade in GradingDesk.
- **Version generator:** make several versions of an assignment from one key by varying the questions, each with its own key.

## Develop

```sh
npm test
npm run build
npm run smoke   # a whole grading session with made-up students
npm run dist    # installers for this system, in release/
```

## License

[MIT](LICENSE)
