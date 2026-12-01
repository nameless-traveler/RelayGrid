# ADR 0002: Use RustFS for local S3-compatible storage

- **Status:** Accepted
- **Date:** 2026-12-02
- **Owners:** @nameless-traveler

## Context

Attachments (RG-010) use presigned direct uploads to S3-compatible object storage, so local development needs an S3-compatible service in Docker Compose. The MinIO image originally planned for this was unavailable.

## Decision

Use `rustfs/rustfs:1.0.7` in `infra/docker-compose.yml`. The S3 API stays on port `9000` and the console on `9001`, with the same local credentials, so application configuration is unaffected. The image version is pinned.

## Consequences

- Local storage endpoint, credentials, and ports are unchanged from the plan.
- The CI workflow checks `http://127.0.0.1:9000/health/ready`, and `infra/docker-compose.test.ts` guards the Compose configuration.
- Behavior may differ from the production object store; verify presigned-upload behavior against the real target store before RG-010 ships.
- RustFS is a newer project than MinIO; revisit if it proves unstable or an official MinIO image becomes available again.

## Alternatives considered

- **MinIO:** the original choice, dropped because the image was unavailable.
- **LocalStack S3:** heavier than needed for S3-only use.
- **Filesystem stub:** cannot exercise presigned-URL behavior.

## Implementation notes

Related: PR #1 (RustFS Compose test fix). Local credentials are development placeholders only.
