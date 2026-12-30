// Runs a whole grading session with made-up students in a throwaway folder, to check the app on a system nobody here uses.
// Usage: npm run build && npm run smoke. Saves a screenshot to smoke.png in the temp folder, or to SMOKE_SHOT.
const { app, dialog } = require('electron'), fs = require('fs'), os = require('os'), path = require('path'), { spawn } = require('child_process');
const { PDFDocument } = require('pdf-lib'), assert = require('assert');
const fail = e => { console.error('SMOKE FAILED', e); process.exit(1); };
process.on('uncaughtException', fail); process.on('unhandledRejection', fail); setTimeout(() => fail('took too long'), 120000);
dialog.showErrorBox = (title, text) => fail(`${title}: ${text}`);
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'gradingdesk-smoke-')); app.setPath('userData', path.join(home, 'app')); app.setPath('documents', home);
if (process.platform === 'darwin') app.setActivationPolicy('prohibited');
const wait = ms => new Promise(r => setTimeout(r, ms));
async function pdf(name, text) {
  const doc = await PDFDocument.create(); for (const n of [1, 2]) doc.addPage([612, 792]).drawText(`${text} page ${n}`, { x: 80, y: 600, size: 32 });
  const file = path.join(home, name); fs.writeFileSync(file, await doc.save()); return file;
}
// Holds a file the way Excel does: others may read it, but not replace it.
async function hold(file) {
  const p = spawn('powershell', ['-NoProfile', '-Command', `$f=[IO.File]::Open('${file}','Open','ReadWrite','Read'); 'held'; Start-Sleep 60`]);
  await new Promise((done, no) => { p.stdout.once('data', done); p.once('exit', () => no(new Error('could not hold the file'))); });
  return async () => { const gone = new Promise(r => p.once('exit', r)); p.kill(); await gone; };
}
app.on('browser-window-created', (_e, w) => {
  if (process.platform === 'darwin') { w.setOpacity(0); w.setFocusable(false); }
  w.webContents.once('did-finish-load', () => run(w).catch(fail));
});
async function run(w) {
  const js = code => w.webContents.executeJavaScript(code, true), call = (...a) => js(`window.api.invoke(...${JSON.stringify(a)}).then(value => ({ value }), e => ({ error: e.message }))`);
  const api = async (...a) => { const r = await call(...a); if (r.error) throw new Error(`${a[0]}: ${r.error}`); return r.value; };
  const step = async (name, fn) => { await fn(); console.log('ok', name); };
  const at = (...p) => path.join(home, 'GradingDesk', 'Math 101', ...p), box = (id, y) => ({ id, page: 1, region: { x: 0.1, y, width: 0.8, height: 0.2 } });
  const key = { questions: [box('q1', 0.1), box('q2', 0.4)], maxPoints: { q1: 5, q2: 5 } }, grades = () => fs.readFileSync(at('gradebook.csv'), 'utf8');
  const both = { sections: [{ name: 'Homework', weight: 40, combine: 'percentages' }, { name: 'Tests', weight: 60, combine: 'points' }], assignments: {} };
  const click = text => js(`(() => { const b = [...document.querySelectorAll('button')].find(b => b.textContent.trim().startsWith(${JSON.stringify(text)})); if (!b) throw new Error('no button ' + ${JSON.stringify(text)}); b.click(); })()`);
  const until = async (code, what) => { for (let i = 0; i < 100; i++) { if (await js(code)) return; await wait(100); } throw new Error(`never saw ${what}`); };
  await step('first launch asks where to keep courses', async () => {
    await until(`!!document.querySelector('dialog[open]')`, 'the question'); assert.match(await js(`document.querySelector('dialog').innerText`), /Where should GradingDesk keep your courses/);
    await click('Use this folder'); await until(`!document.querySelector('dialog[open]')`, 'the question closing'); assert(fs.existsSync(path.join(home, 'GradingDesk')));
  });
  await step('set up a course', async () => {
    await api('course:create', 'Math 101', both); await api('class:create', 'Math 101', 'Period 1'); await api('class:create', 'Math 101', 'Period 2');
    await api('manifest:replace', 'Math 101', 'Period 1', 'student_id,name\r\n001,Ann\r\n002,Bob\r\n'); // Windows line endings
    await api('manifest:replace', 'Math 101', 'Period 2', 'student_id,name\r\n003,Cal\r\n');
    await api('assignment:create', 'Math 101', 'Homework 1', 'Homework'); await api('assignment:link', 'Math 101', 'Homework 1', 'Period 1'); await api('assignment:link', 'Math 101', 'Homework 1', 'Period 2');
    await api('key:upload-pdf', await pdf('key.pdf', 'Key'), 'Math 101', 'Homework 1'); assert.equal(await api('key:save', 'Math 101', 'Homework 1', key), null);
  });
  await step('upload and grade', async () => {
    const plan = await api('submissions:plan', 'Math 101', 'Homework 1', [{ path: await pdf('001.pdf', 'Ann'), name: '001.pdf' }]); assert.equal(plan.matches.length, 1);
    await api('submissions:import', 'Math 101', 'Homework 1', plan.matches); await api('grade:save', 'Math 101', 'Homework 1', 'Period 1', '001', { q1: '4', q2: '3.5' });
    await api('marked:write', 'Math 101', 'Homework 1', 'Period 1', '001'); assert(fs.existsSync(at('assignments', 'Homework 1', 'Period 1', 'marked', '001_marked.pdf')));
    const view = await api('gradebook:read', 'Math 101'); assert.equal(view.students[0].final, 75); assert.equal(view.students[1].scores['Homework 1'].status, 'Missing');
  });
  await step('late is class-scoped and undoable; due dates persist', async () => {
    const bob = async () => (await api('gradebook:read', 'Math 101')).students[1], cells = id => grades().split(/\r?\n/).find(l => l.includes(`"${id}"`)).split(',').slice(-3).join();
    assert.match(grades(), /"q_Homework 1_q1_5pts","q_Homework 1_q2_5pts","Homework 1_total_10pts"/); assert.equal(cells('001'), '"yes","",""');
    await api('due:set', 'Math 101', 'Homework 1', 'Period 1', '2999-01-09'); await api('due:set', 'Math 101', 'Homework 1', 'Period 2', '2000-01-10');
    const linked = await api('assignment:linked', 'Math 101', 'Homework 1'); assert.equal(linked.find(l => l.name === 'Period 1').due, '2999-01-09'); assert.equal(linked.find(l => l.name === 'Period 2').due, '2000-01-10');
    await api('late:mark-missing', 'Math 101', 'Homework 1', 'Period 1'); assert.equal(cells('002'), '"no","yes",""'); assert.equal(cells('001'), '"yes","",""'); assert.equal(cells('003'), '"no","",""');
    await api('late:undo', 'Math 101'); assert.equal(cells('002'), '"no","",""'); await api('late:redo', 'Math 101'); assert.equal(cells('002'), '"no","yes",""');
    await api('late:clear', 'Math 101', 'Homework 1', 'Period 1'); assert.equal(cells('002'), '"no","",""'); assert.equal(cells('003'), '"no","",""');
    await api('late:undo', 'Math 101'); assert.equal(cells('002'), '"no","yes",""'); await api('late:redo', 'Math 101'); assert.equal(cells('002'), '"no","",""');
    await api('score:set', 'Math 101', 'Homework 1', 'Period 1', '002', true, { grade: 60 }); assert.equal((await bob()).final, 60);
    await api('score:set', 'Math 101', 'Homework 1', 'Period 1', '002', false, { dropped: true }); assert.equal((await bob()).final, null); assert.equal(cells('002'), '"no","",""');
    await api('late:undo', 'Math 101'); assert.equal(cells('002'), '"no","yes",""'); assert.equal((await bob()).final, null); // the drop choice isn't undone
    await api('score:set', 'Math 101', 'Homework 1', 'Period 1', '002', false, { dropped: true });
  });
  await step('rename, delete and restore', async () => {
    await api('class:rename', 'Math 101', 'Period 1', 'Block A'); await api('assignment:rename', 'Math 101', 'Homework 1', 'HW 1');
    const renamed = await api('assignment:linked', 'Math 101', 'HW 1'); assert.equal(renamed.find(l => l.name === 'Block A').due, '2999-01-09');
    await api('assignment:delete', 'Math 101', 'HW 1');
    const [entry] = await api('trash:list'); await api('trash:restore', entry); const { students } = await api('gradebook:read', 'Math 101'); assert.equal(students[0].final, 75); assert.equal(students[1].scores['HW 1'].dropped, 'teacher');
    const restored = await api('assignment:linked', 'Math 101', 'HW 1'); assert.equal(restored.find(l => l.name === 'Block A').due, '2999-01-09'); assert.equal(restored.find(l => l.name === 'Period 2').due, '2000-01-10');
    await api('class:delete', 'Math 101', 'Block A'); const [classEntry] = await api('trash:list'); await api('trash:restore', classEntry);
    const roundTrip = await api('assignment:linked', 'Math 101', 'HW 1'); assert.equal(roundTrip.find(l => l.name === 'Block A').due, '2999-01-09');
  });
  await step('a course from an older version says so', async () => {
    const old = path.join(home, 'GradingDesk', 'Old'); fs.mkdirSync(path.join(old, 'assignments'), { recursive: true }); fs.writeFileSync(path.join(old, 'gradebook.csv'), 'class,student_id,name\n');
    for (const channel of ['course:rules', 'gradebook:refresh', 'gradebook:read']) assert.match((await call(channel, 'Old')).error, /from before GradingDesk 0\.3\.0/); await api('course:delete', 'Old');
  });
  await step('a course from a newer version is refused, unchanged', async () => {
    const file = at('gradebook_rules.json'), rules = fs.readFileSync(file, 'utf8'), before = grades(); assert.equal(JSON.parse(rules).version, '0.4.0'); fs.writeFileSync(file, JSON.stringify({ version: '9.0.0', new: 'shape' }));
    for (const call1 of [['course:rules'], ['gradebook:refresh'], ['class:create', 'C'], ['course:set-rules', both], ['grade:save', 'HW 1', 'Block A', '001', { q1: '1' }]]) assert.match((await call(call1[0], 'Math 101', ...call1.slice(1))).error ?? `${call1[0]} worked`, /needs GradingDesk 9\.0\.0 or later/);
    assert.equal(grades(), before); assert(!fs.existsSync(at('manifests', 'C.csv'))); fs.writeFileSync(file, rules);
  });
  if (process.platform === 'win32') await step('gradebook open in Excel: says so, loses nothing, then saves', async () => {
    const before = grades(), release = await hold(at('gradebook.csv')), r = await call('grade:save', 'Math 101', 'HW 1', 'Block A', '001', { q1: '5', q2: '5' });
    assert.match(r.error ?? 'saved anyway', /can't change gradebook\.csv.*Excel/); assert.equal(grades(), before); await release();
    await api('grade:save', 'Math 101', 'HW 1', 'Block A', '001', { q1: '5', q2: '5' }); assert.equal((await api('gradebook:read', 'Math 101')).students[0].final, 100);
    assert.deepEqual(fs.readdirSync(at()).filter(f => f.includes('.tmp')), []);
  });
  await step("folders that aren't courses are left alone, and a lost gradebook isn't replaced", async () => {
    fs.mkdirSync(path.join(home, 'GradingDesk', 'Photos', '2024'), { recursive: true }); assert.deepEqual(await api('course:list'), ['Math 101']);
    fs.renameSync(at('gradebook.csv'), at('away')); assert.deepEqual(await api('course:list'), ['Math 101']); assert.match((await call('gradebook:refresh', 'Math 101')).error ?? 'opened', /gradebook is missing/); assert(!fs.existsSync(at('gradebook.csv'))); fs.renameSync(at('away'), at('gradebook.csv'));
  });
  await step('screens open', async () => {
    w.webContents.reload(); await wait(1500);
    for (const name of ['Math 101', 'Block A', 'HW 1']) { await until(`[...document.querySelectorAll('.row-btn')].some(b => b.textContent === ${JSON.stringify(name)})`, name); await click(name); }
    await until(`/Valid/.test(document.querySelector('.assignment-bar')?.innerText ?? '')`, 'a valid key'); assert.equal(await js(`document.querySelectorAll('.assignment-bar input[type="date"]').length`), 0);
    await until(`document.querySelector('.navigator').innerText.includes('01/09/2999') && document.querySelector('.navigator').innerText.includes('01/10/2000')`, 'due-date badges');
    assert(await js(`(() => { const rows = [...document.querySelectorAll('.col-list')][1].querySelectorAll('li'); return rows[0].querySelector('.badge.done')?.textContent === '01/09/2999' && rows[1].querySelector('.badge.warn')?.textContent === '01/10/2000'; })()`), 'future due dates are green and past ones orange');
    await click('Edit due date'); await until(`document.querySelector('dialog[open] input[type="date"]')?.value === '2999-01-09'`, 'the due-date dialog'); await click('Save'); await until(`!document.querySelector('dialog[open]')`, 'the due-date dialog closing');
    await until(`[...document.querySelectorAll('.navigator button')].some(b => b.textContent.startsWith('Mark missing as late'))`, 'the class late button');
    await until(`[...document.querySelectorAll('.row-btn')].some(b => b.textContent.startsWith('001'))`, 'the student'); await click('001');
    await until(`document.querySelectorAll('.viewer canvas').length >= 2`, 'the student and key pages'); await wait(500);
    const shot = process.env.SMOKE_SHOT || path.join(os.tmpdir(), 'smoke.png'); fs.writeFileSync(shot, (await w.webContents.capturePage()).toPNG()); console.log('screenshot', shot);
  });
  // Quit for real: an app that lingers without a window would block the next launch.
  setTimeout(() => fail('still running 10 seconds after quitting'), 10000); process.on('exit', code => { if (!code) console.log('ok quits\nSMOKE PASSED'); }); app.quit();
}
require('../dist-electron/src/main/main.js');
