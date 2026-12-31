import { createLogger } from '@relaygrid/observability';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { AuthenticatedSession, AuthPort } from '../auth/port.js';
import { encodeCursor } from '../http/pagination.js';
import type { OrganizationService } from '../organizations/port.js';
import { createApiServer } from '../server.js';

import type { DecisionService, ReadinessCheckService } from './port.js';

const session: AuthenticatedSession = {
  user: { id: 'user-1', email: 'ada@example.com', name: 'Ada' },
  session: { id: 'session-1', expiresAt: new Date('2030-01-01T00:00:00Z') },
};

const id = '22222222-2222-4222-8222-222222222222';
const notAnId = 'nope';

/** A service whose writes all answer that the caller is no longer a member. */
function fakeService() {
  const gone = () =>
    Promise.resolve({ ok: false, reason: 'not_a_member' } as const);

  return {
    create: vi.fn(gone),
    find: vi.fn(() => Promise.resolve(null)),
    update: vi.fn(gone),
    command: vi.fn(gone),
    remove: vi.fn(gone),
    list: vi.fn(() => Promise.resolve(null)),
  };
}

const kinds = [
  {
    collection: 'readiness-checks',
    parent: 'checkpoints',
    noun: 'Readiness check',
    parentNoun: 'Checkpoint',
    command: 'pass',
    commandBody: { testedVersion: 'build-1' },
    status: { outcome: 'passed' },
    badCursors: [['Title', notAnId]],
  },
  {
    collection: 'decisions',
    parent: 'initiatives',
    noun: 'Decision',
    parentNoun: 'Initiative',
    command: 'decide',
    commandBody: {},
    status: { state: 'decided' },
    badCursors: [
      ['not a date', 'Title', id],
      ['2027-01-01', 'Title', notAnId],
    ],
  },
];

describe('readiness check and decision routes', () => {
  const servers = new Set<ReturnType<typeof createApiServer>>();

  function createServer() {
    const service = fakeService();
    const organizations = {
      findForMember: vi.fn(() =>
        Promise.resolve({
          id: '11111111-1111-4111-8111-111111111111',
          name: 'Acme',
          slug: 'acme',
          role: 'owner',
        }),
      ),
    } as unknown as OrganizationService;
    const auth: AuthPort = {
      handle: () => Promise.resolve(new Response('ok')),
      getSession: () => Promise.resolve(session),
    };
    const server = createApiServer({
      logger: createLogger({ level: 'silent', service: 'api' }),
      auth,
      organizations,
      checks: service as unknown as ReadinessCheckService,
      decisions: service as unknown as DecisionService,
    });

    servers.add(server);

    return { server, service };
  }

  afterEach(async () => {
    await Promise.all([...servers].map((server) => server.close()));
    servers.clear();
  });

  describe.each(kinds)('$collection', (kind) => {
    const list = `/v1/orgs/acme/${kind.parent}/${id}/${kind.collection}`;
    const one = `/v1/orgs/acme/${kind.collection}/${id}`;

    it('answers 404 to an id that is not one, without reading the body or the data', async () => {
      const { server, service } = createServer();

      for (const [method, url, noun] of [
        ['POST', list.replace(id, notAnId), kind.parentNoun],
        ['PATCH', one.replace(id, notAnId), kind.noun],
        ['DELETE', one.replace(id, notAnId), kind.noun],
      ] as const) {
        const response = await server.inject({ method, url });

        expect(response.statusCode).toBe(404);
        expect(response.json()).toMatchObject({
          error: { message: `${noun} not found.` },
        });
      }

      expect(service.create).not.toHaveBeenCalled();
      expect(service.update).not.toHaveBeenCalled();
      expect(service.remove).not.toHaveBeenCalled();
    });

    it('refuses an id or a status from the client, and an empty change', async () => {
      const { server, service } = createServer();

      for (const payload of [
        { title: 'x', id },
        { title: 'x', ...kind.status },
        { title: '  ' },
      ]) {
        for (const [method, url] of [
          ['POST', list],
          ['PATCH', one],
        ] as const) {
          const response = await server.inject({ method, url, payload });

          expect(response.statusCode).toBe(400);
        }
      }

      const empty = await server.inject({
        method: 'PATCH',
        url: one,
        payload: {},
      });
      expect(empty.statusCode).toBe(400);
      expect(service.create).not.toHaveBeenCalled();
      expect(service.update).not.toHaveBeenCalled();
    });

    it('answers 400 to a cursor whose parts are not a key', async () => {
      const { server, service } = createServer();

      for (const parts of kind.badCursors) {
        const response = await server.inject(
          `${list}?cursor=${encodeCursor(parts)}`,
        );

        expect(response.statusCode).toBe(400);
        expect(response.json()).toMatchObject({
          error: { fields: [{ path: 'cursor', code: 'invalid_cursor' }] },
        });
      }

      expect(service.list).not.toHaveBeenCalled();
    });

    it('passes on when the record was first seen, and answers 409 if it changed since', async () => {
      const { server, service } = createServer();
      service.remove.mockResolvedValue({
        ok: false,
        reason: 'changed_elsewhere',
        fields: [],
      } as never);

      const response = await server.inject({
        method: 'DELETE',
        url: `${one}?unchangedSince=2027-01-01T10:00:00.000Z`,
      });

      expect(response.statusCode).toBe(409);
      expect(response.json()).toMatchObject({
        error: { code: 'changed_elsewhere' },
      });
      expect(service.remove).toHaveBeenCalledWith(expect.anything(), id, {
        unchangedSince: '2027-01-01T10:00:00.000Z',
      });
    });

    it('refuses a delete whose query it cannot read, rather than delete unchecked', async () => {
      const { server, service } = createServer();

      for (const query of ['unchangedSince=yesterday', 'unchangedsince=x']) {
        const response = await server.inject({
          method: 'DELETE',
          url: `${one}?${query}`,
        });

        expect(response.statusCode, query).toBe(400);
      }

      expect(service.remove).not.toHaveBeenCalled();
    });

    it('answers 404 for the organization when the caller was removed mid-request', async () => {
      const { server } = createServer();

      for (const request of [
        { method: 'POST', url: list, payload: { title: 'x' } },
        { method: 'PATCH', url: one, payload: { title: 'x' } },
        { method: 'DELETE', url: one },
        {
          method: 'POST',
          url: `${one}/${kind.command}`,
          payload: kind.commandBody,
        },
      ] as const) {
        const response = await server.inject(request);

        expect(response.statusCode).toBe(404);
        expect(response.json()).toMatchObject({
          error: { message: 'Organization not found.' },
        });
      }
    });
  });
});
