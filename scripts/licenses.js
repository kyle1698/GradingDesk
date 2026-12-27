// Writes dist-electron/THIRD-PARTY-LICENSES.txt: the license of every package that ends up in the app.
// Starts from the packages src/ imports and follows their dependencies. Stops the build if one has no license text.
// Electron's and Chromium's own notices are added to the installers by electron-builder.
const fs = require('fs'), path = require('path'), { isBuiltin } = require('module'), ts = require('typescript');
const root = path.join(__dirname, '..'), lock = require('../package-lock.json').packages;

const sources = fs.readdirSync(path.join(root, 'src'), { recursive: true }).filter(f => /\.tsx?$/.test(f));
const imported = sources.flatMap(f => ts.preProcessFile(fs.readFileSync(path.join(root, 'src', f), 'utf8'), true, true).importedFiles.map(i => i.fileName)).filter(id => !id.startsWith('.'));
const nameOf = id => id.split('/').slice(0, id.startsWith('@') ? 2 : 1).join('/');
const queue = [...new Set(imported.filter(id => !isBuiltin(id)).map(nameOf))].filter(n => n !== 'electron').map(n => `node_modules/${n}`);
if (!queue.length) throw new Error('Found no imported packages in src/, which must be wrong.');

// Where npm put `name` for the package at `from`: its own node_modules first, then further up.
function find(name, from) {
  for (let dir = from; ; dir = dir.slice(0, Math.max(0, dir.lastIndexOf('node_modules/') - 1))) {
    const at = `${dir && `${dir}/`}node_modules/${name}`; if (lock[at]) return at;
    if (!dir) throw new Error(`${name}, needed by ${from}, isn't in package-lock.json.`);
  }
}
const found = new Set();
for (let at; (at = queue.pop());) {
  if (found.has(at)) continue; if (!lock[at]) throw new Error(`${at} is imported in src/ but isn't in package-lock.json.`);
  found.add(at); for (const d of Object.keys(lock[at].dependencies ?? {})) queue.push(find(d, at));
}
const line = '='.repeat(80);
const parts = [...found].sort().map(at => {
  const dir = path.join(root, at), files = fs.readdirSync(dir).filter(f => /^(licen[cs]e|copying|notice)/i.test(f));
  if (!files.length) throw new Error(`${at} has no license file. Find its license text before shipping it.`);
  const { name, version, license } = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
  return `${line}\n${name} ${version} (${license})\n${line}\n\n${files.map(f => fs.readFileSync(path.join(dir, f), 'utf8').trim()).join('\n\n')}\n`;
});
const intro = `GradingDesk includes the open source packages below. It also includes Electron and Chromium,
whose notices are in LICENSE.electron.txt and LICENSES.chromium.html, installed with the app.

${line}\nGradingDesk\n${line}\n\n${fs.readFileSync(path.join(root, 'LICENSE'), 'utf8').trim()}\n`;
fs.writeFileSync(path.join(root, 'dist-electron', 'THIRD-PARTY-LICENSES.txt'), [intro, ...parts].join('\n').replace(/\r\n/g, '\n'));
console.log(`Licenses of ${found.size} packages: ${[...found].map(f => f.replace('node_modules/', '')).sort().join(', ')}`);
