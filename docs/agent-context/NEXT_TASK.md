# Next task: secure attachments and production safeguards (RG-010)

Build what is left of the backlog entry [RG-010](../IMPLEMENTATION_BACKLOG.md#rg-010-add-secure-attachments-and-production-safeguards): teams can safely attach supporting material and deploy a dependable MVP.

Keep the web app free of business logic: pages call the API and render what it returns. Tenant isolation is enforced by the API and the database, never by the browser. Every chosen rule is in [`DECISIONS.md`](../DECISIONS.md); read "Across the product" there before adding a route or a screen.

## Steps

One branch and one pull request each, in this order, each ending with the full gate from [`WORKFLOW.md`](WORKFLOW.md).

The release review has three parts, each its own pull request. The first, the critical journeys in CI, is done.

1. `rg-010/release-review-security` (**next**): a security review. Start from [`README.md`](README.md) ("Open follow-ups" and "Never verified") and [`OPERATIONS.md`](../OPERATIONS.md) ("Before the first deployment").
2. `rg-010/release-review-accessibility`: an accessibility pass, with the keyboard, a screen reader, and 200% zoom.

## Waiting for the owner

1. **Nobody can join an organization.** No page or route invites a member, changes a role, or removes one, so an organization has only the person who created it. [`PROJECT_PLAN.md`](../PROJECT_PLAN.md) lists invitations in the MVP, but no backlog step builds them. Recommended: build invitations as a step of its own before the security review, so that the review covers them.
2. **Hosting, SMTP provider, and brand identity:** ask once when a deployment or a brand is planned. Keep Mailpit and the neutral tokens until then. For hosting, Fly.io or Railway with Neon for PostgreSQL was suggested; neither the price nor the rights of Neon's owner role ([`OPERATIONS.md`](../OPERATIONS.md), "Database owner") has been checked.
3. **Losing work:** someone taken off a checkpoint, or whose check or decision is handed to another member, is not told, and neither is anyone when a blocker is cancelled rather than finished. Asked twice, not answered; ask before changing it.
4. **A record of emails that could not be sent:** after a day of failures an email is dropped, and only the worker's log says so. The owner wants to decide later whether to keep a record in the database; a permanent one seemed too harsh.
5. **A removed member's open page:** it keeps what it showed until they move to another page or reload. Clearing it at once would be a small change.

## Asked for later

Not part of a step; build each when the owner asks.

- **A how-it-works diagram** (2026-12-27): an interactive picture, SVG or similar, showing what happens when someone clicks, which parts handle it, and the tech stack at a high level, for someone new to Relaygrid.
- **A warning when someone else changed the record** since it was opened (agreed 2026-12-27). Today the last save wins, the whole assignee list included once it has been touched.
- **Another look at hard delete** (the unticked [ADR 0006](../adr/0006-hard-delete-delivery-records.md) row in `DECISIONS.md`).
- **A `waived` check outcome,** only if it proves important.
