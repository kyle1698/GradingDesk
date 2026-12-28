An early test version of GradingDesk, an offline app for grading by hand: each student's answer next to the key. Please try it and tell us what's confusing, missing or broken.

**Use made-up students, or keep your own copy of any real grades.** This version is new.

**Courses from 0.2.0 and 0.1.0 don't open in this version.** See *Updating* below before you install.

## New in 0.3.0

- **Late work:** mark everyone who hasn't turned in an assignment as late, or just one student, and set how much late work loses.
- **Change how one score counts:** click ▾ next to it in the gradebook to set the grade yourself or drop it.
- **Drop lowest:** leave out each student's lowest scores in a section.
- **Saving is clearer:** *Save & next* or *Save* (⌘S or Ctrl+S). A badge always says *Saved* or *Not saved*, and leaving a student asks first.
- Max points show in the gradebook, like `10pts`. *Missing* is red, and *Late* is yellow.
- *Upload student submissions* is now under Assignments.
- GradingDesk asks before using a folder with other things in it as a workspace.

## Updating from 0.2.0 or 0.1.0

The gradebook file changed, so older courses have to be created again, and **their grades don't carry over**. If you're in the middle of grading something you need, finish it before you update.

1. Close GradingDesk and install as below. No need to uninstall; on a Mac, choose *Replace* when asked.
2. Create the course again under a new name. The old one stays in the list, but it can't be opened.
3. Reuse the old course's files. Click the workspace path at the top to find its folder:
   - **Classes:** *Import manifest*, from `manifests`.
   - **Keys:** *Import key*, and pick the assignment's folder in `assignments`.
   - **Student PDFs:** *Upload student submissions*, and pick the class's folder inside the assignment.

Nothing in the old course is changed. Its grades are still in its `gradebook.csv`, which opens in Excel or Google Sheets.

## Install

Don't see your download below yet? Windows and Mac are added as each one is ready, so check back a little later.

**Windows:** download `…-windows-setup.exe` and open it. If you see "Windows protected your PC", click *More info*, then *Run anyway*.

**Mac:** download `…-mac-arm64.dmg` (Apple chip: M1 or newer) or `…-mac-x64.dmg` (Intel). Not sure? Apple menu > *About This Mac*. Open it and drag GradingDesk to Applications. The first time you open it, macOS blocks it:
1. Close the message.
2. Go to *System Settings > Privacy & Security* and scroll down to *Security*.
3. Click *Open Anyway* next to GradingDesk.

The warnings appear because this test version isn't signed with a paid certificate yet. A school-managed computer may not allow it at all.

## Found a problem?

Tell the person who sent you this what happened and what you expected. Ideas and "this was confusing" are just as useful. Leave out student names, work and grades, and screenshots that show them. The app itself never sends anything.

How to use it: see the [README](https://github.com/kyle1698/GradingDesk#use).
