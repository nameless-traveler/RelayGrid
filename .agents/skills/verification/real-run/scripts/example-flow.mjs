// A starting point. Run it in place while `services.sh start-app` is running:
//   NODE_PATH=$(npm root -g) node .agents/skills/verification/real-run/scripts/example-flow.mjs
// It signs in and checks the landing page. For your own checks, copy it to your scratch
// folder and change the import below to the absolute path of browser-helpers.mjs.
import {
  BASE,
  chromium,
  ok,
  signIn,
  trackViolations,
} from './browser-helpers.mjs';

const browser = await chromium.launch();
try {
  const page = await (await browser.newContext()).newPage();
  const problems = trackViolations(page);

  await signIn(page, 'ada@example.com');
  const me = await page.evaluate(() => fetch('/v1/me').then((r) => r.status));
  ok('signed in: GET /v1/me answers 200', me === 200, String(me));

  await page.goto(`${BASE}/orgs`);
  ok(
    'a visitor with no organization sees the empty state',
    await page.getByText('You are not in an organization yet.').isVisible(),
  );
  ok(
    'no CSP violations or page errors',
    problems.length === 0,
    problems.join(' || '),
  );
} finally {
  await browser.close();
}
console.log(ok.failed ? `${ok.failed} FAILED` : 'ALL PASSED');
process.exit(ok.failed ? 1 : 0);
