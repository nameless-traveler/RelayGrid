import { createLogger } from '@relaygrid/observability';
import Fastify from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';

import { createApiServer } from '../server.js';

import { registerErrorHandling } from './error-handler.js';
import { ApiError, conflict, forbidden } from './errors.js';

const silent = () => createLogger({ level: 'silent', service: 'api' });

describe('error handling', () => {
  const servers: { close(): Promise<undefined> }[] = [];

  afterEach(async () => {
    await Promise.all(servers.map((server) => server.close()));
    servers.length = 0;
  });

  /** A server whose routes fail in the ways the handler must cope with. */
  function createFailingServer() {
    const server = Fastify({ loggerInstance: silent() });

    registerErrorHandling(server);
    server.get('/conflict', () => {
      throw conflict('slug_taken', 'That slug is already in use.');
    });
    server.get('/forbidden', () => {
      throw forbidden();
    });
    server.get('/unavailable', () => {
      throw new ApiError(503, 'unavailable', 'Try again shortly.');
    });
    server.get('/bug', () => {
      throw new Error('connection string postgres://admin:hunter2@db/prod');
    });
    server.get('/limited', () => {
      throw Object.assign(new Error('slow down'), { statusCode: 429 });
    });
    servers.push(server);

    return server;
  }

  it('sends an ApiError as its own status, code, and message', async () => {
    const response = await createFailingServer().inject({
      method: 'GET',
      url: '/conflict',
    });

    expect(response.statusCode).toBe(409);
    expect(response.json()).toEqual({
      error: {
        code: 'slug_taken',
        message: 'That slug is already in use.',
        correlationId: expect.any(String),
      },
    });
  });

  it('keeps the status of an intentional server-side ApiError', async () => {
    const response = await createFailingServer().inject({
      method: 'GET',
      url: '/unavailable',
    });

    expect(response.statusCode).toBe(503);
    expect(response.json()).toMatchObject({ error: { code: 'unavailable' } });
  });

  it('hides the details of an unexpected error', async () => {
    const response = await createFailingServer().inject({
      method: 'GET',
      url: '/bug',
    });

    expect(response.statusCode).toBe(500);
    expect(response.json()).toEqual({
      error: {
        code: 'internal_error',
        message: 'Something went wrong.',
        correlationId: expect.any(String),
      },
    });
    expect(response.body).not.toContain('hunter2');
  });

  it('describes a framework client error without quoting its message', async () => {
    const response = await createFailingServer().inject({
      method: 'GET',
      url: '/limited',
    });

    expect(response.statusCode).toBe(429);
    expect(response.json()).toMatchObject({
      error: { code: 'rate_limited', message: 'Too many requests.' },
    });
    expect(response.body).not.toContain('slow down');
  });

  it('answers an unknown route in the standard body', async () => {
    const response = await createFailingServer().inject({
      method: 'GET',
      url: '/no-such-route',
    });

    expect(response.statusCode).toBe(404);
    expect(response.json()).toEqual({
      error: {
        code: 'not_found',
        message: 'Route not found.',
        correlationId: expect.any(String),
      },
    });
  });

  describe('request parsing problems', () => {
    function createApi() {
      const server = createApiServer({
        logger: silent(),
        auth: {
          handle: () => Promise.resolve(new Response('ok')),
          getSession: () => Promise.resolve(null),
        },
        organizations: {
          create: () => Promise.reject(new Error('unused')),
          listForUser: () => Promise.resolve([]),
          findForMember: () => Promise.resolve(null),
          listMembers: () => Promise.resolve([]),
        },
      });
      servers.push(server);

      return server;
    }

    it('rejects malformed JSON as invalid_request without echoing the parser error', async () => {
      const response = await createApi().inject({
        method: 'POST',
        url: '/v1/orgs',
        headers: { 'content-type': 'application/json' },
        payload: '{"name": ',
      });

      expect(response.statusCode).toBe(400);
      expect(response.json()).toEqual({
        error: {
          code: 'invalid_request',
          message: 'The request could not be understood.',
          correlationId: expect.any(String),
        },
      });
    });

    it('rejects an unsupported content type', async () => {
      const response = await createApi().inject({
        method: 'POST',
        url: '/v1/orgs',
        headers: { 'content-type': 'application/xml' },
        payload: '<name>Acme</name>',
      });

      expect(response.statusCode).toBe(415);
      expect(response.json()).toMatchObject({
        error: { code: 'unsupported_media_type' },
      });
    });

    it('rejects a body over the size limit', async () => {
      const response = await createApi().inject({
        method: 'POST',
        url: '/v1/orgs',
        headers: { 'content-type': 'application/json' },
        payload: JSON.stringify({ name: 'x'.repeat(1_100_000) }),
      });

      expect(response.statusCode).toBe(413);
      expect(response.json()).toMatchObject({
        error: { code: 'payload_too_large' },
      });
    });
  });

  describe('correlation id', () => {
    it('is the same in the body and the x-request-id header', async () => {
      const response = await createFailingServer().inject({
        method: 'GET',
        url: '/forbidden',
      });
      const { correlationId } = response.json().error;

      expect(response.headers['x-request-id']).toBe(correlationId);
    });

    it('reuses a UUID sent by the caller, so a request can be traced end to end', async () => {
      const server = createApiServer({ logger: silent() });
      servers.push(server);

      const response = await server.inject({
        method: 'GET',
        url: '/no-such-route',
        headers: { 'x-request-id': '0F8FAD5B-D9CB-469F-A165-70867728950E' },
      });

      expect(response.json().error.correlationId).toBe(
        '0F8FAD5B-D9CB-469F-A165-70867728950E',
      );
      expect(response.headers['x-request-id']).toBe(
        '0F8FAD5B-D9CB-469F-A165-70867728950E',
      );
    });

    it('replaces an unsafe id from the caller with a generated one', async () => {
      const server = createApiServer({ logger: silent() });
      servers.push(server);

      const response = await server.inject({
        method: 'GET',
        url: '/no-such-route',
        headers: { 'x-request-id': 'bad id with spaces' },
      });

      expect(response.json().error.correlationId).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-/,
      );
    });

    it('is also sent on successful responses', async () => {
      const server = createApiServer({ logger: silent() });
      servers.push(server);

      const response = await server.inject({
        method: 'GET',
        url: '/health/live',
      });

      expect(response.headers['x-request-id']).toEqual(expect.any(String));
    });
  });
});
