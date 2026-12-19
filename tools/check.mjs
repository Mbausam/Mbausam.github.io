// check.mjs: the checks from CLAUDE.md that a machine can do, so nobody has to do them by eye.
//
//   node tools/check.mjs
//
// It reads the files as they are on disk and needs nothing installed (Node 20 or newer).
// It does not look at the page in a browser: do that as well before a push.
//
//   1. footnotes: every reference has a note and every note a reference, the numbers run in order of
//      first appearance, and each note links back to the first place it is used
//   2. links and pictures that point into this repository exist, with the same capitals, and every
//      #anchor on the front page lands on something
//   3. file names: small letters, digits, dashes and dots only
//   4. pictures on the front page carry width, height and a description
//   5. the text of the front page has no em dashes or middle dots (the house style leaves them out)

import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, dirname, resolve, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const problems = [];
const say = (where, what) => problems.push(`${where}: ${what}`);

/* every file in the repository, as paths with forward slashes */
function walk(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === '.git' || entry.name === 'node_modules') continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else out.push(relative(root, full).split(sep).join('/'));
  }
  return out;
}
const files = walk(root);
const fileSet = new Set(files);

/* ---------- 1. footnotes ---------- */
const page = readFileSync(join(root, 'index.html'), 'utf8');
const refs = [...page.matchAll(/<sup class="fn"><a href="#fn(\d+)"( id="r(\d+)")?/g)]
  .map((m) => ({ n: +m[1], id: m[3] ? +m[3] : null }));
const notes = [...page.matchAll(/<li id="fn(\d+)">[\s\S]*?<a href="#r(\d+)"/g)].map((m) => ({ n: +m[1], back: +m[2] }));

let highest = 0;
const seen = new Set();
for (const r of refs) {
  if (!seen.has(r.n)) {
    if (r.n !== highest + 1) say('footnotes', `reference ${r.n} appears before ${highest + 1} has been used`);
    if (r.id !== r.n) say('footnotes', `the first reference to note ${r.n} should carry id="r${r.n}"`);
    seen.add(r.n);
    highest = Math.max(highest, r.n);
  } else if (r.id !== null) {
    say('footnotes', `a later reference to note ${r.n} carries an id; only the first may`);
  }
}
notes.forEach((note, i) => {
  if (note.n !== i + 1) say('footnotes', `note ${note.n} is in position ${i + 1} of the list`);
  if (note.back !== note.n) say('footnotes', `note ${note.n} links back to #r${note.back}`);
  if (!seen.has(note.n)) say('footnotes', `note ${note.n} is never referenced`);
});
for (const n of seen) if (!notes.some((note) => note.n === n)) say('footnotes', `reference ${n} has no note`);

/* ---------- 2. links and pictures ---------- */
const pages = files.filter((f) => f.endsWith('.html'));
const idsOf = (html) => new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]));
const pageIds = idsOf(page);

for (const file of pages) {
  const html = file === 'index.html' ? page : readFileSync(join(root, file), 'utf8');
  const here = dirname(file) === '.' ? '' : dirname(file) + '/';
  const targets = [
    ...[...html.matchAll(/\s(?:href|src|poster)="([^"]+)"/g)].map((m) => m[1]),
    ...[...html.matchAll(/\ssrcset="([^"]+)"/g)].flatMap((m) => m[1].split(',').map((s) => s.trim().split(/\s+/)[0])),
    ...[...html.matchAll(/\sdata-piece="([^"]+)"/g)].map((m) => m[1].replace(/&amp;/g, '&')),
  ];
  for (const raw of targets) {
    if (/^(https?:|mailto:|tel:|data:|javascript:)/.test(raw) || raw.includes('${')) continue;
    const [pathPart, hash] = raw.split('#');
    const path = pathPart.split('?')[0];
    if (path === '') {                                   // an anchor on the same page
      if (file === 'index.html' && hash && !pageIds.has(hash)) say(file, `#${hash} lands on nothing`);
      continue;
    }
    let target = path.startsWith('/') ? path.slice(1) : join(here, path).split(sep).join('/');
    target = target.replace(/^\.\//, '');
    if (target === '' || target.endsWith('/')) target += 'index.html';
    if (target.startsWith('..')) { say(file, `${raw} points outside the site`); continue; }
    if (!fileSet.has(target)) {
      const twin = files.find((f) => f.toLowerCase() === target.toLowerCase());
      say(file, twin ? `${raw} differs from the file ${twin} in its capitals` : `${raw} points at a file that is not here`);
    } else if (hash && target === 'index.html' && !pageIds.has(hash)) {
      say(file, `${raw} lands on nothing on the front page`);
    }
  }
}

/* ---------- 3. file names ---------- */
const exempt = new Set(['README.md', 'CLAUDE.md']);
for (const f of files) {
  const name = f.split('/').pop();
  if (exempt.has(f) || name.startsWith('.')) continue;
  if (!/^[a-z0-9.-]+$/.test(name) && !/^OFL-/.test(name)) say(f, 'file name has something other than small letters, digits, dashes and dots');
}

/* ---------- 4. pictures on the front page ---------- */
for (const m of page.matchAll(/<img\b[^>]*>/g)) {
  const tag = m[0];
  const src = (tag.match(/\ssrc="([^"]+)"/) || [])[1] || '(no src)';
  for (const need of ['width', 'height', 'alt']) {
    if (!new RegExp(`\\s${need}="[^"]+"`).test(tag)) say('index.html', `the picture ${src} has no ${need}`);
  }
}

/* ---------- 5. house style in the words ---------- */
const words = page.replace(/<script[\s\S]*?<\/script>/g, '').replace(/<!--[\s\S]*?-->/g, '').replace(/<[^>]+>/g, ' ');
for (const [mark, name] of [['\u2014', 'an em dash'], ['\u00b7', 'a middle dot'], ['&mdash;', 'an em dash'], ['&middot;', 'a middle dot']]) {
  const at = words.indexOf(mark);
  if (at !== -1) say('index.html', `the text has ${name} near "${words.slice(Math.max(0, at - 40), at + 20).replace(/\s+/g, ' ').trim()}"`);
}

/* ---------- the verdict ---------- */
console.log(`${files.length} files, ${pages.length} pages, ${seen.size} footnotes, ${refs.length} references to them`);
if (problems.length) {
  console.log(`\n${problems.length} problem${problems.length === 1 ? '' : 's'}:`);
  for (const p of problems) console.log('  ' + p);
  process.exit(1);
}
console.log('Nothing wrong that a machine can see.');
