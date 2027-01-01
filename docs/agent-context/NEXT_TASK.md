# Next task: tell a member when work is taken from them

Keep the web app free of business logic: pages call the API and render what it returns. Tenant isolation is enforced by the API and the database, never by the browser. Every chosen rule is in [`DECISIONS.md`](../DECISIONS.md); read "Across the product" and the headings for the records you change before adding a route or a screen.

## The step: tell a member when work is taken from them

Asked for by the owner on 2027-01-01. In the app only, with no email, when:

- they are taken off a checkpoint,
- their readiness check or decision is handed to someone else, or
- a blocker of their checkpoint is cancelled instead of finished.

Run the [`independent-review`](../../.agents/skills/verification/independent-review/SKILL.md) skill on the change before calling it ready.

**Do not build yet.** The design questions are with the owner: whether clearing an owner counts, whether initiative and workstream owners are included, which notification setting turns these off, and whether finished work counts. Record each answer in [`DECISIONS.md`](../DECISIONS.md).

RG-010 is still open: it is done once the owner has run the screen-reader check (the steps are in #117, with an optional one in #119; start them from `main`) and what it finds is fixed. Do not record it as done until they say they ran it.

## Waiting for the owner

1. **The screen-reader check** above.
2. **Hosting, SMTP provider, and brand identity:** ask once when a deployment or a brand is planned. Keep Mailpit and the neutral tokens until then. For hosting, Fly.io or Railway with Neon for PostgreSQL was suggested; neither the price nor the rights of Neon's owner role ([`OPERATIONS.md`](../OPERATIONS.md), "Database owner") has been checked.
3. **A record of emails that could not be sent:** after a day of failures an email is dropped, and only the worker's log says so. The owner wants to decide later whether to keep a record in the database; a permanent one seemed too harsh.
4. **Before the first deployment:** whether an organization name may hold a web address ([`OPERATIONS.md`](../OPERATIONS.md)).

## Asked for later

Not part of a step; build each when the owner asks.

- **A how-it-works diagram** (2026-12-27): an interactive picture, SVG or similar, showing what happens when someone clicks, which parts handle it, and the tech stack at a high level, for someone new to Relaygrid.
- **Another look at hard delete** (the unticked [ADR 0006](../adr/0006-hard-delete-delivery-records.md) row in `DECISIONS.md`).
- **A `waived` check outcome,** only if it proves important.
