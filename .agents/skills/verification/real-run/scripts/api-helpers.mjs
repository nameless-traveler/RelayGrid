// Helpers for checking the running API with plain HTTP (no browser), through the
// web origin like a real client. `node api-helpers.mjs` is a self-test: run it
// against the current build first, so a broken helper shows up before your checks.
//   import { signInApi, call, check, psql, finish } from '<this folder>/api-helpers.mjs';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const BASE = 'http://localhost:3000';
export const MAIL_FILE = '/var/tmp/rg-run/mail.jsonl';
// The owner role that services.sh creates; it bypasses row-level security, so use it to read what was stored.
const OWNER_URL =
  process.env.DATABASE_URL ??
  'postgresql://relaygrid:relaygrid@127.0.0.1:5432/relaygrid';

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

/** A name that is new on every run: slugs and emails persist in the database between runs. */
export const unique = (prefix) => `${prefix}-${Date.now().toString(36)}`;

/** Sign in through the real magic-link flow and return the session cookie for `call`. */
export async function signInApi(email) {
  const since = Date.now();
  const res = await fetch(`${BASE}/api/auth/sign-in/magic-link`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: BASE },
    body: JSON.stringify({ email, callbackURL: '/orgs' }),
  });
  if (!res.ok) throw new Error(`the magic-link request answered ${res.status}`);
  const verified = await fetch(await linkAfter(since), { redirect: 'manual' });
  const cookie = verified.headers
    .getSetCookie()
    .map((c) => c.split(';')[0])
    .join('; ');
  if (!cookie) throw new Error('the sign-in link set no session cookie');
  return cookie;
}

/** One request as `cookie` (null for none); a body is sent as JSON. Returns { status, json, text }. */
export async function call(cookie, method, path, body) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      ...(cookie ? { cookie } : {}),
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    json = undefined;
  }
  return { status: res.status, json, text };
}

/** The error body without its per-request correlation id, to compare two answers. */
export const strip = (res) =>
  JSON.stringify({
    ...res.json,
    error: { ...res.json?.error, correlationId: undefined },
  });

/** Run SQL as the owner role and return the trimmed text, rows by line, columns joined with "|". */
export function psql(sql) {
  return execFileSync('psql', [OWNER_URL, '-At', '-F', '|', '-c', sql], {
    encoding: 'utf8',
    env: { ...process.env, PGPASSWORD: process.env.PGPASSWORD ?? 'relaygrid' },
  }).trim();
}

let failures = 0;
/** Print PASS or FAIL for one check; `detail` shows on both, so a failure explains itself. */
export function check(label, ok, detail = '') {
  console.log(
    `${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? '  ' + String(detail).slice(0, 160) : ''}`,
  );
  if (!ok) failures += 1;
}

/** Print the total and exit 1 if any check failed. Call it last. */
export function finish() {
  console.log(
    failures === 0 ? '\nALL CHECKS PASSED' : `\n${failures} CHECK(S) FAILED`,
  );
  process.exit(failures === 0 ? 0 : 1);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const cookie = await signInApi(`${unique('selftest')}@example.com`);
  const me = await call(cookie, 'GET', '/v1/me');
  check(
    'sign-in gives a session that /v1/me accepts',
    me.status === 200 && Boolean(me.json?.user?.id),
    me.text,
  );
  const anonymous = await call(null, 'GET', '/v1/me');
  check(
    'no cookie is 401 with the error body',
    anonymous.status === 401 &&
      anonymous.json?.error?.code === 'unauthenticated',
    anonymous.text,
  );
  check('psql reads the database as the owner', psql('select 1') === '1');
  finish();
}
