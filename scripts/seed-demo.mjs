import { promises as fs } from 'fs';
import path from 'path';
const userData = process.argv[2];
if (!userData) { console.error('Usage: node scripts/seed-demo.mjs <user-data-dir>'); process.exit(1); }
const root = path.join(userData, 'courses');
const courses = ['Math 101', 'History 201'];
const assignments = ['Quiz 1', 'Homework 1'];
const classes = ['Period 1', 'Period 2'];
for (const course of courses) {
  for (const cls of classes) {
    const rows = [['student_id', 'name'], ...Array.from({ length: 4 }, (_, i) => [`00${i + 1}`, `Student ${i + 1}`])];
    await fs.mkdir(path.join(root, course, 'manifests'), { recursive: true });
    await fs.writeFile(path.join(root, course, 'manifests', `${cls}.csv`), rows.map(r => r.join(',')).join('\n') + '\n');
  }
  for (const a of assignments) {
    const base = path.join(root, course, 'assignments', a);
    await fs.mkdir(base, { recursive: true });
    await fs.writeFile(path.join(base, 'template.json'), JSON.stringify({ questions: [{ id: 'q1', page: 1, region: { x: 0.1, y: 0.1, width: 0.8, height: 0.3 } }] }, null, 2));
    await fs.writeFile(path.join(base, 'key.json'), JSON.stringify({ maxPoints: { q1: 10 } }, null, 2));
    for (const cls of classes) await fs.mkdir(path.join(base, cls), { recursive: true });
  }
  await fs.writeFile(path.join(root, course, 'gradebook.csv'), 'student_id,name,class\n');
}
console.log(`Seeded demo workspace at ${root}`);
