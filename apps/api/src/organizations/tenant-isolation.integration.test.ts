import { membershipRoles, type MembershipRole } from '@relaygrid/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { encodeCursor } from '../http/pagination.js';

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
    url: '/v1/orgs/:orgSlug/former-members',
    allowedRoles: ['owner', 'operator'],
  },
  // Of someone else: what a member may do about themselves is tested apart.
  {
    method: 'GET',
    url: '/v1/orgs/:orgSlug/members/:userId',
    allowedRoles: ['owner', 'operator'],
  },
  {
    method: 'PATCH',
    url: '/v1/orgs/:orgSlug/members/:userId',
    allowedRoles: ['owner', 'operator'],
    payload: { role: 'viewer' },
  },
  {
    method: 'DELETE',
    url: '/v1/orgs/:orgSlug/members/:userId',
    allowedRoles: ['owner', 'operator'],
  },
  {
    method: 'GET',
    url: '/v1/orgs/:orgSlug/invitations',
    allowedRoles: ['owner', 'operator'],
  },
  {
    method: 'POST',
    url: '/v1/orgs/:orgSlug/invitations',
    allowedRoles: ['owner', 'operator'],
    payload: { email: ':newAddress', role: 'viewer' },
  },
  {
    method: 'DELETE',
    url: '/v1/orgs/:orgSlug/invitations/:invitationId',
    allowedRoles: ['owner', 'operator'],
  },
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
  {
    method: 'GET',
    url: '/v1/orgs/:orgSlug/next-actions',
    allowedRoles: membershipRoles,
  },
  {
    method: 'GET',
    url: '/v1/orgs/:orgSlug/activity',
    allowedRoles: ['owner', 'operator'],
  },
  {
    method: 'GET',
    url: '/v1/orgs/:orgSlug/notifications',
    allowedRoles: membershipRoles,
  },
  {
    method: 'POST',
    url: '/v1/orgs/:orgSlug/notifications/:notificationId/read',
    allowedRoles: membershipRoles,
  },
  {
    method: 'POST',
    url: '/v1/orgs/:orgSlug/notifications/read-all',
    allowedRoles: membershipRoles,
    payload: { upTo: ':notificationId' },
  },
  {
    method: 'GET',
    url: '/v1/orgs/:orgSlug/checkpoints/:checkpointId/attachments',
    allowedRoles: membershipRoles,
  },
  {
    method: 'POST',
    url: '/v1/orgs/:orgSlug/checkpoints/:checkpointId/attachments',
    // A contributor too, where they are assigned (`filesCheckpoint`).
    allowedRoles: ['owner', 'operator', 'contributor'],
    payload: {
      fileName: 'matrix.pdf',
      contentType: 'application/pdf',
      sizeBytes: 10,
    },
  },
  {
    method: 'POST',
    url: '/v1/orgs/:orgSlug/attachments/:attachmentId/complete',
    allowedRoles: ['owner', 'operator', 'contributor'],
  },
  {
    method: 'POST',
    url: '/v1/orgs/:orgSlug/attachments/:attachmentId/cancel',
    allowedRoles: ['owner', 'operator', 'contributor'],
  },
  {
    method: 'GET',
    url: '/v1/orgs/:orgSlug/attachments/:attachmentId/download',
    allowedRoles: membershipRoles,
  },
  {
    method: 'DELETE',
    url: '/v1/orgs/:orgSlug/attachments/:attachmentId',
    allowedRoles: ['owner', 'operator'],
  },
  {
    method: 'GET',
    url: '/v1/orgs/:orgSlug/changes',
    allowedRoles: membershipRoles,
  },
  {
    method: 'GET',
    url: '/v1/orgs/:orgSlug/notification-preferences',
    allowedRoles: membershipRoles,
  },
  {
    method: 'PATCH',
    url: '/v1/orgs/:orgSlug/notification-preferences',
    allowedRoles: membershipRoles,
    payload: { assigned: true },
  },
  {
    method: 'GET',
    url: '/v1/orgs/:orgSlug/initiatives/:initiativeId',
    allowedRoles: membershipRoles,
  },
  {
    method: 'GET',
    url: '/v1/orgs/:orgSlug/initiatives/:initiativeId/workstreams',
    allowedRoles: membershipRoles,
  },
  {
    method: 'POST',
    url: '/v1/orgs/:orgSlug/initiatives/:initiativeId/workstreams',
    allowedRoles: ['owner', 'operator'],
    payload: { name: 'Matrix workstream' },
  },
  {
    method: 'GET',
    url: '/v1/orgs/:orgSlug/initiatives/:initiativeId/workstreams/:workstreamId',
    allowedRoles: membershipRoles,
  },
  {
    method: 'PATCH',
    url: '/v1/orgs/:orgSlug/initiatives/:initiativeId/workstreams/:workstreamId',
    allowedRoles: ['owner', 'operator'],
    // Not a rename: the markers below look for the seeded names.
    payload: { ownerUserId: null },
  },
  {
    method: 'PATCH',
    url: '/v1/orgs/:orgSlug/initiatives/:initiativeId',
    allowedRoles: ['owner', 'operator'],
    // Not a rename: the markers below look for the seeded names.
    payload: { status: 'active' },
  },
  {
    method: 'GET',
    url: '/v1/orgs/:orgSlug/initiatives/:initiativeId/workstreams/:workstreamId/checkpoints',
    allowedRoles: membershipRoles,
  },
  {
    method: 'POST',
    url: '/v1/orgs/:orgSlug/initiatives/:initiativeId/workstreams/:workstreamId/checkpoints',
    allowedRoles: ['owner', 'operator'],
    payload: { title: 'Matrix checkpoint' },
  },
  {
    method: 'GET',
    url: '/v1/orgs/:orgSlug/checkpoints/:checkpointId',
    allowedRoles: membershipRoles,
  },
  {
    method: 'PATCH',
    url: '/v1/orgs/:orgSlug/checkpoints/:checkpointId',
    allowedRoles: ['owner', 'operator'],
    // Not a rename: the markers below look for the seeded titles.
    payload: { dueDate: null },
  },
  // The commands run in this order against the seeded checkpoint, which starts
  // as not started, so each one finds a status it applies to (and a repeat
  // by another role is a call that changes nothing).
  ...(['start', 'complete', 'reopen', 'cancel'] as const).map(
    (command): TenantRouteSpec => ({
      method: 'POST',
      url: `/v1/orgs/:orgSlug/checkpoints/:checkpointId/${command}`,
      allowedRoles: ['owner', 'operator'],
    }),
  ),
  {
    method: 'GET',
    url: '/v1/orgs/:orgSlug/checkpoints/:checkpointId/dependencies',
    allowedRoles: membershipRoles,
  },
  {
    method: 'POST',
    url: '/v1/orgs/:orgSlug/dependencies',
    allowedRoles: ['owner', 'operator'],
    // The harness swaps the placeholders for the seeded checkpoints.
    payload: {
      fromCheckpointId: ':blockerId',
      toCheckpointId: ':checkpointId',
    },
  },
  {
    method: 'DELETE',
    url: '/v1/orgs/:orgSlug/dependencies/:dependencyId',
    allowedRoles: ['owner', 'operator'],
  },
  ...['checkpoints/:checkpointId', 'initiatives/:initiativeId'].map(
    (parent): TenantRouteSpec => ({
      method: 'GET',
      url: `/v1/orgs/:orgSlug/${parent}/readiness`,
      allowedRoles: membershipRoles,
    }),
  ),
  {
    method: 'GET',
    url: '/v1/orgs/:orgSlug/initiatives/:initiativeId/map',
    allowedRoles: membershipRoles,
  },
  {
    method: 'GET',
    url: '/v1/orgs/:orgSlug/readiness-checks/:checkId/reviews',
    allowedRoles: membershipRoles,
  },
  // The readiness checks and decisions (RG-007). Each command list is in an
  // order in which every command applies to what the one before it left.
  ...(
    [
      {
        parent: 'checkpoints/:checkpointId',
        collection: 'readiness-checks',
        id: ':checkId',
        unchanged: { ownerUserId: null },
        commands: ['pass', 'fail', 'reset'],
      },
      {
        parent: 'initiatives/:initiativeId',
        collection: 'decisions',
        id: ':decisionId',
        unchanged: { dueDate: null },
        commands: ['decide', 'reopen', 'cancel'],
      },
    ] as const
  ).flatMap(
    ({ parent, collection, id, unchanged, commands }): TenantRouteSpec[] => {
      const all = `/v1/orgs/:orgSlug/${parent}/${collection}`;
      const one = `/v1/orgs/:orgSlug/${collection}/${id}`;
      const writers = ['owner', 'operator'] as const;

      return [
        { method: 'GET', url: all, allowedRoles: membershipRoles },
        {
          method: 'POST',
          url: all,
          allowedRoles: writers,
          payload: { title: 'Matrix record' },
        },
        { method: 'GET', url: one, allowedRoles: membershipRoles },
        {
          method: 'PATCH',
          url: one,
          allowedRoles: writers,
          payload: unchanged,
        },
        { method: 'DELETE', url: one, allowedRoles: writers },
        ...commands.map((command): TenantRouteSpec => ({
          method: 'POST',
          url: `${one}/${command}`,
          // A contributor may also pass or fail a check they own; the seeded
          // one has no owner, so here they are refused like a viewer.
          allowedRoles: writers,
          ...(command === 'pass' || command === 'fail'
            ? { payload: { testedVersion: 'matrix' } }
            : {}),
        })),
      ];
    },
  ),
];

describe('tenant isolation (real database, real routes)', () => {
  let world: TenantWorld;
  /** The id of the initiative each organization was seeded with. */
  const seeded: Record<'acme' | 'bolt', string> = { acme: '', bolt: '' };
  /** The id of the workstream each organization's seeded initiative holds. */
  const seededWorkstream: Record<'acme' | 'bolt', string> = {
    acme: '',
    bolt: '',
  };

  /** A second checkpoint there, which blocks the first. */
  const seededBlocker: Record<'acme' | 'bolt', string> = {
    acme: '',
    bolt: '',
  };
  /** The id of the checkpoint each organization's seeded workstream holds. */
  const seededCheckpoint: Record<'acme' | 'bolt', string> = {
    acme: '',
    bolt: '',
  };

  const seededCheck: Record<'acme' | 'bolt', string> = { acme: '', bolt: '' };
  const seededDecision: Record<'acme' | 'bolt', string> = {
    acme: '',
    bolt: '',
  };

  /** A check on the seeded checkpoint, or a decision of the seeded initiative. */
  async function addRecord(
    slug: 'acme' | 'bolt',
    collection: 'readiness-checks' | 'decisions',
  ): Promise<string> {
    const check = collection === 'readiness-checks';
    const name = slug === 'acme' ? 'Acme' : 'Bolt';
    const parent = check
      ? `checkpoints/${seededCheckpoint[slug]}`
      : `initiatives/${seeded[slug]}`;
    const response = await world.request(slug === 'acme' ? 'ada' : 'bob', {
      method: 'POST',
      url: `/v1/orgs/${slug}/${parent}/${collection}`,
      payload: {
        title: `${name} secret ${check ? 'check' : 'decision'}`,
        ownerUserId: world.user(slug === 'acme' ? 'oli' : 'bob').id,
      },
    });

    expect(response.statusCode).toBe(201);
    const body = response.json() as {
      readinessCheck?: { id: string };
      decision?: { id: string };
    };

    return (body.readinessCheck ?? body.decision)!.id;
  }

  /** A checkpoint of its own for files, assigned to the contributor. */
  async function filesCheckpoint(slug: 'acme' | 'bolt'): Promise<string> {
    const response = await world.request(slug === 'acme' ? 'ada' : 'bob', {
      method: 'POST',
      url: `/v1/orgs/${slug}/initiatives/${seeded[slug]}/workstreams/${seededWorkstream[slug]}/checkpoints`,
      payload: {
        title: 'Files',
        assigneeUserIds: [world.user(slug === 'acme' ? 'con' : 'bob').id],
      },
    });

    expect(response.statusCode).toBe(201);

    return (response.json() as { checkpoint: { id: string } }).checkpoint.id;
  }

  /** A file there, started by the caller if they may, confirmed if asked. */
  let addresses = 0;

  /** An address nobody has been invited to, with no email counted yet. */
  async function newAddress(): Promise<string> {
    // The matrix sends far more than the 20 a day one person may.
    await world.database.owner.pool.query('delete from invitation_emails');
    addresses += 1;

    return `invitee-${addresses}@example.net`;
  }

  async function addInvitation(
    slug: 'acme' | 'bolt',
    email?: string,
  ): Promise<string> {
    const sent = await world.request(slug === 'acme' ? 'ada' : 'bob', {
      method: 'POST',
      url: `/v1/orgs/${slug}/invitations`,
      payload: { email: email ?? (await newAddress()), role: 'viewer' },
    });

    expect(sent.statusCode).toBe(201);

    return (sent.json() as { invitation: { id: string } }).invitation.id;
  }

  /** A contributor nobody else uses, to read, change, or remove. */
  async function addPerson(slug: 'acme' | 'bolt'): Promise<string> {
    addresses += 1;
    const { rows } = await world.database.owner.pool.query(
      `with person as (
         insert into users (email, name) values ($2, 'Temporary') returning id
       )
       insert into memberships (organization_id, user_id, role)
       select $1, id, 'contributor' from person returning user_id`,
      [world[slug].id, `temporary-${addresses}@example.net`],
    );

    return (rows[0] as { user_id: string }).user_id;
  }

  /** So that the member list holds only the world's own members again. */
  async function retire(userId: string): Promise<void> {
    await world.database.owner.pool.query(
      'update memberships set removed_at = now() where user_id = $1',
      [userId],
    );
  }

  async function addFile(
    slug: 'acme' | 'bolt',
    as: string | null,
    confirm: boolean,
  ): Promise<string> {
    const may = [
      world.roleUsers.owner,
      world.roleUsers.operator,
      world.roleUsers.contributor,
    ];
    const writer = slug === 'bolt' ? 'bob' : 'ada';
    // `dual` owns Acme, and only its owners there confirm their own uploads.
    const own =
      as !== null &&
      (slug === 'acme' ? [...may, 'dual'] : ['bob']).includes(as);
    const who = own ? as : writer;
    const name = slug === 'acme' ? 'Acme' : 'Bolt';
    const started = await world.request(who, {
      method: 'POST',
      url: `/v1/orgs/${slug}/checkpoints/${await filesCheckpoint(slug)}/attachments`,
      payload: {
        fileName: `${name} secret file.pdf`,
        contentType: 'application/pdf',
        sizeBytes: 10,
      },
    });

    expect(started.statusCode).toBe(201);
    const { attachmentId } = started.json() as { attachmentId: string };

    if (confirm) {
      const done = await world.request(who, {
        method: 'POST',
        url: `/v1/orgs/${slug}/attachments/${attachmentId}/complete`,
        payload: {},
      });

      expect(done.statusCode).toBe(200);
    }

    return attachmentId;
  }

  beforeAll(async () => {
    world = await createTenantWorld();

    // Each organization holds an initiative that the other must never see.
    for (const [as, slug, name] of [
      ['ada', 'acme', 'Acme secret plan'],
      ['bob', 'bolt', 'Bolt secret plan'],
    ] as const) {
      const response = await world.request(as, {
        method: 'POST',
        url: `/v1/orgs/${slug}/initiatives`,
        payload: { name },
      });

      expect(response.statusCode).toBe(201);
      seeded[slug] = (
        response.json() as { initiative: { id: string } }
      ).initiative.id;

      const workstream = await world.request(as, {
        method: 'POST',
        url: `/v1/orgs/${slug}/initiatives/${seeded[slug]}/workstreams`,
        payload: {
          name: `${slug === 'acme' ? 'Acme' : 'Bolt'} secret workstream`,
        },
      });

      expect(workstream.statusCode).toBe(201);
      seededWorkstream[slug] = (
        workstream.json() as { workstream: { id: string } }
      ).workstream.id;

      const checkpoint = await world.request(as, {
        method: 'POST',
        url: `/v1/orgs/${slug}/initiatives/${seeded[slug]}/workstreams/${seededWorkstream[slug]}/checkpoints`,
        payload: {
          title: `${slug === 'acme' ? 'Acme' : 'Bolt'} secret checkpoint`,
          assigneeUserIds: [world.user(slug === 'acme' ? 'oli' : 'bob').id],
        },
      });

      expect(checkpoint.statusCode).toBe(201);
      seededCheckpoint[slug] = (
        checkpoint.json() as { checkpoint: { id: string } }
      ).checkpoint.id;

      const blocker = await world.request(as, {
        method: 'POST',
        url: `/v1/orgs/${slug}/initiatives/${seeded[slug]}/workstreams/${seededWorkstream[slug]}/checkpoints`,
        payload: {
          title: `${slug === 'acme' ? 'Acme' : 'Bolt'} secret blocker`,
        },
      });

      expect(blocker.statusCode).toBe(201);
      seededBlocker[slug] = (
        blocker.json() as { checkpoint: { id: string } }
      ).checkpoint.id;

      seededCheck[slug] = await addRecord(slug, 'readiness-checks');
      seededDecision[slug] = await addRecord(slug, 'decisions');
      await addInvitation(slug, `${slug}-secret-invitee@example.net`);
    }
  });

  afterAll(async () => {
    await world?.close();
  });

  /**
   * The seeded edge of an organization, put there (by its owner) or taken
   * away, so that each call that adds or removes one can succeed.
   */
  async function setEdge(
    slug: 'acme' | 'bolt',
    present: boolean,
  ): Promise<string> {
    const as = slug === 'acme' ? 'ada' : 'bob';
    const listed = await world.request(as, {
      url: `/v1/orgs/${slug}/checkpoints/${seededCheckpoint[slug]}/dependencies`,
    });
    const [found] = (listed.json() as { items: { id: string }[] }).items;

    if (found && !present) {
      await world.request(as, {
        method: 'DELETE',
        url: `/v1/orgs/${slug}/dependencies/${found.id}`,
      });
    }

    if (found || !present) {
      return found?.id ?? '';
    }

    const added = await world.request(as, {
      method: 'POST',
      url: `/v1/orgs/${slug}/dependencies`,
      payload: {
        fromCheckpointId: seededBlocker[slug],
        toCheckpointId: seededCheckpoint[slug],
      },
    });

    expect(added.statusCode).toBe(201);

    return (added.json() as { dependency: { id: string } }).dependency.id;
  }

  /** A notification of the caller's own, or of the first member's. */
  async function addNotification(
    slug: 'acme' | 'bolt',
    as: string | null,
  ): Promise<string> {
    const userId = world.user(as ?? 'ada').id;
    const { rows } = await world.database.owner.pool.query(
      `insert into notification_deliveries (organization_id, membership_id,
         outbox_event_id, channel, event_type, reason, subject_type, subject_id)
       select organization_id, id, nextval('outbox_events_id_seq'), 'in_app',
         'checkpoint.updated', 'assigned', 'checkpoint', $3
       from memberships where organization_id = $1 and user_id in ($2, $4)
       order by user_id = $2 desc limit 1
       returning id`,
      [
        world[slug].id,
        userId,
        seededCheckpoint[slug],
        world.user(slug === 'acme' ? 'ada' : 'bob').id,
      ],
    );

    return (rows[0] as { id: string }).id;
  }

  async function call(
    as: string | null,
    spec: TenantRouteSpec,
    slug: string,
    extra: { query?: string; payload?: Record<string, unknown> } = {},
  ) {
    // Each organization is asked for its own initiative; a slug that is no
    // organization gets Acme's id, which it must not be able to use.
    const initiativeId = slug === 'bolt' ? seeded.bolt : seeded.acme;
    const workstreamId =
      slug === 'bolt' ? seededWorkstream.bolt : seededWorkstream.acme;
    const checkpointId =
      slug === 'bolt' ? seededCheckpoint.bolt : seededCheckpoint.acme;
    const organization = slug === 'bolt' ? 'bolt' : 'acme';
    let dependencyId = '';

    if (spec.url.includes('dependencies')) {
      dependencyId = await setEdge(organization, spec.method !== 'POST');
    }

    // A delete needs a record of its own each time.
    const remove = spec.method === 'DELETE';
    const checkId =
      remove && spec.url.includes(':checkId')
        ? await addRecord(organization, 'readiness-checks')
        : seededCheck[organization];
    const decisionId =
      remove && spec.url.includes(':decisionId')
        ? await addRecord(organization, 'decisions')
        : seededDecision[organization];

    const wantsNotification =
      spec.url.includes(':notificationId') ||
      Object.values(spec.payload ?? {}).includes(':notificationId');
    const notificationId = wantsNotification
      ? await addNotification(organization, as)
      : '';

    const email = Object.values(spec.payload ?? {}).includes(':newAddress')
      ? await newAddress()
      : '';
    const userId = spec.url.includes(':userId')
      ? await addPerson(organization)
      : '';
    const invitationId = spec.url.includes(':invitationId')
      ? await addInvitation(organization)
      : '';
    const payload = Object.fromEntries(
      Object.entries(extra.payload ?? spec.payload ?? {}).map(
        ([key, value]) => [
          key,
          value === ':blockerId'
            ? seededBlocker[organization]
            : value === ':checkpointId'
              ? checkpointId
              : value === ':notificationId'
                ? notificationId
                : value === ':newAddress'
                  ? email
                  : value,
        ],
      ),
    );

    const attachmentId = spec.url.includes(':attachmentId')
      ? await addFile(organization, as, !/\/(complete|cancel)$/.test(spec.url))
      : '';
    const targetCheckpoint =
      spec.method === 'POST' && spec.url.endsWith('/attachments')
        ? await filesCheckpoint(organization)
        : checkpointId;

    const response = await world.request(as, {
      method: spec.method,
      url: `${spec.url
        .replace(':orgSlug', slug)
        .replace(':initiativeId', initiativeId)
        .replace(':workstreamId', workstreamId)
        .replace(':checkpointId', targetCheckpoint)
        .replace(':attachmentId', attachmentId)
        .replace(':invitationId', invitationId)
        .replace(':userId', userId)
        .replace(':dependencyId', dependencyId)
        .replace(':checkId', checkId)
        .replace(':decisionId', decisionId)
        .replace(':notificationId', notificationId)}${extra.query ?? ''}`,
      ...(spec.method === 'GET' ? {} : { payload }),
    });

    if (userId) await retire(userId);

    return response;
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
          'Acme secret workstream',
          'Acme secret checkpoint',
          'Acme secret blocker',
          'Acme secret check',
          'Acme secret decision',
          'Acme secret file',
          'acme-secret-invitee',
          // The assignee of the seeded checkpoint.
          world.user('oli').id,
        ]
      : [
          world.bolt.id,
          world.user('bob').email,
          world.user('bob').id,
          'Bolt secret plan',
          'Bolt secret workstream',
          'Bolt secret checkpoint',
          'Bolt secret blocker',
          'Bolt secret check',
          'Bolt secret decision',
          'Bolt secret file',
          'bolt-secret-invitee',
        ];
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

    it('answers 404, not an error, for a slug with a NUL byte', async () => {
      const response = await world.request('ada', {
        url: '/v1/orgs/ac%00me/members',
      });

      expect(response.statusCode).toBe(404);
      expect(response.headers['x-content-type-options']).toBe('nosniff');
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

      it('hides who owns an initiative from contributors and viewers, unless it is themselves', async () => {
        const make = async (name: string, ownerUserId?: string) => {
          const response = await world.request('ada', {
            method: 'POST',
            url: initiativesUrl,
            payload: ownerUserId ? { name, ownerUserId } : { name },
          });

          return (response.json() as { initiative: { id: string } }).initiative
            .id;
        };
        const ids = {
          con: await make('Privacy owned by con', world.user('con').id),
          oli: await make('Privacy owned by oli', world.user('oli').id),
          nobody: await make('Privacy owned by nobody'),
        };

        interface Row {
          id: string;
          ownerUserId: string | null;
        }
        const ownersSeenBy = async (as: string) => {
          const listed = await world.request(as, {
            url: `${initiativesUrl}?limit=100`,
          });
          const rows = (listed.json() as { items: Row[] }).items;
          const one = async (id: string) => {
            const response = await world.request(as, {
              url: `${initiativesUrl}/${id}`,
            });

            return {
              listed: rows.find((row) => row.id === id)?.ownerUserId,
              one: (response.json() as { initiative: Row }).initiative
                .ownerUserId,
              body: response.body + listed.body,
            };
          };

          return {
            con: await one(ids.con),
            oli: await one(ids.oli),
            nobody: await one(ids.nobody),
          };
        };

        for (const as of ['ada', 'oli']) {
          const seen = await ownersSeenBy(as);

          expect([seen.con.listed, seen.con.one]).toEqual([
            world.user('con').id,
            world.user('con').id,
          ]);
          expect([seen.oli.listed, seen.oli.one]).toEqual([
            world.user('oli').id,
            world.user('oli').id,
          ]);
          expect([seen.nobody.listed, seen.nobody.one]).toEqual([null, null]);
        }

        const contributor = await ownersSeenBy('con');

        expect([contributor.con.listed, contributor.con.one]).toEqual([
          world.user('con').id,
          world.user('con').id,
        ]);
        expect([contributor.oli.listed, contributor.oli.one]).toEqual([
          null,
          null,
        ]);
        expect(contributor.oli.body).not.toContain(world.user('oli').id);

        const viewer = await ownersSeenBy('vic');

        for (const row of [viewer.con, viewer.oli, viewer.nobody]) {
          expect([row.listed, row.one]).toEqual([null, null]);
        }

        for (const id of [world.user('con').id, world.user('oli').id]) {
          expect(viewer.con.body + viewer.oli.body).not.toContain(id);
        }
      });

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

    describe('one initiative', () => {
      const oneUrl = (slug: 'acme' | 'bolt', id: string) =>
        `/v1/orgs/${slug}/initiatives/${id}`;

      async function createAs(as: string, payload: Record<string, unknown>) {
        const response = await world.request(as, {
          method: 'POST',
          url: '/v1/orgs/acme/initiatives',
          payload,
        });

        expect(response.statusCode).toBe(201);

        return (response.json() as { initiative: { id: string } }).initiative
          .id;
      }

      async function activityOf(id: string) {
        const { rows } = await world.database.owner.pool.query<{
          type: string;
          actor: string;
          payload: unknown;
        }>(
          `select e.type, m.user_id as actor, e.payload
             from activity_events e join memberships m on m.id = e.actor_membership_id
            where e.organization_id = $1 and e.subject_id = $2
            order by e.created_at, e.id`,
          [world.acme.id, id],
        );

        return rows;
      }

      it('lets every role read one, and nobody read another organizations', async () => {
        for (const as of ['ada', 'oli', 'con', 'vic']) {
          const response = await world.request(as, {
            url: oneUrl('acme', seeded.acme),
          });

          expect(response.statusCode).toBe(200);
          expect(response.json()).toMatchObject({
            initiative: { id: seeded.acme, name: 'Acme secret plan' },
          });
        }

        // Bolt's id under Acme's slug is as unknown as an id that never was.
        const foreign = await world.request('ada', {
          url: oneUrl('acme', seeded.bolt),
        });
        const never = await world.request('ada', {
          url: oneUrl('acme', '99999999-9999-4999-8999-999999999999'),
        });

        expect(foreign.statusCode).toBe(404);
        expect(never.statusCode).toBe(404);
        expect(withoutCorrelationId(foreign)).toEqual(
          withoutCorrelationId(never),
        );
        expect(foreign.body).not.toContain('Bolt secret plan');
      });

      it('answers 404, not an error, for an id that is not an id', async () => {
        for (const id of ['not-an-id', '12345', 'x%00y']) {
          for (const method of ['GET', 'PATCH'] as const) {
            const response = await world.request('ada', {
              method,
              url: oneUrl('acme', id),
              ...(method === 'PATCH' ? { payload: { name: 'x' } } : {}),
            });

            expect(response.statusCode, `${method} ${id}`).toBe(404);
          }
        }
      });

      it('changes it, shows the new values, and records who changed what', async () => {
        const id = await createAs('ada', {
          name: 'Before',
          startDate: '2026-01-05',
          dueDate: '2026-03-01',
          ownerUserId: world.user('con').id,
        });
        const response = await world.request('oli', {
          method: 'PATCH',
          url: oneUrl('acme', id),
          payload: {
            name: 'After',
            status: 'active',
            dueDate: null,
            ownerUserId: world.user('vic').id,
          },
        });

        expect(response.statusCode).toBe(200);
        expect(response.json()).toMatchObject({
          initiative: {
            id,
            name: 'After',
            status: 'active',
            startDate: '2026-01-05',
            dueDate: null,
            ownerUserId: world.user('vic').id,
          },
        });

        // Every member sees the change, from the stored row.
        const read = await world.request('vic', { url: oneUrl('acme', id) });

        expect(read.json()).toEqual(response.json());

        expect(await activityOf(id)).toEqual([
          {
            type: 'initiative.created',
            actor: world.user('ada').id,
            payload: expect.anything(),
          },
          {
            type: 'initiative.updated',
            actor: world.user('oli').id,
            payload: {
              changes: {
                name: { from: 'Before', to: 'After' },
                status: { from: 'planned', to: 'active' },
                dueDate: { from: '2026-03-01', to: null },
                ownerUserId: {
                  from: world.user('con').id,
                  to: world.user('vic').id,
                },
              },
            },
          },
        ]);
      });

      it('records nothing when the values sent are the ones stored', async () => {
        const id = await createAs('ada', { name: 'Same', status: 'active' });
        const before = await world.request('ada', { url: oneUrl('acme', id) });
        const response = await world.request('ada', {
          method: 'PATCH',
          url: oneUrl('acme', id),
          payload: { name: 'Same', status: 'active', dueDate: null },
        });

        expect(response.statusCode).toBe(200);
        expect(response.json()).toEqual(before.json());
        expect(await activityOf(id)).toHaveLength(1);
      });

      it("cannot change another organization's initiative, and leaves it as it was", async () => {
        const before = await world.request('bob', {
          url: oneUrl('bolt', seeded.bolt),
        });
        const foreign = await world.request('ada', {
          method: 'PATCH',
          url: oneUrl('acme', seeded.bolt),
          payload: { name: 'Hijacked', status: 'completed' },
        });
        const never = await world.request('ada', {
          method: 'PATCH',
          url: oneUrl('acme', '99999999-9999-4999-8999-999999999999'),
          payload: { name: 'Hijacked', status: 'completed' },
        });

        expect(foreign.statusCode).toBe(404);
        expect(withoutCorrelationId(foreign)).toEqual(
          withoutCorrelationId(never),
        );
        expect(
          (await world.request('bob', { url: oneUrl('bolt', seeded.bolt) }))
            .body,
        ).toBe(before.body);
      });

      it('refuses an owner who is removed or in another organization, and a due date before the stored start', async () => {
        const id = await createAs('ada', {
          name: 'Strict',
          startDate: '2026-05-10',
        });
        const before = await world.request('ada', { url: oneUrl('acme', id) });

        for (const [payload, field] of [
          [{ ownerUserId: world.user('gone').id }, 'ownerUserId'],
          [{ ownerUserId: world.user('bob').id }, 'ownerUserId'],
          [{ dueDate: '2026-05-09' }, 'dueDate'],
        ] as const) {
          const response = await world.request('ada', {
            method: 'PATCH',
            url: oneUrl('acme', id),
            payload,
          });

          expect(response.statusCode).toBe(400);
          expect(response.json()).toMatchObject({
            error: { fields: [{ path: field }] },
          });
        }

        expect(
          (await world.request('ada', { url: oneUrl('acme', id) })).body,
        ).toBe(before.body);
        expect(await activityOf(id)).toHaveLength(1);
      });

      it('refuses an empty body and a null name', async () => {
        for (const payload of [{}, { name: null }, { status: null }]) {
          const response = await world.request('ada', {
            method: 'PATCH',
            url: oneUrl('acme', seeded.acme),
            payload,
          });

          expect(response.statusCode).toBe(400);
        }
      });
    });

    describe('workstreams', () => {
      const urlOf = (slug: 'acme' | 'bolt', initiativeId: string) =>
        `/v1/orgs/${slug}/initiatives/${initiativeId}/workstreams`;
      const neverExisted = '99999999-9999-4999-8999-999999999999';

      interface Row {
        id: string;
        initiativeId: string;
        name: string;
        ownerUserId: string | null;
      }

      const listAs = async (as: string, query = '') => {
        const response = await world.request(as, {
          url: `${urlOf('acme', seeded.acme)}?limit=100${query}`,
        });

        return {
          response,
          rows: (response.json() as { items: Row[] }).items,
        };
      };

      async function createAs(as: string, payload: Record<string, unknown>) {
        const response = await world.request(as, {
          method: 'POST',
          url: urlOf('acme', seeded.acme),
          payload,
        });

        expect(response.statusCode).toBe(201);

        return (response.json() as { workstream: Row }).workstream;
      }

      async function countNamed(name: string): Promise<number> {
        const { rows } = await world.database.owner.pool.query<{
          count: string;
        }>('select count(*) from workstreams where name = $1', [name]);

        return Number(rows[0]!.count);
      }

      const oneOf = (slug: 'acme' | 'bolt', initiativeId: string, id: string) =>
        `${urlOf(slug, initiativeId)}/${id}`;

      it('shows one workstream to every role, hiding its owner from contributors and viewers unless it is theirs', async () => {
        const mine = await createAs('ada', {
          name: 'One owned by con',
          ownerUserId: world.user('con').id,
        });
        const theirs = await createAs('ada', {
          name: 'One owned by oli',
          ownerUserId: world.user('oli').id,
        });
        const ownerSeenBy = async (as: string, id: string) => {
          const response = await world.request(as, {
            url: oneOf('acme', seeded.acme, id),
          });

          expect(response.statusCode).toBe(200);

          return {
            owner: (response.json() as { workstream: Row }).workstream
              .ownerUserId,
            body: response.body,
          };
        };

        for (const as of ['ada', 'oli']) {
          expect((await ownerSeenBy(as, theirs.id)).owner).toBe(
            world.user('oli').id,
          );
        }

        expect((await ownerSeenBy('con', mine.id)).owner).toBe(
          world.user('con').id,
        );

        for (const as of ['con', 'vic']) {
          const seen = await ownerSeenBy(as, theirs.id);

          expect(seen.owner).toBeNull();
          expect(seen.body).not.toContain(world.user('oli').id);
        }

        expect((await ownerSeenBy('vic', mine.id)).owner).toBeNull();
      });

      it('changes a workstream, records who did it, and shows the change to every role', async () => {
        const made = await createAs('ada', { name: 'Change me' });
        const response = await world.request('oli', {
          method: 'PATCH',
          url: oneOf('acme', seeded.acme, made.id),
          payload: { name: 'Changed', ownerUserId: world.user('con').id },
        });

        expect(response.statusCode).toBe(200);
        expect(
          (response.json() as { workstream: Row }).workstream,
        ).toMatchObject({
          id: made.id,
          initiativeId: seeded.acme,
          name: 'Changed',
          ownerUserId: world.user('con').id,
        });

        const { rows: events } = await world.database.owner.pool.query<{
          actor: string;
          payload: unknown;
        }>(
          `select m.user_id as actor, e.payload
             from activity_events e join memberships m on m.id = e.actor_membership_id
            where e.organization_id = $1 and e.subject_id = $2 and e.type = 'workstream.updated'`,
          [world.acme.id, made.id],
        );

        expect(events).toEqual([
          {
            actor: world.user('oli').id,
            payload: {
              changes: {
                name: { from: 'Change me', to: 'Changed' },
                ownerUserId: { from: null, to: world.user('con').id },
              },
            },
          },
        ]);

        for (const as of ['ada', 'oli', 'con', 'vic']) {
          const read = await world.request(as, {
            url: oneOf('acme', seeded.acme, made.id),
          });

          expect((read.json() as { workstream: Row }).workstream.name).toBe(
            'Changed',
          );
        }

        // A change the contributor owns shows their own id and nothing else.
        const asCon = await world.request('con', {
          url: oneOf('acme', seeded.acme, made.id),
        });

        expect(
          (asCon.json() as { workstream: Row }).workstream.ownerUserId,
        ).toBe(world.user('con').id);
      });

      it('writes nothing when nothing would change', async () => {
        const made = await createAs('ada', {
          name: 'Stays as it is',
          ownerUserId: world.user('oli').id,
        });
        const count = async () =>
          (
            await world.database.owner.pool.query<{ count: string }>(
              'select count(*) from activity_events where subject_id = $1',
              [made.id],
            )
          ).rows[0]!.count;
        const before = await count();
        const response = await world.request('ada', {
          method: 'PATCH',
          url: oneOf('acme', seeded.acme, made.id),
          payload: {
            name: 'Stays as it is',
            ownerUserId: world.user('oli').id,
          },
        });

        expect(response.statusCode).toBe(200);
        expect(await count()).toBe(before);
      });

      it("answers 404 for another organization's workstream, for one under another initiative, and for one that never existed, and changes nothing", async () => {
        const nameOf = async (id: string) =>
          (
            await world.database.owner.pool.query<{ name: string }>(
              'select name from workstreams where id = $1',
              [id],
            )
          ).rows[0]!.name;
        const second = (
          await world.request('ada', {
            method: 'POST',
            url: '/v1/orgs/acme/initiatives',
            payload: { name: 'Initiative for the wrong path' },
          })
        ).json() as { initiative: { id: string } };
        const never = await world.request('ada', {
          url: oneOf('acme', seeded.acme, neverExisted),
        });

        for (const [initiativeId, id] of [
          [seeded.bolt, seededWorkstream.bolt],
          [seeded.acme, seededWorkstream.bolt],
          [second.initiative.id, seededWorkstream.acme],
          [seeded.acme, neverExisted],
        ] as const) {
          const read = await world.request('ada', {
            url: oneOf('acme', initiativeId, id),
          });
          const patch = await world.request('ada', {
            method: 'PATCH',
            url: oneOf('acme', initiativeId, id),
            payload: { name: 'Hijacked' },
          });

          expect(read.statusCode).toBe(404);
          expect(patch.statusCode).toBe(404);
          expect(read.body).not.toContain('Bolt secret workstream');
        }

        const foreign = await world.request('ada', {
          url: oneOf('acme', seeded.bolt, seededWorkstream.bolt),
        });

        expect(withoutCorrelationId(foreign)).toEqual(
          withoutCorrelationId(never),
        );
        expect(await nameOf(seededWorkstream.bolt)).toBe(
          'Bolt secret workstream',
        );
        expect(await nameOf(seededWorkstream.acme)).toBe(
          'Acme secret workstream',
        );

        // An id that is no id is a 404 before the body is looked at.
        for (const path of [
          oneOf('acme', 'not-an-id', seededWorkstream.acme),
          oneOf('acme', seeded.acme, 'not-an-id'),
        ]) {
          const unreadBody = await world.request('ada', {
            method: 'PATCH',
            url: path,
            payload: {},
          });

          expect(unreadBody.statusCode).toBe(404);
        }
      });

      it('refuses an owner who is removed, or who belongs to another organization, when changing one', async () => {
        const made = await createAs('ada', { name: 'Owner stays' });

        for (const ownerUserId of [
          world.user('gone').id,
          world.user('bob').id,
        ]) {
          const response = await world.request('ada', {
            method: 'PATCH',
            url: oneOf('acme', seeded.acme, made.id),
            payload: { name: 'Not applied', ownerUserId },
          });

          expect(response.statusCode).toBe(400);
          expect(response.json()).toMatchObject({
            error: {
              fields: [{ path: 'ownerUserId', code: 'not_active_member' }],
            },
          });
        }

        expect(await countNamed('Not applied')).toBe(0);
        expect(await countNamed('Owner stays')).toBe(1);
      });

      it('creates a workstream in the initiative, records who did it, and lists it to every role', async () => {
        const created = await createAs('oli', {
          name: 'Dock scheduling',
          ownerUserId: world.user('con').id,
        });

        expect(created).toMatchObject({
          initiativeId: seeded.acme,
          name: 'Dock scheduling',
          ownerUserId: world.user('con').id,
        });

        const { rows: events } = await world.database.owner.pool.query<{
          type: string;
          actor: string;
          payload: unknown;
        }>(
          `select e.type, m.user_id as actor, e.payload
             from activity_events e join memberships m on m.id = e.actor_membership_id
            where e.organization_id = $1 and e.subject_id = $2`,
          [world.acme.id, created.id],
        );

        expect(events).toEqual([
          {
            type: 'workstream.created',
            actor: world.user('oli').id,
            payload: {
              name: 'Dock scheduling',
              initiativeId: seeded.acme,
              ownerUserId: world.user('con').id,
            },
          },
        ]);

        for (const as of ['ada', 'oli', 'con', 'vic']) {
          expect((await listAs(as)).rows.map((row) => row.name)).toContain(
            'Dock scheduling',
          );
        }

        const bolt = await world.request('bob', {
          url: urlOf('bolt', seeded.bolt),
        });

        expect(bolt.body).not.toContain('Dock scheduling');
      });

      it('hides who owns a workstream from contributors and viewers, unless it is themselves', async () => {
        const made = {
          con: await createAs('ada', {
            name: 'Privacy ws con',
            ownerUserId: world.user('con').id,
          }),
          oli: await createAs('ada', {
            name: 'Privacy ws oli',
            ownerUserId: world.user('oli').id,
          }),
          nobody: await createAs('ada', { name: 'Privacy ws nobody' }),
        };
        const ownersSeenBy = async (as: string) => {
          const { response, rows } = await listAs(as);
          const owner = (id: string) =>
            rows.find((row) => row.id === id)?.ownerUserId;

          return {
            con: owner(made.con.id),
            oli: owner(made.oli.id),
            nobody: owner(made.nobody.id),
            body: response.body,
          };
        };

        for (const as of ['ada', 'oli']) {
          const seen = await ownersSeenBy(as);

          expect([seen.con, seen.oli, seen.nobody]).toEqual([
            world.user('con').id,
            world.user('oli').id,
            null,
          ]);
        }

        const contributor = await ownersSeenBy('con');

        expect([contributor.con, contributor.oli, contributor.nobody]).toEqual([
          world.user('con').id,
          null,
          null,
        ]);
        expect(contributor.body).not.toContain(world.user('oli').id);

        const viewer = await ownersSeenBy('vic');

        expect([viewer.con, viewer.oli, viewer.nobody]).toEqual([
          null,
          null,
          null,
        ]);
        expect(viewer.body).not.toContain(world.user('con').id);
        expect(viewer.body).not.toContain(world.user('oli').id);
      });

      it('pages through one initiative, in name order, without repeats or gaps', async () => {
        const second = (
          await world.request('ada', {
            method: 'POST',
            url: '/v1/orgs/acme/initiatives',
            payload: { name: 'Second initiative' },
          })
        ).json() as { initiative: { id: string } };

        for (const name of ['page-b', 'page-a', 'page-c', 'page-b']) {
          await createAs('ada', { name });
        }

        await world.request('ada', {
          method: 'POST',
          url: urlOf('acme', second.initiative.id),
          payload: { name: 'page-elsewhere' },
        });

        const seen: Row[] = [];
        let cursor: string | null = null;

        do {
          const response: TestResponse = await world.request('vic', {
            url: `${urlOf('acme', seeded.acme)}?limit=2${cursor ? `&cursor=${cursor}` : ''}`,
          });
          const page = response.json() as {
            items: Row[];
            nextCursor: string | null;
          };

          seen.push(...page.items);
          cursor = page.nextCursor;
        } while (cursor);

        const pages = seen.filter((row) => row.name.startsWith('page-'));

        expect(pages.map((row) => row.name)).toEqual([
          'page-a',
          'page-b',
          'page-b',
          'page-c',
        ]);
        expect(new Set(seen.map((row) => row.id)).size).toBe(seen.length);
        expect(seen.every((row) => row.initiativeId === seeded.acme)).toBe(
          true,
        );
      });

      it("answers 404 for another organization's initiative and for one that never existed, and writes nothing", async () => {
        const before = await countNamed('Wrong initiative');

        for (const initiativeId of [seeded.bolt, neverExisted, 'not-an-id']) {
          const post = await world.request('ada', {
            method: 'POST',
            url: urlOf('acme', initiativeId),
            payload: { name: 'Wrong initiative' },
          });
          const list = await world.request('ada', {
            url: urlOf('acme', initiativeId),
          });

          expect(post.statusCode).toBe(404);
          expect(list.statusCode).toBe(404);
        }

        const foreign = await world.request('ada', {
          url: urlOf('acme', seeded.bolt),
        });
        const never = await world.request('ada', {
          url: urlOf('acme', neverExisted),
        });

        expect(withoutCorrelationId(foreign)).toEqual(
          withoutCorrelationId(never),
        );
        expect(await countNamed('Wrong initiative')).toBe(before);

        // An id that is no id is a 404 before the body is looked at.
        const unreadBody = await world.request('ada', {
          method: 'POST',
          url: urlOf('acme', 'not-an-id'),
          payload: {},
        });

        expect(unreadBody.statusCode).toBe(404);
      });

      it('refuses an owner who is removed, or who belongs to another organization', async () => {
        for (const ownerUserId of [
          world.user('gone').id,
          world.user('bob').id,
        ]) {
          const response = await world.request('ada', {
            method: 'POST',
            url: urlOf('acme', seeded.acme),
            payload: { name: 'Bad owner ws', ownerUserId },
          });

          expect(response.statusCode).toBe(400);
          expect(response.json()).toMatchObject({
            error: {
              fields: [{ path: 'ownerUserId', code: 'not_active_member' }],
            },
          });
        }

        expect(await countNamed('Bad owner ws')).toBe(0);
      });
    });

    describe('checkpoints', () => {
      const listUrl = (
        slug: 'acme' | 'bolt',
        initiativeId: string,
        workstreamId: string,
      ) =>
        `/v1/orgs/${slug}/initiatives/${initiativeId}/workstreams/${workstreamId}/checkpoints`;
      const oneUrl = (slug: 'acme' | 'bolt', id: string) =>
        `/v1/orgs/${slug}/checkpoints/${id}`;
      const neverExisted = '99999999-9999-4999-8999-999999999999';

      interface Row {
        id: string;
        workstreamId: string;
        initiativeId: string;
        title: string;
        status: string;
        dueDate: string | null;
        completedAt: string | null;
        assigneeUserIds: string[];
      }

      /** A fresh workstream, so these tests do not share a list with the matrix. */
      let workstreamId = '';
      const acmeList = () => listUrl('acme', seeded.acme, workstreamId);

      async function createAs(as: string, payload: Record<string, unknown>) {
        const response = await world.request(as, {
          method: 'POST',
          url: acmeList(),
          payload,
        });

        expect(response.statusCode).toBe(201);

        return (response.json() as { checkpoint: Row }).checkpoint;
      }

      async function post(as: string, id: string, command: string) {
        return world.request(as, {
          method: 'POST',
          url: `${oneUrl('acme', id)}/${command}`,
        });
      }

      async function eventsOf(id: string) {
        const { rows } = await world.database.owner.pool.query<{
          type: string;
          actor: string;
          payload: unknown;
        }>(
          `select e.type, m.user_id as actor, e.payload
             from activity_events e join memberships m on m.id = e.actor_membership_id
            where e.organization_id = $1 and e.subject_id = $2
            order by e.created_at, e.id`,
          [world.acme.id, id],
        );

        return rows;
      }

      async function outboxTypesOf(id: string) {
        const { rows } = await world.database.owner.pool.query<{
          type: string;
        }>(
          `select type from outbox_events
            where organization_id = $1 and payload->>'checkpointId' = $2
            order by created_at, id`,
          [world.acme.id, id],
        );

        return rows.map((row) => row.type);
      }

      beforeAll(async () => {
        const response = await world.request('ada', {
          method: 'POST',
          url: `/v1/orgs/acme/initiatives/${seeded.acme}/workstreams`,
          payload: { name: 'Checkpoint tests' },
        });

        workstreamId = (response.json() as { workstream: { id: string } })
          .workstream.id;
      });

      it('creates a checkpoint, records who did it, and shows it to every role', async () => {
        const created = await createAs('oli', {
          title: 'Berth ready',
          dueDate: '2027-03-01',
          assigneeUserIds: [world.user('con').id],
        });

        expect(created).toMatchObject({
          workstreamId,
          initiativeId: seeded.acme,
          title: 'Berth ready',
          status: 'not_started',
          dueDate: '2027-03-01',
          completedAt: null,
          assigneeUserIds: [world.user('con').id],
        });
        expect(await eventsOf(created.id)).toEqual([
          {
            type: 'checkpoint.created',
            actor: world.user('oli').id,
            payload: {
              title: 'Berth ready',
              workstreamId,
              initiativeId: seeded.acme,
              dueDate: '2027-03-01',
              assigneeUserIds: [world.user('con').id],
            },
          },
        ]);
        expect(await outboxTypesOf(created.id)).toEqual(['checkpoint.created']);

        for (const as of ['ada', 'oli', 'con', 'vic']) {
          const read = await world.request(as, {
            url: oneUrl('acme', created.id),
          });

          expect(read.statusCode).toBe(200);
          expect((read.json() as { checkpoint: Row }).checkpoint.title).toBe(
            'Berth ready',
          );
        }

        const bolt = await world.request('bob', {
          url: listUrl('bolt', seeded.bolt, seededWorkstream.bolt),
        });

        expect(bolt.body).not.toContain('Berth ready');
      });

      it('hides who is assigned from contributors and viewers, unless it is themselves', async () => {
        const shared = await createAs('ada', {
          title: 'Shared by con and oli',
          assigneeUserIds: [world.user('con').id, world.user('oli').id],
        });
        const theirs = await createAs('ada', {
          title: 'Only oli',
          assigneeUserIds: [world.user('oli').id],
        });
        const assigneesSeenBy = async (as: string, id: string) => {
          const response = await world.request(as, { url: oneUrl('acme', id) });
          const listed = await world.request(as, {
            url: `${acmeList()}?limit=100`,
          });
          const row = (listed.json() as { items: Row[] }).items.find(
            (item) => item.id === id,
          );

          return {
            one: (response.json() as { checkpoint: Row }).checkpoint
              .assigneeUserIds,
            listed: row?.assigneeUserIds,
            body: response.body + listed.body,
          };
        };
        const sorted = (ids: string[] | undefined) => [...(ids ?? [])].sort();
        const both = [world.user('con').id, world.user('oli').id].sort();

        for (const as of ['ada', 'oli']) {
          const seen = await assigneesSeenBy(as, shared.id);

          expect([sorted(seen.one), sorted(seen.listed)]).toEqual([both, both]);
        }

        const con = await assigneesSeenBy('con', shared.id);

        expect([con.one, con.listed]).toEqual([
          [world.user('con').id],
          [world.user('con').id],
        ]);
        expect(con.body).not.toContain(world.user('oli').id);

        const conOnTheirs = await assigneesSeenBy('con', theirs.id);

        expect([conOnTheirs.one, conOnTheirs.listed]).toEqual([[], []]);
        expect(conOnTheirs.body).not.toContain(world.user('oli').id);

        for (const id of [shared.id, theirs.id]) {
          const viewer = await assigneesSeenBy('vic', id);

          expect([viewer.one, viewer.listed]).toEqual([[], []]);
          expect(viewer.body).not.toContain(world.user('oli').id);
          expect(viewer.body).not.toContain(world.user('con').id);
        }
      });

      it('changes a checkpoint, records who did it, and shows the change to every role', async () => {
        const made = await createAs('ada', {
          title: 'Change me',
          dueDate: '2027-01-01',
          assigneeUserIds: [world.user('oli').id],
        });
        const response = await world.request('oli', {
          method: 'PATCH',
          url: oneUrl('acme', made.id),
          payload: {
            title: 'Changed',
            dueDate: null,
            assigneeUserIds: [world.user('con').id],
          },
        });

        expect(response.statusCode).toBe(200);
        expect(
          (response.json() as { checkpoint: Row }).checkpoint,
        ).toMatchObject({
          id: made.id,
          title: 'Changed',
          dueDate: null,
          status: 'not_started',
          assigneeUserIds: [world.user('con').id],
        });
        expect((await eventsOf(made.id)).slice(1)).toEqual([
          {
            type: 'checkpoint.updated',
            actor: world.user('oli').id,
            payload: {
              changes: {
                title: { from: 'Change me', to: 'Changed' },
                dueDate: { from: '2027-01-01', to: null },
                assigneeUserIds: {
                  from: [world.user('oli').id],
                  to: [world.user('con').id],
                },
              },
            },
          },
        ]);

        for (const as of ['ada', 'oli', 'con', 'vic']) {
          const read = await world.request(as, {
            url: oneUrl('acme', made.id),
          });

          expect((read.json() as { checkpoint: Row }).checkpoint.title).toBe(
            'Changed',
          );
        }
      });

      it('writes nothing when nothing would change', async () => {
        const made = await createAs('ada', {
          title: 'Stays as it is',
          dueDate: '2027-02-02',
          assigneeUserIds: [world.user('oli').id],
        });
        const before = {
          events: await eventsOf(made.id),
          outbox: await outboxTypesOf(made.id),
        };
        const response = await world.request('ada', {
          method: 'PATCH',
          url: oneUrl('acme', made.id),
          payload: {
            title: 'Stays as it is',
            dueDate: '2027-02-02',
            assigneeUserIds: [world.user('oli').id],
          },
        });

        expect(response.statusCode).toBe(200);
        expect({
          events: await eventsOf(made.id),
          outbox: await outboxTypesOf(made.id),
        }).toEqual(before);
      });

      it('walks a checkpoint through its commands, with an event for each, and refuses one that does not apply', async () => {
        const made = await createAs('ada', { title: 'Walk' });
        const statusOf = async (command: string, as = 'oli') => {
          const response = await post(as, made.id, command);

          return {
            code: response.statusCode,
            body: response.json() as {
              checkpoint?: Row;
              error?: { code: string };
            },
          };
        };

        const started = await statusOf('start');

        expect(started.code).toBe(200);
        expect(started.body.checkpoint).toMatchObject({
          status: 'in_progress',
          completedAt: null,
        });

        const completed = await statusOf('complete', 'ada');

        expect(completed.body.checkpoint).toMatchObject({
          status: 'completed',
        });
        expect(completed.body.checkpoint?.completedAt).toEqual(
          expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/),
        );

        // A closed checkpoint refuses what does not apply, with its own code.
        for (const command of ['start', 'cancel']) {
          const refused = await statusOf(command);

          expect(refused.code).toBe(409);
          expect(refused.body.error?.code).toBe('invalid_status_change');
        }

        const reopened = await statusOf('reopen');

        expect(reopened.body.checkpoint).toMatchObject({
          status: 'in_progress',
          completedAt: null,
        });
        expect((await statusOf('cancel')).body.checkpoint).toMatchObject({
          status: 'cancelled',
          completedAt: null,
        });
        expect((await statusOf('complete')).code).toBe(409);
        expect((await statusOf('reopen')).body.checkpoint).toMatchObject({
          status: 'in_progress',
        });

        expect(
          (await eventsOf(made.id)).map((event) => [event.type, event.payload]),
        ).toEqual([
          ['checkpoint.created', expect.anything()],
          ['checkpoint.started', { from: 'not_started', to: 'in_progress' }],
          ['checkpoint.completed', { from: 'in_progress', to: 'completed' }],
          ['checkpoint.reopened', { from: 'completed', to: 'in_progress' }],
          ['checkpoint.cancelled', { from: 'in_progress', to: 'cancelled' }],
          ['checkpoint.reopened', { from: 'cancelled', to: 'in_progress' }],
        ]);
        expect(await outboxTypesOf(made.id)).toEqual([
          'checkpoint.created',
          'checkpoint.started',
          'checkpoint.completed',
          'checkpoint.reopened',
          'checkpoint.cancelled',
          'checkpoint.reopened',
        ]);
      });

      it('answers a repeated command with 200 and records nothing more', async () => {
        const made = await createAs('ada', { title: 'Twice' });

        await post('ada', made.id, 'complete');

        const before = await eventsOf(made.id);
        const again = await post('oli', made.id, 'complete');

        expect(again.statusCode).toBe(200);
        expect((again.json() as { checkpoint: Row }).checkpoint.status).toBe(
          'completed',
        );
        expect(await eventsOf(made.id)).toEqual(before);
      });

      it('pages through a workstream in due date order, none last, without repeats or gaps', async () => {
        const paged = await world.request('ada', {
          method: 'POST',
          url: `/v1/orgs/acme/initiatives/${seeded.acme}/workstreams`,
          payload: { name: 'Paging' },
        });
        const pagedId = (paged.json() as { workstream: { id: string } })
          .workstream.id;
        const make = async (title: string, dueDate?: string) => {
          const response = await world.request('ada', {
            method: 'POST',
            url: listUrl('acme', seeded.acme, pagedId),
            payload: dueDate ? { title, dueDate } : { title },
          });

          expect(response.statusCode).toBe(201);
        };

        await make('C undated');
        await make('B later', '2027-05-01');
        await make('A undated');
        await make('B soon', '2027-04-01');
        await make('A soon', '2027-04-01');

        const seen: string[] = [];
        let cursor: string | null = null;
        let pages = 0;

        do {
          const response: TestResponse = await world.request('con', {
            url: `${listUrl('acme', seeded.acme, pagedId)}?limit=2${cursor ? `&cursor=${cursor}` : ''}`,
          });
          const page = response.json() as {
            items: Row[];
            nextCursor: string | null;
          };

          seen.push(...page.items.map((item) => item.title));
          cursor = page.nextCursor;
          pages += 1;
        } while (cursor);

        expect(pages).toBe(3);
        expect(seen).toEqual([
          'A soon',
          'B soon',
          'B later',
          'A undated',
          'C undated',
        ]);
      });

      it('refuses a malformed cursor with 400, never 500', async () => {
        for (const key of [
          ['soon', 'x', seededCheckpoint.acme],
          ['2027-02-30', 'x', seededCheckpoint.acme],
          ['2027-03-01', 'x', 'not-an-id'],
          ['2027-03-01', 'a\u0000b', seededCheckpoint.acme],
          ['2027-03-01', 5, seededCheckpoint.acme],
        ]) {
          const response = await world.request('ada', {
            url: `${acmeList()}?cursor=${encodeURIComponent(encodeCursor(key as never))}`,
          });

          expect(response.statusCode).toBe(400);
          expect(response.json()).toMatchObject({
            error: { fields: [{ path: 'cursor', code: 'invalid_cursor' }] },
          });
        }
      });

      it('refuses an assignee who is removed or in another organization, and writes nothing', async () => {
        const made = await createAs('ada', {
          title: 'Guarded',
          assigneeUserIds: [world.user('oli').id],
        });
        const before = await eventsOf(made.id);

        for (const userId of [world.user('gone').id, world.user('bob').id]) {
          const creating = await world.request('ada', {
            method: 'POST',
            url: acmeList(),
            payload: { title: 'Bad assignee', assigneeUserIds: [userId] },
          });
          const changing = await world.request('ada', {
            method: 'PATCH',
            url: oneUrl('acme', made.id),
            payload: { assigneeUserIds: [world.user('oli').id, userId] },
          });

          for (const response of [creating, changing]) {
            expect(response.statusCode).toBe(400);
            expect(response.json()).toMatchObject({
              error: {
                fields: [
                  { path: 'assigneeUserIds', code: 'not_active_member' },
                ],
              },
            });
          }
        }

        expect(await eventsOf(made.id)).toEqual(before);

        const { rows } = await world.database.owner.pool.query<{
          count: string;
        }>("select count(*) from checkpoints where title = 'Bad assignee'");

        expect(Number(rows[0]!.count)).toBe(0);
      });

      it("answers 404 for another organization's checkpoint, for a workstream of another initiative, and for one that never existed, and changes nothing", async () => {
        const second = (
          await world.request('ada', {
            method: 'POST',
            url: '/v1/orgs/acme/initiatives',
            payload: { name: 'Initiative for the wrong checkpoint path' },
          })
        ).json() as { initiative: { id: string } };
        const never = await world.request('ada', {
          url: oneUrl('acme', neverExisted),
        });
        const titleOf = async (id: string) =>
          (
            await world.database.owner.pool.query<{ title: string }>(
              'select title from checkpoints where id = $1',
              [id],
            )
          ).rows[0]!.title;

        // Another organization's checkpoint, whatever the route.
        for (const [method, url] of [
          ['GET', oneUrl('acme', seededCheckpoint.bolt)],
          ['PATCH', oneUrl('acme', seededCheckpoint.bolt)],
          ...(['start', 'complete', 'reopen', 'cancel'] as const).map(
            (command) =>
              [
                'POST',
                `${oneUrl('acme', seededCheckpoint.bolt)}/${command}`,
              ] as const,
          ),
        ] as const) {
          const response = await world.request('ada', {
            method,
            url,
            ...(method === 'GET' ? {} : { payload: { title: 'Hijacked' } }),
          });

          expect(response.statusCode).toBe(404);
          expect(response.body).not.toContain('Bolt secret checkpoint');
        }

        const foreign = await world.request('ada', {
          url: oneUrl('acme', seededCheckpoint.bolt),
        });

        expect(withoutCorrelationId(foreign)).toEqual(
          withoutCorrelationId(never),
        );

        // A workstream under the wrong initiative or organization, or none.
        for (const [initiativeId, id] of [
          [seeded.bolt, seededWorkstream.bolt],
          [seeded.acme, seededWorkstream.bolt],
          [second.initiative.id, workstreamId],
          [seeded.acme, neverExisted],
        ] as const) {
          const listed = await world.request('ada', {
            url: listUrl('acme', initiativeId, id),
          });
          const created = await world.request('ada', {
            method: 'POST',
            url: listUrl('acme', initiativeId, id),
            payload: { title: 'Nowhere' },
          });

          expect(listed.statusCode).toBe(404);
          expect(created.statusCode).toBe(404);
        }

        expect(await titleOf(seededCheckpoint.bolt)).toBe(
          'Bolt secret checkpoint',
        );

        const { rows } = await world.database.owner.pool.query<{
          count: string;
        }>("select count(*) from checkpoints where title = 'Nowhere'");

        expect(Number(rows[0]!.count)).toBe(0);

        // An id that is no id is a 404 before the body is looked at.
        for (const [method, url] of [
          ['PATCH', '/v1/orgs/acme/checkpoints/not-an-id'],
          ['POST', '/v1/orgs/acme/checkpoints/not-an-id/start'],
          [
            'POST',
            `/v1/orgs/acme/initiatives/${seeded.acme}/workstreams/not-an-id/checkpoints`,
          ],
        ] as const) {
          const response = await world.request('ada', {
            method,
            url,
            payload: {},
          });

          expect(response.statusCode).toBe(404);
        }
      });

      it('refuses an empty body, a null title, an id, and a status when changing one', async () => {
        for (const payload of [
          {},
          { title: null },
          { id: neverExisted },
          { status: 'completed' },
          { workstreamId: seededWorkstream.acme },
        ]) {
          const response = await world.request('ada', {
            method: 'PATCH',
            url: oneUrl('acme', seededCheckpoint.acme),
            payload,
          });

          expect(response.statusCode).toBe(400);
        }
      });

      it('refuses what PostgreSQL cannot store with 400, never 500', async () => {
        for (const title of ['a\u0000b', 'x'.repeat(121), '   ']) {
          const response = await world.request('ada', {
            method: 'POST',
            url: acmeList(),
            payload: { title },
          });

          expect(response.statusCode).toBe(400);
        }
      });
    });

    describe('activity', () => {
      const activityUrl = '/v1/orgs/acme/activity';
      const neverExisted = '99999999-9999-4999-8999-999999999999';

      interface Feed {
        items: {
          id: string;
          type: string;
          subjectId: string;
          actorUserId: string;
          payload: unknown;
        }[];
        nextCursor: string | null;
      }

      const feedOf = (response: { json(): unknown }) => response.json() as Feed;

      it('shows owners and operators the same newest-first feed, with who did what', async () => {
        const created = await world.request('oli', {
          method: 'POST',
          url: '/v1/orgs/acme/initiatives',
          payload: { name: 'Feed subject' },
        });
        const { id } = (created.json() as { initiative: { id: string } })
          .initiative;

        await world.request('ada', {
          method: 'PATCH',
          url: `/v1/orgs/acme/initiatives/${id}`,
          payload: { status: 'active' },
        });

        const bodies = new Set<string>();

        for (const as of ['ada', 'oli']) {
          const response = await world.request(as, {
            url: `${activityUrl}?subjectId=${id}`,
          });

          expect(response.statusCode).toBe(200);
          bodies.add(response.body);
        }

        expect(bodies.size).toBe(1);

        const { items } = feedOf(
          await world.request('oli', { url: `${activityUrl}?subjectId=${id}` }),
        );

        expect(items.map((item) => [item.type, item.actorUserId])).toEqual([
          ['initiative.updated', world.user('ada').id],
          ['initiative.created', world.user('oli').id],
        ]);
        expect(items[0]!.payload).toEqual({
          changes: { status: { from: 'planned', to: 'active' } },
        });
      });

      it('keeps the feed from contributors and viewers, who must not learn what colleagues do', async () => {
        const created = await world.request('oli', {
          method: 'POST',
          url: '/v1/orgs/acme/initiatives',
          payload: { name: 'Private to operators' },
        });
        const { id } = (created.json() as { initiative: { id: string } })
          .initiative;

        for (const as of ['con', 'vic']) {
          const response = await world.request(as, {
            url: `${activityUrl}?subjectId=${id}`,
          });

          expect(response.statusCode).toBe(403);
          expect(response.body).not.toContain(id);
          expect(response.body).not.toContain(world.user('oli').id);
        }
      });

      it("matches nothing for another organization's subject, exactly as for one that never existed", async () => {
        const foreign = await world.request('ada', {
          url: `${activityUrl}?subjectType=initiative&subjectId=${seeded.bolt}`,
        });
        const never = await world.request('ada', {
          url: `${activityUrl}?subjectType=initiative&subjectId=${neverExisted}`,
        });

        expect(foreign.statusCode).toBe(200);
        expect(foreign.json()).toEqual({ items: [], nextCursor: null });
        expect(foreign.body).toBe(never.body);
      });

      it('pages through the feed without repeats, and a cursor from Bolt never reaches Bolt', async () => {
        for (const name of ['Bolt page one', 'Bolt page two']) {
          await world.request('bob', {
            method: 'POST',
            url: '/v1/orgs/bolt/initiatives',
            payload: { name },
          });
        }

        const seen: string[] = [];
        let cursor: string | null = null;

        do {
          const response: TestResponse = await world.request('ada', {
            url: `${activityUrl}?limit=2${cursor ? `&cursor=${cursor}` : ''}`,
          });
          const page = feedOf(response);

          seen.push(...page.items.map((item) => item.id));
          cursor = page.nextCursor;
        } while (cursor);

        expect(seen.length).toBeGreaterThan(4);
        expect(new Set(seen).size).toBe(seen.length);

        // Bob's cursor from Bolt, used on Acme, still lists only Acme's events.
        const bolt = await world.request('bob', {
          url: '/v1/orgs/bolt/activity?limit=1',
        });
        const { nextCursor } = feedOf(bolt);
        const resumed = await world.request('ada', {
          url: `${activityUrl}?cursor=${nextCursor}`,
        });

        expect(nextCursor).toEqual(expect.any(String));
        expect(resumed.statusCode).toBe(200);

        for (const marker of [
          'Bolt secret plan',
          'Bolt page one',
          'Bolt page two',
          world.bolt.id,
        ]) {
          expect(resumed.body).not.toContain(marker);
        }
      });

      it.each([
        ['a subject type with capitals', 'subjectType=Initiative'],
        ['a subject type with a NUL', 'subjectType=a%00b'],
        ['a subject id that is not a uuid', 'subjectId=not-an-id'],
        ['a cursor that is not a cursor', 'cursor=not-a-cursor'],
        [
          'a cursor with a fractional time',
          `cursor=${encodeCursor([1.5, neverExisted])}`,
        ],
        [
          'a cursor with an id that is not a uuid',
          `cursor=${encodeCursor([1, 'x'])}`,
        ],
        ['a limit over the maximum', 'limit=1000'],
      ])('answers 400 for %s', async (_, query) => {
        const response = await world.request('ada', {
          url: `${activityUrl}?${query}`,
        });

        expect(response.statusCode).toBe(400);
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
