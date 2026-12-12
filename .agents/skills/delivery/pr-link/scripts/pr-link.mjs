#!/usr/bin/env node
// Prints the one-line markdown link that opens a prefilled pull request. See
// ../SKILL.md.
//
//   node pr-link.mjs --branch rg-003/x --title "feat(web): ..." --body-file body.md
//   [--base main] [--repo owner/name]
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const args = process.argv.slice(2);
const option = (name) =>
  args.includes(name) ? args[args.indexOf(name) + 1] : undefined;
const branch = option('--branch');
const title = option('--title');
const bodyFile = option('--body-file');
const base = option('--base') ?? 'main';

if (!branch || !title || !bodyFile) {
  console.error(
    'Usage: pr-link.mjs --branch <branch> --title <title> --body-file <file> [--base main] [--repo owner/name]',
  );
  process.exit(2);
}

const repo =
  option('--repo') ??
  /([^/:]+\/[^/]+?)(?:\.git)?$/.exec(
    execFileSync('git', ['remote', 'get-url', 'origin'], {
      encoding: 'utf8',
    }).trim(),
  )?.[1];
const body = readFileSync(bodyFile, 'utf8').trim();
const problems = [];

// The sections of the template (without its Checklist, which is for the owner).
const template = readFileSync('.github/pull_request_template.md', 'utf8');
const headings = [...template.matchAll(/^## (.+)$/gm)]
  .map((m) => m[1])
  .filter((h) => h !== 'Checklist');
let from = 0;
for (const heading of headings) {
  const at = body.indexOf(`## ${heading}`, from);
  if (at === -1) {
    problems.push(`missing or out of order: "## ${heading}"`);
  } else {
    from = at;
  }
}

// AGENTS.md rule 5: no model name and no session link in a PR description.
const banned = [
  /claude\.ai\/code\/session/i,
  /Generated with \[?Claude Code/i,
  /Claude (Sonnet|Opus|Haiku|Fable|Mythos)/i,
];
for (const pattern of banned) {
  if (pattern.test(body) || pattern.test(title)) {
    problems.push(
      `not allowed in a PR description (AGENTS.md rule 5): ${pattern}`,
    );
  }
}

if (!repo) {
  problems.push(
    'could not tell the repository from "git remote get-url origin"; pass --repo owner/name',
  );
}

// encodeURIComponent leaves ( ) ! ' * alone, and a ")" would end the markdown link.
const encode = (text) =>
  encodeURIComponent(text).replace(
    /[()!'*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
const url = `https://github.com/${repo}/compare/${base}...${branch}?expand=1&title=${encode(title)}&body=${encode(body)}`;

if (url.length > 8000) {
  problems.push(
    `the link is ${url.length} characters; GitHub refuses about 8000. Shorten the description.`,
  );
}

if (problems.length > 0) {
  console.error(problems.join('\n'));
  process.exit(1);
}

console.log(
  `[Open the pull request: ${title.replace(/[[\]]/g, '\\$&')}](${url})`,
);
