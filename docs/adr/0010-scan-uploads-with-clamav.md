# ADR 0010: Scan uploads with ClamAV while they are confirmed

- **Status:** Superseded by [ADR 0011](0011-scan-uploads-in-the-worker.md)
- **Date:** 2026-12-29
- **Owners:** nameless-traveler

## Context

An upload must be checked for viruses before it can be listed or downloaded. The owner chose ClamAV, run as its own service, and no paid service. Files go from the browser straight to object storage, and the API confirms them afterwards ([RG-010](../IMPLEMENTATION_BACKLOG.md#rg-010-add-secure-attachments-and-production-safeguards)). Only confirmed files are listed or downloadable.

## Decision

The API scans a file inside `POST .../attachments/:id/complete`, before confirming it.

- It scans the **copy** that becomes the file, which no upload address can write. Scanning the uploaded object would let someone replace it after the scan.
- It streams the copy to `clamd` over TCP (`INSTREAM`), chunk by chunk, so a file is never held whole in memory.
- Only the answer `stream: OK`, for a file sent to the end, adds the file. An infected file answers `422 file_infected` and its bytes are deleted. Anything else, or no answer within 20 seconds, answers `503 scan_unavailable`, and the upload is kept so `complete` can be tried again.
- `CLAMAV_ADDRESS` turns scanning on. With `NODE_ENV=production` the API does not start without it.

## Consequences

- No new table, column, or pending state: a file is listed only once it has passed.
- Confirming takes as long as the scan (about a second for 10 MB, tried locally).
- While the scanner is down, no file can be added. The rest of the app works, and `/health/ready` does not test the scanner.
- The file's bytes pass through the API process on their way to the scanner. They still do not reach it from the browser.
- `clamd` needs about 1.5 GB of memory, more while it reloads signatures, and has no authentication, so only the API may reach it.
- Files confirmed while scanning was off are never scanned.
- A clean answer is what ClamAV knows. With its default settings it also passes encrypted files, and archives beyond its own size and depth limits.

## Alternatives considered

- **The worker scans after confirming:** keeps file bytes out of the API, but needs a scan status on the record, a migration, a "being checked" state on the screen, and access to attachments for the worker, which the relay role does not have.
- **A hosted scanning service:** costs money and sends users' files to someone else.
