// Checks what the handoff pages name against the repository, and measures them.
//   node .agents/skills/delivery/handoff/scripts/check.mjs [base]
// `base` is what sizes are compared with (default origin/main).
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';

const git = (...args) =>
  execFileSync('git', args, {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  });
const lines = (text) => text.split('\n').filter(Boolean);
process.chdir(git('rev-parse', '--show-toplevel').trim());

const base = process.argv[2] ?? 'origin/main';
const files = lines(
  git('ls-files', '--cached', '--others', '--exclude-standard'),
).filter((file) => existsSync(file));
const changed = lines(git('diff', '--name-only', base)).concat(
  lines(git('ls-files', '--others', '--exclude-standard')),
);
// What every new session reads, and any page this handoff touched.
const pages = [
  ...new Set([
    'AGENTS.md',
    'docs/agent-context/NEXT_TASK.md',
    'docs/agent-context/README.md',
    'docs/agent-context/WORKFLOW.md',
    ...changed.filter((file) => file.endsWith('.md') && existsSync(file)),
  ]),
];

// Written by `next dev`; a page names it to say "delete it".
const expectedAbsent = ['apps/web/AGENTS.md'];
const rootScripts = Object.keys(
  JSON.parse(readFileSync('package.json', 'utf8')).scripts,
);
const pnpmOwn = ['add', 'audit', 'dlx', 'exec', 'install'];
const fileNames = new Set(files.map((file) => basename(file)));

const slug = (heading) =>
  heading
    .trim()
    .toLowerCase()
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[^\p{L}\p{N}_\- ]/gu, '')
    .replaceAll(' ', '-');
const anchorsOf = (file) =>
  [...readFileSync(file, 'utf8').matchAll(/^#{1,6} (.+)$/gm)].map((found) =>
    slug(found[1]),
  );

const missing = [];
let checked = 0;
function check(page, what, ok) {
  checked += 1;
  if (!ok) missing.push(`${page}: ${what}`);
}

for (const page of pages) {
  const text = readFileSync(page, 'utf8');
  const prose = text.replace(/^\s*```[\s\S]*?^\s*```/gm, '');
  const fenced = [...text.matchAll(/```bash\n([\s\S]*?)```/g)].map((m) => m[1]);
  const quoted = [...prose.matchAll(/`([^`\n]+)`/g)].map((m) => m[1]);

  for (const [, target] of prose.matchAll(/\]\(([^)\s]+)\)/g)) {
    if (/^(https?|mailto):/.test(target)) continue;
    const [path, anchor] = target.split('#');
    const file = path ? join(dirname(page), path) : page;
    check(page, `link ${target}`, existsSync(file));
    if (anchor && existsSync(file) && file.endsWith('.md')) {
      check(page, `anchor ${target}`, anchorsOf(file).includes(anchor));
    }
  }

  for (const token of quoted) {
    const word = token.split(' ')[0].replace(/[.,;:]+$/, '');
    if (/[<>*{}$~…]/.test(word) || expectedAbsent.includes(word)) continue;

    if (/^(apps|packages|docs|infra|\.agents|\.github)\//.test(word)) {
      check(page, `path ${word}`, existsSync(word));
    } else if (/^[\w.-]+\.(ts|tsx|mjs|js|sh|md|yml|yaml|json)$/.test(word)) {
      check(page, `file ${word}`, fileNames.has(word));
    } else if (/^(?=.*\d)[0-9a-f]{7,40}$/.test(word)) {
      let known = true;
      try {
        git('cat-file', '-e', `${word}^{commit}`);
      } catch {
        known = false;
      }
      check(page, `commit ${word}`, known);
    }
  }

  // A skill page names its scripts through `S=<folder>`.
  const folder = /`S=([^`]+)`/.exec(prose)?.[1];
  for (const command of [...quoted, ...fenced.flatMap(lines)]) {
    for (const [, name] of command.matchAll(/\bpnpm ([a-z][\w:-]*)/g)) {
      if (pnpmOwn.includes(name)) continue;
      check(page, `pnpm ${name}`, rootScripts.includes(name));
    }
    for (const [, file] of command.matchAll(/\$S\/([\w.-]+\.\w+)/g)) {
      check(page, `$S/${file}`, !!folder && existsSync(join(folder, file)));
    }
    for (const [, file] of command.matchAll(/\bnode (\.?[\w./-]+\.mjs)/g)) {
      check(page, `node ${file}`, existsSync(file));
    }
  }
}

// A decision nobody has ticked has an empty last cell.
const unticked = lines(readFileSync('docs/DECISIONS.md', 'utf8'))
  .map((line) => line.split('|').map((cell) => cell.trim()))
  .filter((cells) => cells.length > 3 && cells.at(-2) === '')
  .map((cells) => `  ${cells[1]}  ${cells[2].slice(0, 90)}`);
console.log(`Unticked decisions: ${unticked.length}`);
console.log(unticked.join('\n'));

// Characters, before (at `base`) and now.
const before = (file) => {
  try {
    return git('show', `${base}:${file}`);
  } catch {
    return '';
  }
};
const length = (text) => [...text].length;
const section = (text, heading) =>
  new RegExp(
    `^### ${heading}\\n[\\s\\S]*?(?=^## |^### |$(?![\\s\\S]))`,
    'm',
  ).exec(text)?.[0] ?? '';
const row = (name, was, now) => console.log(`  ${name}: ${was} -> ${now}`);

console.log('Characters:');
let was = 0;
let now = 0;
const skills = changed.filter(
  (file) => file.startsWith('.agents/') && !pages.includes(file),
);
for (const [kind, list] of [
  ['pages', pages],
  ['skill scripts', skills],
]) {
  let [a, b] = [0, 0];
  for (const file of list) {
    const old = length(before(file));
    const current = existsSync(file) ? length(readFileSync(file, 'utf8')) : 0;
    if (old === current) continue;
    row(file, old, current);
    [a, b] = [a + old, b + current];
  }
  row(`all ${kind}`, a, b);
  [was, now] = [was + a, now + b];
}
row('everything above', was, now);
const readme = 'docs/agent-context/README.md';
for (const heading of ['Conventions the code relies on', 'Open follow-ups']) {
  row(
    `"${heading}"`,
    length(section(before(readme), heading)),
    length(section(readFileSync(readme, 'utf8'), heading)),
  );
}

console.log(`Checked ${checked} references in ${pages.length} pages.`);
if (missing.length > 0) {
  console.log(`Missing:\n  ${missing.join('\n  ')}`);
  process.exit(1);
}
console.log('All exist.');
