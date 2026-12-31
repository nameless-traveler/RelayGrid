// Helpers for checking the running API with plain HTTP (no browser), through the
// web origin like a real client. `node api-helpers.mjs` is a self-test: run it
// against the current build first, so a broken helper shows up before your checks.
//   import { signInApi, call, check, psql, finish } from '<this folder>/api-helpers.mjs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const BASE = 'http://localhost:3000';
// Mailpit, or the sink that services.sh starts in its place.
const MAILPIT = process.env.MAILPIT_URL ?? 'http://127.0.0.1:8025';
const COMPOSE_FILE = fileURLToPath(
  new URL('../../../../../infra/docker-compose.yml', import.meta.url),
);
// The local owner role; it bypasses row-level security, so use it to read what was stored.
const OWNER_URL =
  process.env.DATABASE_URL ??
  'postgresql://relaygrid:relaygrid@127.0.0.1:5432/relaygrid';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const mailpit = async (path) => {
  const res = await fetch(`${MAILPIT}/api/v1/${path}`);
  if (!res.ok) throw new Error(`Mailpit answered ${res.status} for ${path}`);
  return res.json();
};

/** The magic link in the newest mail to `email` that arrived at or after `since` (a Date.now() value). */
export async function linkAfter(email, since) {
  // Better Auth stores and mails the address in lower case.
  const address = email.toLowerCase();
  for (let i = 0; i < 40; i++) {
    // Newest first. The mailbox is shared and never cleared, so match both.
    const { messages } = await mailpit('messages');
    const mail = messages.find(
      (m) =>
        Date.parse(m.Created) >= since &&
        m.To.some((to) => to.Address.toLowerCase() === address),
    );
    if (mail) {
      const { Text } = await mailpit(`message/${mail.ID}`);
      const hit = Text.match(
        /https?:\/\/localhost:3000\/api\/auth\/magic-link\/verify\?[^\s"<>]+/,
      );
      if (hit) return hit[0].replace(/&amp;/g, '&');
    }
    await sleep(250);
  }
  throw new Error(`no sign-in mail for ${email} arrived at ${MAILPIT}`);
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
  const verified = await fetch(await linkAfter(email, since), {
    redirect: 'manual',
  });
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

/**
 * Run SQL as the owner role and return the trimmed text, rows by line, columns joined with "|".
 * Without an installed psql, it runs the one in the Compose PostgreSQL container.
 */
export function psql(sql) {
  const query = ['-At', '-F', '|', '-c', sql];
  const run = (command, args) =>
    execFileSync(command, args, {
      encoding: 'utf8',
      env: {
        ...process.env,
        PGPASSWORD: process.env.PGPASSWORD ?? 'relaygrid',
      },
    }).trim();
  try {
    return run('psql', [OWNER_URL, ...query]);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    const { username, pathname } = new URL(OWNER_URL);
    // `apps.sh start --own` names its container; else the Compose one.
    const own = process.env.RG_PG_CONTAINER;
    return run('docker', [
      ...(own
        ? ['exec', own]
        : ['compose', '--file', COMPOSE_FILE, 'exec', '-T', 'postgres']),
      ...['psql', '-U', username, '-d', pathname.slice(1), ...query],
    ]);
  }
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
