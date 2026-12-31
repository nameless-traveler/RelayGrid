# Next task: the release review (RG-010)

Keep the web app free of business logic: pages call the API and render what it returns. Tenant isolation is enforced by the API and the database, never by the browser. Every chosen rule is in [`DECISIONS.md`](../DECISIONS.md); read "Across the product" and "RG-011" there before adding a route or a screen.

## The reviews so far

Its report is `~/relaygrid-review-111.md` (outside the repository). One finding, judged not a defect in `rg-011/former-names-review-fixes`: the former-members list names someone whom only a reset check's review history names, and that history page names them too. A test now pins it.

Security review of 2026-12-30 (invitations, members, organization list; one sub-agent, commit `6197f40`): report in `~/relaygrid-review-security.md`. Fixed in `rg-010/release-review-security`: a NUL byte in an organization slug answered `500`, and the API sent no `nosniff`. The other findings are in the README "Open follow-ups".

## Steps

One branch and one pull request each, in this order, each ending with the full gate from [`WORKFLOW.md`](WORKFLOW.md).

1. `rg-010/owner-answers` (**in review**): the owner's answers to the security review: invisible characters in organization names are refused, and the 5-minute addresses and the invitation limit stay.
2. `rg-010/release-review-accessibility` (**next** once the one above is merged): an accessibility pass, with the keyboard, a screen reader, and 200% zoom. Check what can be checked here, and give the owner short steps for the rest, such as the screen reader.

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
