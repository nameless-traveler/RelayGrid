import type { Reason } from '@relaygrid/domain';
import { createLogger } from '@relaygrid/observability';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { AuthPort } from '../auth/port.js';
import type { OrganizationService } from '../organizations/port.js';
import { createApiServer } from '../server.js';

import type { ReadinessFactsService } from './port.js';

const id = '22222222-2222-4222-8222-222222222222';

const checkpoint = {
  id,
  title: 'Customs cleared',
  workstreamId: id,
  status: 'not_started' as const,
  dueDate: '2027-03-10',
  checks: [],
  blockers: [],
};

describe('readiness summary routes', () => {
  const servers: ReturnType<typeof createApiServer>[] = [];

  function createServer(found: boolean) {
    const summaries: ReadinessFactsService = {
      forMap: () => Promise.resolve(null),
      forMember: () => Promise.resolve({ checkpoints: [], decisions: [] }),
      forCheckpoint: () => Promise.resolve(found ? checkpoint : null),
      forInitiative: () =>
        Promise.resolve(
          found
            ? {
                id,
                name: 'Launch',
                status: 'active',
                dueDate: null,
                checkpoints: [checkpoint],
                decisions: [],
              }
            : null,
        ),
    };
    const auth: AuthPort = {
      handle: () => Promise.resolve(new Response('ok')),
      getSession: () =>
        Promise.resolve({
          user: { id: 'user-1', email: 'ada@example.com', name: 'Ada' },
          session: { id: 'session-1', expiresAt: new Date('2030-01-01') },
        }),
    };
    const server = createApiServer({
      logger: createLogger({ level: 'silent', service: 'api' }),
      auth,
      organizations: {
        findForMember: () =>
          Promise.resolve({ id, name: 'Acme', slug: 'acme', role: 'viewer' }),
      } as unknown as OrganizationService,
      summaries,
    });

    servers.push(server);

    return server;
  }

  afterEach(async () => {
    vi.useRealTimers();
    await Promise.all(servers.splice(0).map((server) => server.close()));
  });

  const paths = [
    [`/v1/orgs/acme/checkpoints/${id}/readiness`, 'Checkpoint'],
    [`/v1/orgs/acme/initiatives/${id}/readiness`, 'Initiative'],
  ] as const;

  it.each(paths)('compares due dates with the day in UTC (%s)', async (url) => {
    const server = createServer(true);

    // Already the 12th in India; still the 11th in UTC.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2027-03-12T02:00:00+05:30'));
    const response = await server.inject(url);

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      readiness: {
        asOf: '2027-03-11',
        level: 'at_risk',
        moreReasons: 0,
        reasons: [{ code: 'checkpoint_overdue' } satisfies Partial<Reason>],
      },
    });
  });

  it.each(paths)(
    'answers 404 for what does not exist (%s)',
    async (url, noun) => {
      const server = createServer(false);

      for (const path of [url, url.replace(`${id}/`, 'nope/')]) {
        const response = await server.inject(path);

        expect(response.statusCode).toBe(404);
        expect(response.json()).toMatchObject({
          error: { message: `${noun} not found.` },
        });
      }
    },
  );
});
