# Next task: the organization list (RG-011), then the release review (RG-010)

Keep the web app free of business logic: pages call the API and render what it returns. Tenant isolation is enforced by the API and the database, never by the browser. Every chosen rule is in [`DECISIONS.md`](../DECISIONS.md); read "Across the product" and "RG-011" there before adding a route or a screen.

## First: start the review that did not finish

Asked by the owner on 2026-12-30: the review of #111 (commit `d4fb725`, former members' names) was aborted and reported nothing. **Before your own work, start one for it in the background, and do step 1 while it runs.** It is extra: step 1 still gets its own review if it is risky.

1. Follow the [`independent-review`](../../.agents/skills/verification/independent-review/SKILL.md) skill, with base `41591ba` and commit `d4fb725`. In its prompt, say that ports 3000, 3310, 4000, and 4001 are yours. Give it these rules:
   - Owners and operators see a former member's name, marked "(former member)", wherever a record still names them. Contributors and viewers see no other member's name, email, or id anywhere.
   - `GET /v1/orgs/{orgSlug}/former-members` names only those whom a record of that organization still names, and nobody who is a member.
   - Nothing about one organization, its former members included, can be read from another.
   - A form never offers a former member as a new owner or assignee, and saving a record without touching its owner or assignees changes neither.
2. When it reports, save the report to `~/relaygrid-review-111.md` (outside the repository; `/tmp` does not last), and say what it found when you report step 1. Keep its fixes out of step 1's pull request.
3. After the owner merges step 1, open the follow-up, `rg-011/former-names-review-fixes`: reproduce each finding, fix it with a test that fails without the fix, and say what you did not fix and why. If it found nothing, say so and open nothing.
4. If it is aborted again, tell the owner and ask before trying once more.

## Steps

One branch and one pull request each, in this order, each ending with the full gate from [`WORKFLOW.md`](WORKFLOW.md).

1. `rg-011/organization-list` (**next**, in review once its pull request is open): the web app lists a person's organizations. It opened only the first one (`landingPath` in `apps/web/src/organizations.ts`); now one organization opens at once, several are listed on `/orgs`. Acceptance: [RG-011](../IMPLEMENTATION_BACKLOG.md#rg-011-invite-and-manage-members).
2. `rg-011/former-names-review-fixes`: the fixes from the review above.
3. `rg-010/release-review-security`: a security review, invitations and members included. Start from [`README.md`](README.md) ("Open follow-ups" and "Never verified") and [`OPERATIONS.md`](../OPERATIONS.md) ("Before the first deployment").
4. `rg-010/release-review-accessibility`: an accessibility pass, with the keyboard, a screen reader, and 200% zoom.

## Waiting for the owner

1. **Hosting, SMTP provider, and brand identity:** ask once when a deployment or a brand is planned. Keep Mailpit and the neutral tokens until then. For hosting, Fly.io or Railway with Neon for PostgreSQL was suggested; neither the price nor the rights of Neon's owner role ([`OPERATIONS.md`](../OPERATIONS.md), "Database owner") has been checked.
2. **Losing work:** someone taken off a checkpoint, or whose check or decision is handed to another member, is not told, and neither is anyone when a blocker is cancelled rather than finished. Asked twice, not answered; ask before changing it.
3. **A record of emails that could not be sent:** after a day of failures an email is dropped, and only the worker's log says so. The owner wants to decide later whether to keep a record in the database; a permanent one seemed too harsh.

## Asked for later

Not part of a step; build each when the owner asks.

- **A how-it-works diagram** (2026-12-27): an interactive picture, SVG or similar, showing what happens when someone clicks, which parts handle it, and the tech stack at a high level, for someone new to Relaygrid.
- **A warning when someone else changed the record** since it was opened (agreed 2026-12-27). Today the last save wins, the whole assignee list included once it has been touched.
- **Another look at hard delete** (the unticked [ADR 0006](../adr/0006-hard-delete-delivery-records.md) row in `DECISIONS.md`).
- **A `waived` check outcome,** only if it proves important.
