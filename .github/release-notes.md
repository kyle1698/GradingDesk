A fully offline app to assist in grading and organizing student work.

**DISCLAIMER:** Still under development, so it might have bugs or issues. Keep your own copy of any real grades.

## Install

**Already using GradingDesk?** Courses from older versions won't open in this one. Read *Updating* below first.

**Windows**
1. Download the file ending in `windows-setup.exe` and open it.
2. If you see "Windows protected your PC", click *More info*, then *Run anyway*.

**Mac**
1. Download the file ending in `mac-arm64.dmg` (M1 or newer) or `mac-x64.dmg` (Intel). *About This Mac* in the Apple menu says which you have.
2. Open it and drag GradingDesk to Applications.
3. Open GradingDesk. macOS blocks it the first time, so close the message.
4. In *System Settings > Privacy & Security*, scroll down and click *Open Anyway*.

You see these warnings because the app isn't signed with a paid certificate yet. If your download is missing, check back in a little while.

[How to use it](https://github.com/kyle1698/GradingDesk#use)

## New in 0.3.0

- **Late work:** tag it as late and set a penalty.
- **Drop lowest:** leave out each student's lowest scores in a section.
- **Change one grade:** click ▾ next to a score to set the grade yourself or drop it.
- **Clearer saving:** a badge always says *Saved* or *Not saved*.

## Updating

Older courses have to be created again, and **their grades don't carry over**. Finish any grading you need before you install.

1. Install the new version. On a Mac, choose *Replace*.
2. Create the course again under a new name.
3. Bring back your files from the old course's folder:
   - **Class lists:** *Import manifest*, from `manifests`
   - **Keys:** *Import key*, from the assignment's folder in `assignments`
   - **Student work:** *Upload student submissions*, from the class's folder inside the assignment

Your old course isn't changed, and its `gradebook.csv` still opens in Excel or Google Sheets.
