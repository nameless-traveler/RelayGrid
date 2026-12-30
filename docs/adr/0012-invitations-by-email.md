# ADR 0012: Invitations by email

- **Status:** Accepted
- **Date:** 2026-12-30
- **Owners:** nameless-traveler

## Context

A person joins an organization by an emailed invitation (RG-011). The one who accepts is not a member yet, so no tenant context exists for them. Anyone can create an organization, so invitations could be used to send mail to strangers. The owner set the rules: the link works once, only for the invited address, for 7 days; only a hash of its token is stored; and emails are limited for each sender, each address, and each organization.

## Decision

- **The token** is 32 random bytes in the query string of the link. The database holds its SHA-256.
- **Reading an invitation without a membership:** a second row-level security setting, `app.invitation_token_hash`, shows the one row with that hash. With it the API learns the organization, then works under the ordinary tenant context.
- **Accepting** is a signed-in `POST` with the token in the body. The session's address must be the invited one.
- **Email limits across organizations** live in `invitation_emails`, which the runtime role cannot read or write. It uses two `SECURITY DEFINER` functions: one counts an email or refuses it, the other takes a count back when the email was not sent.
- **Sending:** the API checks and counts in one short transaction, sends with no transaction open, then saves the invitation in another, checking again. A count is taken back only when the mail server refused the message or was never reached: a timeout can come after the message has gone.
- **An ended invitation stays ended:** a trigger refuses to change one that was used or withdrawn.

## Consequences

- A slow mail server delays only the person inviting, and holds no database connection or lock.
- If the save fails after the email has gone, the link says the invitation is no longer valid, and the sender invites again.
- A crash between counting and sending, or a timeout, can leave an email counted that never went.
- At the limit of waiting invitations, several sent at once can mail links that are then not saved.
- Whatever changes who may invite has to take the organization's membership lock (`lockMembership`).

## Alternatives considered

- **Send inside the transaction:** one step, but a slow mail server would hold database connections and locks.
- **Send from the worker through the outbox:** retries, but the worker would have to make the token, since no token may be stored, and the inviter would not learn that the email failed.
- **A `SECURITY DEFINER` function to read by token:** it would depend on the owner role bypassing row-level security, which a managed database may not give.
