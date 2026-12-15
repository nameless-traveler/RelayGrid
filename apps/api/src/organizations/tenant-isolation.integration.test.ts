import { membershipRoles, type MembershipRole } from '@relaygrid/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  createTenantWorld,
  pathsInRouteTable,
  type TenantRequest,
  type TestResponse,
  type TenantWorld,
} from '../testing/tenant-harness.js';

/**
 * Every route under /v1/orgs/:orgSlug must be listed here with the roles that
 * may call it. A route that is missing makes the first test below fail, so a
 * new tenant route cannot ship without the cross-tenant and role checks that
 * follow running against it.
 */
interface TenantRouteSpec {
  readonly method: NonNullable<TenantRequest['method']>;
  readonly url: string;
  readonly allowedRoles: readonly MembershipRole[];
  /** A valid body for writes; the harness adds nothing else to it. */
  readonly payload?: Record<string, unknown>;
}

const tenantRouteSpecs: readonly TenantRouteSpec[] = [
  { method: 'GET', url: '/v1/orgs/:orgSlug', allowedRoles: membershipRoles },
  {
    method: 'GET',
    url: '/v1/orgs/:orgSlug/members',
    allowedRoles: ['owner', 'operator'],
  },
  {
    method: 'GET',
    url: '/v1/orgs/:orgSlug/initiatives',
    allowedRoles: membershipRoles,
  },
  {
    method: 'POST',
    url: '/v1/orgs/:orgSlug/initiatives',
    allowedRoles: ['owner', 'operator'],
    payload: { name: 'Matrix initiative' },
  },
];

describe('tenant isolation (real database, real routes)', () => {
  let world: TenantWorld;

  beforeAll(async () => {
    world = await createTenantWorld();

    // Each organization holds an initiative that the other must never see.
    for (const [as, slug, name] of [
      ['ada', 'acme', 'Acme secret plan'],
      ['bob', 'bolt', 'Bolt secret plan'],
    ] as const) {
      const seeded = await world.request(as, {
        method: 'POST',
        url: `/v1/orgs/${slug}/initiatives`,
        payload: { name },
      });

      expect(seeded.statusCode).toBe(201);
    }
  });

  afterAll(async () => {
    await world?.close();
  });

  function call(
    as: string | null,
    spec: TenantRouteSpec,
    slug: string,
    extra: { query?: string; payload?: Record<string, unknown> } = {},
  ) {
    return world.request(as, {
      method: spec.method,
      url: `${spec.url.replace(':orgSlug', slug)}${extra.query ?? ''}`,
      ...(spec.method === 'GET'
        ? {}
        : { payload: extra.payload ?? spec.payload ?? {} }),
    });
  }

  function withoutCorrelationId(response: { json(): unknown }): unknown {
    const { error } = response.json() as { error: Record<string, unknown> };

    return {
      error: Object.fromEntries(
        Object.entries(error).filter(([key]) => key !== 'correlationId'),
      ),
    };
  }

  /** Allowed means a success; otherwise the role must be refused with 403. */
  function expectRoleOutcome(
    response: { statusCode: number },
    allowed: boolean,
  ): void {
    if (allowed) {
      expect(response.statusCode).toBeLessThan(300);
    } else {
      expect(response.statusCode).toBe(403);
    }
  }

  /** What each organization's data looks like, to spot it where it must not be. */
  function markersOf(organization: 'acme' | 'bolt'): string[] {
    return organization === 'acme'
      ? [
          world.acme.id,
          ...['ada', 'oli', 'con', 'vic'].map((name) => world.user(name).email),
          'Acme secret plan',
        ]
      : [world.bolt.id, world.user('bob').email, 'Bolt secret plan'];
  }

  describe('route coverage', () => {
    it('lists every tenant route with its allowed roles, and nothing stale', () => {
      const registered = [
        ...new Set(
          world.tenantRoutes
            .filter((route) => route.method !== 'HEAD')
            .map((route) => `${route.method} ${route.url}`),
        ),
      ].sort();
      const declared = tenantRouteSpecs
        .map((spec) => `${spec.method} ${spec.url}`)
        .sort();

      expect(registered).toEqual(declared);
    });

    it('registers tenant routes only inside the guarded scope', () => {
      const guarded = [...new Set(world.tenantRoutes.map((r) => r.url))].sort();

      expect([...world.tenantPathsInRouteTable].sort()).toEqual(guarded);
    });

    it('reads full paths out of the route table', () => {
      expect(
        pathsInRouteTable(
          [
            '├── /v1/orgs (GET, HEAD, POST)',
            '│   └── /:orgSlug (GET, HEAD)',
            '│       └── /members (GET, HEAD)',
            '└── * (GET, POST, HEAD)',
          ].join('\n'),
        ),
      ).toEqual([
        '/v1/orgs',
        '/v1/orgs/:orgSlug',
        '/v1/orgs/:orgSlug/members',
        '*',
      ]);
    });

    it('only declares known roles', () => {
      for (const spec of tenantRouteSpecs) {
        for (const role of spec.allowedRoles) {
          expect(membershipRoles).toContain(role);
        }
      }
    });
  });

  describe.each(tenantRouteSpecs)('$method $url', (spec) => {
    it('requires a session', async () => {
      const response = await call(null, spec, 'acme');

      expect(response.statusCode).toBe(401);
    });

    it.each([
      ['a user with no organization', 'loner'],
      ["another organization's owner", 'bob'],
    ])('answers 404 to %s, exactly as for a missing slug', async (_, who) => {
      const foreign = await call(who, spec, 'acme');
      const missing = await call(who, spec, 'no-such-organization');

      expect(foreign.statusCode).toBe(404);
      expect(missing.statusCode).toBe(404);
      // Same answer apart from the per-request correlation id.
      expect(withoutCorrelationId(foreign)).toEqual(
        withoutCorrelationId(missing),
      );
    });

    it.each([...membershipRoles])('applies the %s role', async (role) => {
      const response = await call(world.roleUsers[role], spec, 'acme');

      expectRoleOutcome(response, spec.allowedRoles.includes(role));
    });

    it('answers 404 once a member was removed', async () => {
      const response = await call('gone', spec, 'acme');

      expect(response.statusCode).toBe(404);
    });

    it("rejects another organization's id in the query string", async () => {
      const allowed = spec.allowedRoles[0]!;
      const response = await call(world.roleUsers[allowed], spec, 'acme', {
        query: `?organization_id=${world.bolt.id}`,
      });

      expect(response.statusCode).toBe(400);
    });

    it.skipIf(spec.method === 'GET')(
      "rejects another organization's id in the body",
      async () => {
        const allowed = spec.allowedRoles[0]!;
        const response = await call(world.roleUsers[allowed], spec, 'acme', {
          payload: { ...spec.payload, organization_id: world.bolt.id },
        });

        expect(response.statusCode).toBe(400);
      },
    );

    it('keeps a role per organization for a user in two of them', async () => {
      // dual is an owner in Acme and only a viewer in Bolt.
      expectRoleOutcome(
        await call('dual', spec, 'acme'),
        spec.allowedRoles.includes('owner'),
      );
      expectRoleOutcome(
        await call('dual', spec, 'bolt'),
        spec.allowedRoles.includes('viewer'),
      );
    });

    it("never returns one organization's data in another's response", async () => {
      for (const role of membershipRoles) {
        const response = await call(world.roleUsers[role], spec, 'acme');

        for (const marker of markersOf('bolt')) {
          expect(response.body).not.toContain(marker);
        }
      }

      for (const who of ['bob', 'dual']) {
        const response = await call(who, spec, 'bolt');

        for (const marker of markersOf('acme')) {
          expect(response.body).not.toContain(marker);
        }
      }
    });
  });

  describe('responses', () => {
    it('shows a member their organization and role', async () => {
      const response = await world.request('vic', {
        url: '/v1/orgs/acme',
      });

      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({
        organization: {
          id: world.acme.id,
          name: 'Acme',
          slug: 'acme',
          role: 'viewer',
        },
      });
    });

    it('lists the active members of this organization only, by name', async () => {
      const response = await world.request('ada', {
        url: '/v1/orgs/acme/members',
      });

      expect(response.statusCode).toBe(200);
      expect(
        (
          response.json() as { items: { email: string; role: string }[] }
        ).items.map((member) => [member.email, member.role]),
      ).toEqual([
        ['ada@example.com', 'owner'],
        ['con@example.com', 'contributor'],
        ['dual@example.com', 'owner'],
        ['oli@example.com', 'operator'],
        ['vic@example.com', 'viewer'],
      ]);
    });

    it('pages through the members, in order, without repeats or gaps', async () => {
      const seen: string[] = [];
      let cursor: string | null = null;
      let pages = 0;

      do {
        const response: TestResponse = await world.request('ada', {
          url: `/v1/orgs/acme/members?limit=2${cursor ? `&cursor=${cursor}` : ''}`,
        });
        const page = response.json() as {
          items: { email: string }[];
          nextCursor: string | null;
        };

        seen.push(...page.items.map((member) => member.email));
        cursor = page.nextCursor;
        pages += 1;
      } while (cursor);

      expect(pages).toBe(3);
      expect(seen).toEqual([
        'ada@example.com',
        'con@example.com',
        'dual@example.com',
        'oli@example.com',
        'vic@example.com',
      ]);
    });

    it('cannot be steered into another organization with a cursor', async () => {
      // A cursor only says where to resume. Bob's cursor from Bolt, used on
      // Acme, still lists Acme's members after that position and never Bolt's.
      const bolt = await world.request('bob', {
        url: '/v1/orgs/bolt/members?limit=1',
      });
      const boltPage = bolt.json() as { nextCursor: string | null };
      const response = await world.request('ada', {
        url: `/v1/orgs/acme/members?cursor=${boltPage.nextCursor ?? 'x'}`,
      });

      for (const marker of [world.bolt.id, world.user('bob').email]) {
        expect(response.body).not.toContain(marker);
      }
    });

    describe('initiatives', () => {
      const initiativesUrl = '/v1/orgs/acme/initiatives';

      function namesOf(response: { json(): unknown }): string[] {
        return (response.json() as { items: { name: string }[] }).items.map(
          (item) => item.name,
        );
      }

      it('creates an initiative that every role can list, in its organization only', async () => {
        const created = await world.request('oli', {
          method: 'POST',
          url: initiativesUrl,
          payload: {
            name: 'Shared roadmap',
            ownerUserId: world.user('con').id,
          },
        });

        expect(created.statusCode).toBe(201);

        const { initiative } = created.json() as {
          initiative: { id: string; ownerUserId: string };
        };

        expect(initiative.ownerUserId).toBe(world.user('con').id);

        for (const as of ['ada', 'oli', 'con', 'vic']) {
          const listed = await world.request(as, { url: initiativesUrl });

          expect(namesOf(listed)).toContain('Shared roadmap');
        }

        const bolt = await world.request('bob', {
          url: '/v1/orgs/bolt/initiatives',
        });

        expect(namesOf(bolt)).toContain('Bolt secret plan');
        expect(namesOf(bolt)).not.toContain('Shared roadmap');
        expect(namesOf(bolt)).not.toContain('Acme secret plan');
        expect(bolt.body).not.toContain(initiative.id);
      });

      it('records who created it as an activity event', async () => {
        const created = await world.request('oli', {
          method: 'POST',
          url: initiativesUrl,
          payload: { name: 'Audited' },
        });
        const { initiative } = created.json() as { initiative: { id: string } };
        const { rows } = await world.database.owner.pool.query<{
          type: string;
          actor: string;
        }>(
          `select e.type, m.user_id as actor
             from activity_events e join memberships m on m.id = e.actor_membership_id
            where e.organization_id = $1 and e.subject_id = $2`,
          [world.acme.id, initiative.id],
        );

        expect(rows).toEqual([
          { type: 'initiative.created', actor: world.user('oli').id },
        ]);
      });

      it('pages through initiatives in name order, with ties, without repeats or gaps', async () => {
        for (const name of ['page-b', 'page-a', 'page-c', 'page-b']) {
          await world.request('ada', {
            method: 'POST',
            url: initiativesUrl,
            payload: { name },
          });
        }

        const seen: { id: string; name: string }[] = [];
        let cursor: string | null = null;

        do {
          const response: TestResponse = await world.request('vic', {
            url: `${initiativesUrl}?limit=2${cursor ? `&cursor=${cursor}` : ''}`,
          });
          const page = response.json() as {
            items: { id: string; name: string }[];
            nextCursor: string | null;
          };

          seen.push(...page.items);
          cursor = page.nextCursor;
        } while (cursor);

        const pages = seen.filter((item) => item.name.startsWith('page-'));

        expect(pages.map((item) => item.name)).toEqual([
          'page-a',
          'page-b',
          'page-b',
          'page-c',
        ]);
        expect(new Set(seen.map((item) => item.id)).size).toBe(seen.length);
      });

      it('refuses what PostgreSQL cannot store with 400, never 500', async () => {
        const nulName = await world.request('ada', {
          method: 'POST',
          url: initiativesUrl,
          payload: { name: 'a\u0000b' },
        });
        const nulCursor = Buffer.from(
          JSON.stringify(['a\u0000b', world.acme.id]),
        ).toString('base64url');
        const initiativeCursor = await world.request('ada', {
          url: `${initiativesUrl}?cursor=${nulCursor}`,
        });
        const memberCursor = await world.request('ada', {
          url: `/v1/orgs/acme/members?cursor=${nulCursor}`,
        });
        const notAnId = Buffer.from(
          JSON.stringify(['a', 'not-an-id']),
        ).toString('base64url');
        const idCursor = await world.request('ada', {
          url: `${initiativesUrl}?cursor=${notAnId}`,
        });

        expect(nulName.statusCode).toBe(400);
        expect(initiativeCursor.statusCode).toBe(400);
        expect(memberCursor.statusCode).toBe(400);
        expect(idCursor.statusCode).toBe(400);
      });

      it('refuses an owner who is removed, or who belongs to another organization', async () => {
        for (const ownerUserId of [
          world.user('gone').id,
          world.user('bob').id,
        ]) {
          const response = await world.request('ada', {
            method: 'POST',
            url: initiativesUrl,
            payload: { name: 'Bad owner', ownerUserId },
          });

          expect(response.statusCode).toBe(400);
          expect(response.json()).toMatchObject({
            error: {
              fields: [{ path: 'ownerUserId', code: 'not_active_member' }],
            },
          });
        }
      });
    });

    it('rejects a malformed cursor and an out-of-range limit', async () => {
      const badCursor = await world.request('ada', {
        url: '/v1/orgs/acme/members?cursor=not-a-cursor',
      });
      const badLimit = await world.request('ada', {
        url: '/v1/orgs/acme/members?limit=1000',
      });

      expect(badCursor.statusCode).toBe(400);
      expect(badLimit.statusCode).toBe(400);
    });
  });
});
