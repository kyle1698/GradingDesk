# GradingDesk

A fully offline app to assist in grading and organizing student work. It shows each student's answer next to the key, and you type the points.

**DISCLAIMER:** Still under development, so it might have bugs or issues. Keep your own copy of any real grades.

## Install

Download it for Windows or Mac from [Releases](https://github.com/kyle1698/GradingDesk/releases). The steps are at the top of each release.

## Use

1. **Create a course**, then its classes. A class list is a CSV file with the columns `student_id,name`.
2. **Create an assignment** and link the classes that get it.
3. **Upload the key** as a PDF, and draw a box around each question.
4. **Upload student submissions**, one PDF per student, named by student ID (`001.pdf`).
5. **Grade.** Type the points and press Enter to save and go to the next one. You can also write on the page with the pen.
6. **Open the gradebook** for final grades, charts and curves. *Grade settings* has section weights, late penalties and dropped scores.

Once a student's work is fully graded, *Marked PDFs* has a copy with your marks and the scores.

## Good to know

- Student PDFs must be the same worksheet as the key, with the pages in the same order. Tilted or skewed scans are straightened for you.
- A student can only be in one class per course.
- Due dates can be set separately for each class and assignment. Late tags are set or cleared for the selected class, and late changes can be undone.
- If a key or a student's PDF changes after grading, the affected questions are tagged *Recheck*.

## Your files

Everything stays in the folder you pick the first time you open the app, so back it up like any other.

- `gradebook.csv` in each course has all the points, and opens in Excel or Google Sheets.
- `gradebook_rules.json` next to it has the grade settings.
- Deleted items move to the `.trash` folder.

## Roadmap

Ideas for later, not started yet:

- **Works with school systems:** import assignments and student work from apps like Canvas and Frontline, and export the gradebook back to them.
- **Grading assistant:** suggests a score for each answer using computer vision, not an AI chatbot. The teacher approves every score.
- **Assignment templates:** type in the problems and print a worksheet that's easy to grade in GradingDesk.
- **Version generator:** make several versions of an assignment, each with its own key.

## Develop

```sh
npm install
npm run build
npm start        # the first time, this downloads Electron
npm test
npm run smoke    # a whole grading session with made-up students
npm run dist     # installers for this system, in release/
```

## License

[MIT](LICENSE)
