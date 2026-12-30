# ADR 0011: Scan uploads in the worker

- **Status:** Accepted
- **Date:** 2026-12-30
- **Owners:** nameless-traveler

## Context

[ADR 0010](0010-scan-uploads-with-clamav.md) had the API scan each file while the upload was confirmed, so the file's bytes passed through the API process. The owner asked for the scan to move to the worker. Uploads must still be checked before anyone else can list or download them.

## Decision

With a scanner configured, `complete` copies the upload to the key that will become the file, records that key in `attachments.pending_object_key`, and writes an `attachment.submitted` outbox event in the same transaction ([ADR 0001](0001-use-transactional-outbox.md)). It answers `checking`.

The worker takes those events in a loop of its own, one file a claim, so that a slow scan holds up neither notifications nor email. It streams the copy to `clamd` and then, inside the event's organization and as the uploader's doing:

- **clean:** sets `uploaded_at` and `object_key`, and records `attachment.added` as before;
- **infected:** sets `refused_at`, then deletes the bytes;
- **no verdict:** leaves the event pending, passes that file over for a minute, and tries again;
- **uploader removed from the organization:** deletes the record and the bytes.

`pending_object_key`, `refused_at`, and `uploaded_at` exclude each other, and `object_key` is set only with `uploaded_at`. Everything that lists or serves a file already asks for `uploaded_at`, so an unscanned file is not reachable. A file that is being checked or was refused is shown to its uploader only.

Without `CLAMAV_ADDRESS` the API confirms directly, as before. With `NODE_ENV=production` neither process starts without it.

## Consequences

- File bytes pass through the worker, never the API.
- A confirmed upload is not downloadable at once: a few seconds with the scanner up. While it is down, uploads wait instead of failing.
- The API and worker must both have the scanner address. With it on the API only, uploads wait until the worker has it.
- The worker now needs the object storage settings, and reads and deletes files.
- No new database role or policy. The worker already acts inside one organization as `relaygrid_app`, and row-level security applies.
- Deploy the worker before the API: an older worker would mark the new event delivered without scanning.
- The relay holds a transaction open for the length of a scan (20 seconds at most).
- Files confirmed while scanning was off are never scanned.

## Alternatives considered

- **Keep scanning in the API:** no pending state, but bytes pass through the API, and a scanner outage fails uploads.
- **Scan inside the notification loop:** one loop fewer, but every scan would delay notifications and email.
- **A job queue in Redis:** retries and concurrency come ready-made, but the request would have to be enqueued outside the database transaction, which the outbox exists to avoid.
