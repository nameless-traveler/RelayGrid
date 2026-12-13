// Helpers for driving the running app in Chromium. Playwright is not a repo
// dependency; load it from the global install: NODE_PATH=$(npm root -g) node <script>
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';

export const { chromium } = createRequire(import.meta.url)('playwright');
export const BASE = 'http://localhost:3000';
export const MAIL_FILE = '/var/tmp/rg-run/mail.jsonl';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const mails = () =>
  readFileSync(MAIL_FILE, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line));

/** The magic link in the newest mail sent at or after `since` (a Date.now() value). */
export async function linkAfter(since) {
  for (let i = 0; i < 40; i++) {
    const mail = mails()
      .filter((m) => m.at >= since)
      .pop();
    const hit = mail?.body.match(
      /https?:\/\/localhost:3000\/api\/auth\/magic-link\/verify\?[^\s"<>]+/,
    );
    if (hit) return hit[0].replace(/&amp;/g, '&');
    await sleep(250);
  }
  throw new Error('no sign-in mail arrived');
}

/** Sign in through the real form and the emailed link; ends on the page the link opens (a failed link goes back to /sign-in, so this times out). */
export async function signIn(page, email) {
  const since = Date.now();
  await page.goto(`${BASE}/sign-in`);
  await page.keyboard.press('Tab');
  await page.keyboard.type(email);
  await page.keyboard.press('Enter');
  await page.getByRole('status').waitFor();
  await page.goto(await linkAfter(since));
  await page.waitForURL(
    (url) =>
      url.origin === BASE &&
      url.pathname !== '/sign-in' &&
      !url.pathname.startsWith('/api/'),
  );
}

/** Collect Content-Security-Policy refusals and uncaught page errors on `page`. */
export function trackViolations(page) {
  const problems = [];
  page.on('console', (m) => {
    if (/Content Security Policy|Refused to/i.test(m.text()))
      problems.push(`${page.url()} :: ${m.text().slice(0, 200)}`);
  });
  page.on('pageerror', (e) =>
    problems.push(`pageerror ${e.message.slice(0, 200)}`),
  );
  return problems;
}

/** Print PASS or FAIL for one check and count failures in `ok.failed`. */
export function ok(name, condition, detail = '') {
  if (!condition) ok.failed++;
  console.log(
    `${condition ? 'PASS' : 'FAIL'} ${name}${detail ? ` | ${detail}` : ''}`,
  );
}
ok.failed = 0;
