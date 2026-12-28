// Fills a throwaway user-data folder with courses for screenshots. No PDFs, so nothing is gradable.
import { promises as fs } from 'fs';
import path from 'path';
const userData = process.argv[2];
if (!userData) { console.error('Usage: node scripts/seed-demo.mjs <user-data-dir>'); process.exit(1); }
const root = path.join(userData, 'courses');
const assignments = ['Homework 1', 'Quiz 1'], classes = ['Period 1', 'Period 2'];
const students = c => [1, 2, 3, 4].map(i => i + 4 * classes.indexOf(c)).map(i => [`00${i}`, `Student ${i}`]);
const key = { boxes: { q1: { page: 1, region: { x: 0.1, y: 0.1, width: 0.8, height: 0.3 } } } };
const csv = rows => rows.map(r => r.join(',')).join('\n') + '\n';
for (const course of ['Math 101', 'History 201']) {
  await fs.mkdir(path.join(root, course, 'manifests'), { recursive: true });
  for (const cls of classes) await fs.writeFile(path.join(root, course, 'manifests', `${cls}.csv`), csv([['student_id', 'name'], ...students(cls)]));
  for (const a of assignments) {
    for (const cls of classes) await fs.mkdir(path.join(root, course, 'assignments', a, cls), { recursive: true });
    await fs.writeFile(path.join(root, course, 'assignments', a, 'key.json'), JSON.stringify(key, null, 2));
  }
  const header = ['class', 'student_id', 'name', ...assignments.flatMap(a => [`q_${a}_q1_10pts`, `${a}_total_10pts`, `${a}_percent`, `${a}_submitted`, `${a}_late`, `${a}_stale`])];
  await fs.writeFile(path.join(root, course, 'gradebook.csv'), csv([header, ...classes.flatMap(c => students(c).map(s => [c, ...s, ...assignments.flatMap(() => ['', '', '', 'no', '', ''])]))]));
}
console.log(`Seeded demo workspace at ${root}`);
