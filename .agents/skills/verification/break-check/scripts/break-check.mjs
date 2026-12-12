#!/usr/bin/env node
// Breaks the code on purpose, one change at a time, and checks that the tests
// fail for each. See ../SKILL.md.
//
//   node break-check.mjs breaks.json --command "pnpm vitest run apps/web"
//
// breaks.json: [{ "name": "...", "file": "path/from/repo/root", "old": "text that
// occurs exactly once", "new": "its broken replacement" }]
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';

const args = process.argv.slice(2);
const casesFile = args[0];
const command = args[args.indexOf('--command') + 1];
const baseline = !args.includes('--no-baseline');

if (!casesFile || !args.includes('--command') || !command) {
  console.error(
    'Usage: break-check.mjs breaks.json --command "<test command>" [--no-baseline]',
  );
  process.exit(2);
}

const cases = JSON.parse(readFileSync(casesFile, 'utf8'));

// Check every break before running anything, so a typo does not waste a run.
for (const [index, c] of cases.entries()) {
  const label = `break ${index + 1} (${c.name ?? 'unnamed'})`;
  for (const key of ['name', 'file', 'old', 'new']) {
    if (typeof c[key] !== 'string') {
      console.error(`${label}: "${key}" must be a string`);
      process.exit(2);
    }
  }
  const found = readFileSync(c.file, 'utf8').split(c.old).length - 1;
  if (found !== 1 || c.old === c.new) {
    console.error(
      `${label}: "old" must occur exactly once in ${c.file} and differ from "new" (found ${found})`,
    );
    process.exit(2);
  }
}

function runTests() {
  return new Promise((resolve) => {
    spawn(command, { shell: true, stdio: 'ignore' }).on('exit', (code) =>
      resolve(code ?? 1),
    );
  });
}

// Whatever happens, the file goes back as it was.
let restore = null;
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    restore?.();
    process.exit(130);
  });
}

if (baseline && (await runTests()) !== 0) {
  console.error(
    'The tests already fail without a break, so a failure would prove nothing. Fix that first.',
  );
  process.exit(2);
}

let missed = 0;
for (const c of cases) {
  const original = readFileSync(c.file, 'utf8');
  restore = () => writeFileSync(c.file, original);
  try {
    writeFileSync(
      c.file,
      original.replace(c.old, () => c.new),
    );
    const code = await runTests();
    console.log(`${code === 0 ? 'MISSED' : 'CAUGHT'} ${c.name}`);
    missed += code === 0 ? 1 : 0;
  } finally {
    restore();
    restore = null;
  }
}

console.log(`${cases.length - missed} of ${cases.length} breaks caught`);
process.exit(missed === 0 ? 0 : 1);
