import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { Validator } from '@seriousme/openapi-schema-validator';
import { describe, expect, it } from 'vitest';

import { errorBodySchema } from './errors.js';
import {
  buildOpenApiDocument,
  listDocumentedRoutes,
  renderOpenApiDocument,
} from './openapi.js';

const document = buildOpenApiDocument();

/** Every node of a JSON value, so tests can look at the whole document. */
function* walk(node: unknown): Generator<Record<string, unknown>> {
  if (Array.isArray(node)) {
    for (const item of node) {
      yield* walk(item);
    }
  } else if (node && typeof node === 'object') {
    yield node as Record<string, unknown>;

    for (const value of Object.values(node)) {
      yield* walk(value);
    }
  }
}

/** Follows a `#/a/b/c` reference inside the document. */
function resolve(reference: string): unknown {
  return reference
    .replace(/^#\//, '')
    .split('/')
    .reduce<unknown>(
      (node, key) => (node as Record<string, unknown> | undefined)?.[key],
      document,
    );
}

describe('the OpenAPI document', () => {
  it('is valid OpenAPI 3.1', async () => {
    const validator = new Validator();
    const result = await validator.validate(
      JSON.parse(renderOpenApiDocument()),
    );

    expect(result.errors ?? []).toEqual([]);
    expect(result.valid).toBe(true);
    expect(validator.version).toBe('3.1');
  });

  it('only refers to things that exist', () => {
    const references = [...walk(document)]
      .map((node) => node.$ref)
      .filter(
        (reference): reference is string => typeof reference === 'string',
      );

    expect(references.length).toBeGreaterThan(20);

    for (const reference of references) {
      expect(resolve(reference), reference).toBeDefined();
    }
  });

  it('is the same every time it is built', () => {
    expect(renderOpenApiDocument(buildOpenApiDocument())).toBe(
      renderOpenApiDocument(buildOpenApiDocument()),
    );
  });

  it('matches the committed openapi/v1.json', () => {
    const committed = readFileSync(
      fileURLToPath(new URL('../openapi/v1.json', import.meta.url)),
      'utf8',
    );

    // CI runs the same comparison with `pnpm openapi:check`.
    expect(
      committed,
      'openapi/v1.json is out of date: run `pnpm openapi:generate`',
    ).toBe(renderOpenApiDocument());
  });

  it('lists the routes the API serves', () => {
    expect(listDocumentedRoutes()).toEqual([
      'DELETE /v1/orgs/:orgSlug/attachments/:attachmentId',
      'DELETE /v1/orgs/:orgSlug/decisions/:decisionId',
      'DELETE /v1/orgs/:orgSlug/dependencies/:dependencyId',
      'DELETE /v1/orgs/:orgSlug/invitations/:invitationId',
      'DELETE /v1/orgs/:orgSlug/members/:userId',
      'DELETE /v1/orgs/:orgSlug/readiness-checks/:checkId',
      'GET /v1/me',
      'GET /v1/orgs',
      'GET /v1/orgs/:orgSlug',
      'GET /v1/orgs/:orgSlug/activity',
      'GET /v1/orgs/:orgSlug/attachments/:attachmentId/download',
      'GET /v1/orgs/:orgSlug/changes',
      'GET /v1/orgs/:orgSlug/checkpoints/:checkpointId',
      'GET /v1/orgs/:orgSlug/checkpoints/:checkpointId/attachments',
      'GET /v1/orgs/:orgSlug/checkpoints/:checkpointId/dependencies',
      'GET /v1/orgs/:orgSlug/checkpoints/:checkpointId/readiness',
      'GET /v1/orgs/:orgSlug/checkpoints/:checkpointId/readiness-checks',
      'GET /v1/orgs/:orgSlug/decisions/:decisionId',
      'GET /v1/orgs/:orgSlug/former-members',
      'GET /v1/orgs/:orgSlug/initiatives',
      'GET /v1/orgs/:orgSlug/initiatives/:initiativeId',
      'GET /v1/orgs/:orgSlug/initiatives/:initiativeId/decisions',
      'GET /v1/orgs/:orgSlug/initiatives/:initiativeId/map',
      'GET /v1/orgs/:orgSlug/initiatives/:initiativeId/readiness',
      'GET /v1/orgs/:orgSlug/initiatives/:initiativeId/workstreams',
      'GET /v1/orgs/:orgSlug/initiatives/:initiativeId/workstreams/:workstreamId',
      'GET /v1/orgs/:orgSlug/initiatives/:initiativeId/workstreams/:workstreamId/checkpoints',
      'GET /v1/orgs/:orgSlug/invitations',
      'GET /v1/orgs/:orgSlug/members',
      'GET /v1/orgs/:orgSlug/members/:userId',
      'GET /v1/orgs/:orgSlug/next-actions',
      'GET /v1/orgs/:orgSlug/notification-preferences',
      'GET /v1/orgs/:orgSlug/notifications',
      'GET /v1/orgs/:orgSlug/readiness-checks/:checkId',
      'GET /v1/orgs/:orgSlug/readiness-checks/:checkId/reviews',
      'PATCH /v1/orgs/:orgSlug/checkpoints/:checkpointId',
      'PATCH /v1/orgs/:orgSlug/decisions/:decisionId',
      'PATCH /v1/orgs/:orgSlug/initiatives/:initiativeId',
      'PATCH /v1/orgs/:orgSlug/initiatives/:initiativeId/workstreams/:workstreamId',
      'PATCH /v1/orgs/:orgSlug/members/:userId',
      'PATCH /v1/orgs/:orgSlug/notification-preferences',
      'PATCH /v1/orgs/:orgSlug/readiness-checks/:checkId',
      'POST /v1/invitations/accept',
      'POST /v1/invitations/lookup',
      'POST /v1/orgs',
      'POST /v1/orgs/:orgSlug/attachments/:attachmentId/cancel',
      'POST /v1/orgs/:orgSlug/attachments/:attachmentId/complete',
      'POST /v1/orgs/:orgSlug/checkpoints/:checkpointId/attachments',
      'POST /v1/orgs/:orgSlug/checkpoints/:checkpointId/cancel',
      'POST /v1/orgs/:orgSlug/checkpoints/:checkpointId/complete',
      'POST /v1/orgs/:orgSlug/checkpoints/:checkpointId/readiness-checks',
      'POST /v1/orgs/:orgSlug/checkpoints/:checkpointId/reopen',
      'POST /v1/orgs/:orgSlug/checkpoints/:checkpointId/start',
      'POST /v1/orgs/:orgSlug/decisions/:decisionId/cancel',
      'POST /v1/orgs/:orgSlug/decisions/:decisionId/decide',
      'POST /v1/orgs/:orgSlug/decisions/:decisionId/reopen',
      'POST /v1/orgs/:orgSlug/dependencies',
      'POST /v1/orgs/:orgSlug/initiatives',
      'POST /v1/orgs/:orgSlug/initiatives/:initiativeId/decisions',
      'POST /v1/orgs/:orgSlug/initiatives/:initiativeId/workstreams',
      'POST /v1/orgs/:orgSlug/initiatives/:initiativeId/workstreams/:workstreamId/checkpoints',
      'POST /v1/orgs/:orgSlug/invitations',
      'POST /v1/orgs/:orgSlug/notifications/:notificationId/read',
      'POST /v1/orgs/:orgSlug/notifications/read-all',
      'POST /v1/orgs/:orgSlug/readiness-checks/:checkId/fail',
      'POST /v1/orgs/:orgSlug/readiness-checks/:checkId/pass',
      'POST /v1/orgs/:orgSlug/readiness-checks/:checkId/reset',
    ]);
  });

  it('gives every operation a unique id, a success response, and a 500', () => {
    const ids = new Set<unknown>();

    for (const methods of Object.values(document.paths)) {
      for (const operation of Object.values(methods)) {
        const responses = Object.keys(
          operation.responses as Record<string, unknown>,
        );

        ids.add(operation.operationId);
        expect(responses.some((status) => status.startsWith('2'))).toBe(true);
        expect(responses).toContain('500');
        // Whatever it declares, it must be able to answer 401: every route
        // needs a session.
        expect(responses).toContain('401');
      }
    }

    expect(ids.size).toBe(listDocumentedRoutes().length);
  });

  it('describes errors with examples that match the error schema', () => {
    const responses = (
      document.components as { responses: Record<string, unknown> }
    ).responses;

    for (const [name, response] of Object.entries(responses)) {
      const example = (
        response as {
          content: { 'application/json': { example: unknown } };
        }
      ).content['application/json'].example;

      expect(errorBodySchema.safeParse(example).success, name).toBe(true);
    }
  });

  it('leaves response objects open and drops zod’s long patterns for formats', () => {
    const { schemas } = document.components as {
      schemas: Record<string, unknown>;
    };

    for (const [name, schema] of Object.entries(schemas)) {
      for (const node of walk(schema)) {
        // A request body may refuse keys it does not know (`...Request`);
        // a response never says it is closed, so a field can be added later.
        if (!name.endsWith('Request')) {
          expect(node.additionalProperties, name).not.toBe(false);
        }

        if (
          ['uuid', 'email', 'date', 'date-time'].includes(String(node.format))
        ) {
          expect(node, name).not.toHaveProperty('pattern');
        }
      }
    }
  });

  it('documents the pagination parameters of a list endpoint', () => {
    const parameters = document.paths['/v1/orgs/{orgSlug}/members']?.get
      ?.parameters as { name?: string; in?: string; required?: boolean }[];

    expect(parameters.filter((parameter) => parameter.in === 'query')).toEqual([
      expect.objectContaining({ name: 'limit', required: false }),
      expect.objectContaining({ name: 'cursor', required: false }),
    ]);
  });

  it('requires the session cookie for everything', () => {
    expect(document.security).toEqual([{ sessionCookie: [] }]);
    expect(
      (document.components as { securitySchemes: unknown }).securitySchemes,
    ).toHaveProperty('sessionCookie');
  });
});
