# ADR 0003: Use PostgreSQL 18 for local development

- **Status:** Accepted
- **Date:** 2026-12-02
- **Owners:** @nameless-traveler

## Context

Local development should run the same PostgreSQL major version as production. The planned production database is Neon, whose default version is 18; version 19 is supported there with limitations. Dependabot proposed bumping the local image from 17 to 19.

## Decision

Pin `postgres:18-alpine` in `infra/docker-compose.yml`. Dependabot is configured to ignore PostgreSQL major-version bumps, so a new major is adopted deliberately, together with production.

The 18+ image stores data under `/var/lib/postgresql/18/docker`, so Compose mounts the parent directory `/var/lib/postgresql` with a new volume named `postgres-18-data`. A volume left over from PostgreSQL 17 is therefore never reused.

## Consequences

- Local and production behavior match, which keeps migration testing meaningful.
- Developers with an old volume get a fresh, empty local database; nothing durable was stored yet.
- Moving to PostgreSQL 19 later needs a deliberate PR that also updates the production target.

## Alternatives considered

- **PostgreSQL 19:** newer, but ahead of production and with limited support on the planned host.
- **PostgreSQL 17:** works, but is older than the production default.
