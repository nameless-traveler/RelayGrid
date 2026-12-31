# Next task: review #119 if it needs it, then ask the owner

Keep the web app free of business logic: pages call the API and render what it returns. Tenant isolation is enforced by the API and the database, never by the browser. Every chosen rule is in [`DECISIONS.md`](../DECISIONS.md); read "Across the product" and the headings for the records you change before adding a route or a screen.

## First: the review #119 did not get

#119 was merged without the outside review, because the owner could not reach the reviewer. They asked for an independent review if it is necessary: decide, and tell them. Its author's view is to run one: it changes what a save and a delete do, deletes cannot be undone, and nobody else has read it.

Follow the [`independent-review`](../../.agents/skills/verification/independent-review/SKILL.md) skill with base `7115bc6` and commit `d1bc2f9`. As its rules, give it the rows of `DECISIONS.md`, "Two people editing the same record", the tenant-safety, member-privacy, and organization-route invariants in [`AGENTS.md`](../../AGENTS.md), and these:

- A refused save or delete writes nothing.
- Of two saves made at once from the same value, at most one is written.

Save the report to `~/relaygrid-review-119.md` and reproduce each finding before believing it. Fix what is real in its own pull request, `rg-010/change-warning-review-fixes`. If there is nothing, say so and open nothing.

## Then

Ask the owner what is next: no further step is planned. RG-010 is done once the owner has run the screen-reader check (the steps are in #117, with an optional one in #119; start them from `main`) and what it finds is fixed. Do not record it as done until they say they ran it.

## Waiting for the owner

1. **The screen-reader check** above.
2. **Hosting, SMTP provider, and brand identity:** ask once when a deployment or a brand is planned. Keep Mailpit and the neutral tokens until then. For hosting, Fly.io or Railway with Neon for PostgreSQL was suggested; neither the price nor the rights of Neon's owner role ([`OPERATIONS.md`](../OPERATIONS.md), "Database owner") has been checked.
3. **Losing work:** someone taken off a checkpoint, or whose check or decision is handed to another member, is not told, and neither is anyone when a blocker is cancelled rather than finished. Asked twice, not answered; ask before changing it.
4. **A record of emails that could not be sent:** after a day of failures an email is dropped, and only the worker's log says so. The owner wants to decide later whether to keep a record in the database; a permanent one seemed too harsh.
5. **Before the first deployment:** whether an organization name may hold a web address ([`OPERATIONS.md`](../OPERATIONS.md)).

## Asked for later

Not part of a step; build each when the owner asks.

- **A how-it-works diagram** (2026-12-27): an interactive picture, SVG or similar, showing what happens when someone clicks, which parts handle it, and the tech stack at a high level, for someone new to Relaygrid.
- **Another look at hard delete** (the unticked [ADR 0006](../adr/0006-hard-delete-delivery-records.md) row in `DECISIONS.md`).
- **A `waived` check outcome,** only if it proves important.
