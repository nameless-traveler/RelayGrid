import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import {
  activityEventSchema,
  activityFilterQuerySchema,
  activityQuerySchema,
  createInitiativeBodySchema,
  createOrganizationBodySchema,
  defaultPageSize,
  errorBodySchema,
  initiativeSchema,
  maxCursorLength,
  maxPageSize,
  membershipRoles,
  meResponseSchema,
  organizationMemberPageSchema,
  organizationSummarySchema,
  pageQuerySchema,
  pageSchema,
  reservedSlugs,
  updateInitiativeBodySchema,
  workstreamSchema,
  createWorkstreamBodySchema,
  updateWorkstreamBodySchema,
  maxInitiativeNameLength,
  maxWorkstreamNameLength,
} from './index.js';

const id = '11111111-1111-4111-8111-111111111111';

describe('errorBodySchema', () => {
  const error = {
    code: 'not_found',
    message: 'Not found.',
    correlationId: 'a',
  };

  it('accepts an error with and without field issues', () => {
    expect(errorBodySchema.safeParse({ error }).success).toBe(true);
    expect(
      errorBodySchema.safeParse({
        error: { ...error, fields: [{ path: 'name', code: 'too_small' }] },
      }).success,
    ).toBe(true);
  });

  it.each(['code', 'message', 'correlationId'])('requires %s', (field) => {
    const rest = Object.fromEntries(
      Object.entries(error).filter(([key]) => key !== field),
    );

    expect(errorBodySchema.safeParse({ error: rest }).success).toBe(false);
  });

  it('requires the error wrapper and well-formed field issues', () => {
    expect(errorBodySchema.safeParse(error).success).toBe(false);
    expect(
      errorBodySchema.safeParse({
        error: { ...error, fields: [{ path: 'x' }] },
      }).success,
    ).toBe(false);
  });
});

describe('pageQuerySchema', () => {
  it('defaults the limit and leaves the cursor out', () => {
    expect(pageQuerySchema.parse({})).toEqual({ limit: defaultPageSize });
  });

  it('reads the limit from a query string', () => {
    expect(pageQuerySchema.parse({ limit: '40', cursor: 'abc' })).toEqual({
      limit: 40,
      cursor: 'abc',
    });
  });

  it.each([
    { limit: '0' },
    { limit: String(maxPageSize + 1) },
    { limit: '1.5' },
    { limit: 'many' },
    { cursor: '' },
    { cursor: 'x'.repeat(maxCursorLength + 1) },
  ])('rejects %j', (query) => {
    expect(pageQuerySchema.safeParse(query).success).toBe(false);
  });

  it('accepts the largest limit and the longest cursor', () => {
    expect(
      pageQuerySchema.safeParse({
        limit: String(maxPageSize),
        cursor: 'x'.repeat(maxCursorLength),
      }).success,
    ).toBe(true);
  });
});

describe('pageSchema', () => {
  const numbers = pageSchema(z.number());

  it('describes the items and a nullable next cursor', () => {
    expect(numbers.parse({ items: [1, 2], nextCursor: 'c' })).toEqual({
      items: [1, 2],
      nextCursor: 'c',
    });
    expect(
      numbers.parse({ items: [], nextCursor: null }).nextCursor,
    ).toBeNull();
  });

  it('requires nextCursor, so the last page says so explicitly', () => {
    expect(numbers.safeParse({ items: [1] }).success).toBe(false);
  });
});

describe('createOrganizationBodySchema', () => {
  const valid = { name: 'Acme', slug: 'acme' };

  it('trims the name', () => {
    expect(
      createOrganizationBodySchema.parse({ ...valid, name: '  Acme  ' }).name,
    ).toBe('Acme');
  });

  it.each(['acme', 'acme-logistics', 'a1', 'x'.repeat(63)])(
    'accepts the slug %s',
    (slug) => {
      expect(
        createOrganizationBodySchema.safeParse({ ...valid, slug }).success,
      ).toBe(true);
    },
  );

  it.each([
    '',
    'Acme',
    'acme logistics',
    '-acme',
    'acme-',
    'acme--logistics',
    'acme_logistics',
    'x'.repeat(64),
    ...reservedSlugs,
  ])('rejects the slug %j', (slug) => {
    expect(
      createOrganizationBodySchema.safeParse({ ...valid, slug }).success,
    ).toBe(false);
  });

  it.each(['', '   ', 'x'.repeat(101)])('rejects the name %j', (name) => {
    expect(
      createOrganizationBodySchema.safeParse({ ...valid, name }).success,
    ).toBe(false);
  });
});

describe('response schemas', () => {
  const organization = { id, name: 'Acme', slug: 'acme', role: 'owner' };
  const member = {
    userId: id,
    name: 'Ada',
    email: 'ada@example.com',
    role: 'viewer',
  };

  it('lists the roles from highest to lowest', () => {
    expect(membershipRoles).toEqual([
      'owner',
      'operator',
      'contributor',
      'viewer',
    ]);
  });

  it('accepts an organization and rejects an unknown role or id', () => {
    expect(organizationSummarySchema.safeParse(organization).success).toBe(
      true,
    );
    expect(
      organizationSummarySchema.safeParse({ ...organization, role: 'admin' })
        .success,
    ).toBe(false);
    expect(
      organizationSummarySchema.safeParse({ ...organization, id: 'acme' })
        .success,
    ).toBe(false);
  });

  it('accepts a page of members', () => {
    expect(
      organizationMemberPageSchema.safeParse({
        items: [member],
        nextCursor: null,
      }).success,
    ).toBe(true);
    expect(
      organizationMemberPageSchema.safeParse({
        items: [{ ...member, email: 'not an email' }],
        nextCursor: null,
      }).success,
    ).toBe(false);
  });

  it('describes the signed-in user', () => {
    expect(
      meResponseSchema.safeParse({
        user: { id, email: 'ada@example.com', name: 'Ada' },
      }).success,
    ).toBe(true);
    expect(meResponseSchema.safeParse({ user: { id } }).success).toBe(false);
  });
});

describe('createInitiativeBodySchema', () => {
  it('needs only a name, and trims it', () => {
    expect(createInitiativeBodySchema.parse({ name: '  Launch  ' })).toEqual({
      name: 'Launch',
    });
  });

  it('accepts every field, with null to leave a date or the owner empty', () => {
    expect(
      createInitiativeBodySchema.safeParse({
        name: 'Launch',
        status: 'on_hold',
        startDate: null,
        dueDate: '2100-12-31',
        ownerUserId: null,
      }).success,
    ).toBe(true);
  });

  it.each(['', '   ', 'x'.repeat(121), 'two\nlines', 'a\u0000b', 'tab\there'])(
    'rejects the name %j',
    (name) => {
      expect(createInitiativeBodySchema.safeParse({ name }).success).toBe(
        false,
      );
    },
  );

  it('accepts a name of exactly 120 characters', () => {
    expect(
      createInitiativeBodySchema.safeParse({ name: 'x'.repeat(120) }).success,
    ).toBe(true);
  });

  it.each([
    '2026-02-30',
    '2026-2-3',
    '2026-02-03T00:00:00Z',
    'infinity',
    '1999-12-31',
    '2101-01-01',
    '',
  ])('rejects the date %j', (dueDate) => {
    expect(
      createInitiativeBodySchema.safeParse({ name: 'x', dueDate }).success,
    ).toBe(false);
  });

  it.each(['2000-01-01', '2028-02-29', '2100-12-31'])(
    'accepts the date %s',
    (dueDate) => {
      expect(
        createInitiativeBodySchema.safeParse({ name: 'x', dueDate }).success,
      ).toBe(true);
    },
  );

  it('refuses keys it does not know, so an id or organization is never ignored', () => {
    for (const extra of [{ id }, { organizationId: id }, { createdAt: 'x' }]) {
      expect(
        createInitiativeBodySchema.safeParse({ name: 'x', ...extra }).success,
      ).toBe(false);
    }
  });
});

describe('activity schemas', () => {
  const subjectId = '22222222-2222-4222-8222-222222222222';

  it('takes the page query and both filters, each optional', () => {
    expect(activityQuerySchema.parse({})).toEqual({ limit: defaultPageSize });
    expect(
      activityQuerySchema.parse({
        limit: '5',
        subjectType: 'initiative',
        subjectId,
      }),
    ).toEqual({ limit: 5, subjectType: 'initiative', subjectId });
  });

  it.each([
    ['capitals', { subjectType: 'Initiative' }],
    ['a dash', { subjectType: 'a-b' }],
    ['a leading digit', { subjectType: '1a' }],
    ['more than 50 characters', { subjectType: 'a'.repeat(51) }],
    ['a NUL', { subjectType: 'a\u0000b' }],
    ['an id that is not a uuid', { subjectId: 'abc' }],
  ])('refuses %s in a filter', (_, filter) => {
    expect(activityFilterQuerySchema.safeParse(filter).success).toBe(false);
  });

  it('describes an event, with any object as its payload', () => {
    const event = {
      id: subjectId,
      type: 'initiative.updated',
      subjectType: 'initiative',
      subjectId,
      actorUserId: subjectId,
      payload: { changes: { name: { from: 'a', to: 'b' } } },
      createdAt: '2026-12-01T10:00:00.000Z',
    };

    expect(activityEventSchema.safeParse(event).success).toBe(true);
    expect(
      activityEventSchema.safeParse({ ...event, payload: 'text' }).success,
    ).toBe(false);
  });
});

describe('updateInitiativeBodySchema', () => {
  it('accepts any one field, and trims the name', () => {
    expect(updateInitiativeBodySchema.parse({ name: '  Launch  ' })).toEqual({
      name: 'Launch',
    });
    expect(updateInitiativeBodySchema.parse({ status: 'on_hold' })).toEqual({
      status: 'on_hold',
    });
  });

  it('keeps null apart from a field that was left out', () => {
    const body = updateInitiativeBodySchema.parse({
      startDate: null,
      dueDate: null,
      ownerUserId: null,
    });

    expect(body).toEqual({ startDate: null, dueDate: null, ownerUserId: null });
    expect(Object.keys(body)).not.toContain('name');
  });

  it.each([
    ['nothing', {}],
    ['a null name', { name: null }],
    ['a null status', { status: null }],
    ['a blank name', { name: '  ' }],
    ['a date that is not on the calendar', { dueDate: '2026-02-30' }],
    ['an owner that is not an id', { ownerUserId: 'ada' }],
    [
      'an unknown field',
      { name: 'x', id: '44444444-4444-4444-8444-444444444444' },
    ],
    ['only an unknown field', { createdAt: '2020-01-01T00:00:00.000Z' }],
  ])('refuses %s', (_, body) => {
    expect(updateInitiativeBodySchema.safeParse(body).success).toBe(false);
  });

  it('gives a body with only an unknown field one issue, not two', () => {
    const result = updateInitiativeBodySchema.safeParse({ id: 'x' });

    expect(result.success).toBe(false);
    expect(result.error?.issues).toHaveLength(1);
  });
});

describe('initiativeSchema', () => {
  const initiative = {
    id,
    name: 'Launch',
    status: 'planned',
    startDate: null,
    dueDate: '2026-12-31',
    ownerUserId: null,
    createdAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-01T10:00:00.000Z',
  };

  it('describes an initiative', () => {
    expect(initiativeSchema.safeParse(initiative).success).toBe(true);
  });

  it.each([
    { status: 'paused' },
    { dueDate: '31/12/2026' },
    { createdAt: 'yesterday' },
    { ownerUserId: 'ada' },
  ])('rejects %j', (change) => {
    expect(
      initiativeSchema.safeParse({ ...initiative, ...change }).success,
    ).toBe(false);
  });
});

describe('createWorkstreamBodySchema', () => {
  it('takes a trimmed name and an optional owner', () => {
    expect(createWorkstreamBodySchema.parse({ name: '  Docks  ' })).toEqual({
      name: 'Docks',
    });
    expect(
      createWorkstreamBodySchema.parse({ name: 'Docks', ownerUserId: id }),
    ).toEqual({ name: 'Docks', ownerUserId: id });
    expect(
      createWorkstreamBodySchema.parse({ name: 'Docks', ownerUserId: null }),
    ).toEqual({ name: 'Docks', ownerUserId: null });
  });

  it('keeps the name rules of an initiative', () => {
    expect(maxWorkstreamNameLength).toBe(maxInitiativeNameLength);

    for (const name of [
      '',
      '   ',
      'a\nb',
      'a\u0000b',
      'x'.repeat(maxWorkstreamNameLength + 1),
    ]) {
      expect(createWorkstreamBodySchema.safeParse({ name }).success).toBe(
        false,
      );
    }

    expect(
      createWorkstreamBodySchema.safeParse({
        name: 'x'.repeat(maxWorkstreamNameLength),
      }).success,
    ).toBe(true);
  });

  it.each([
    ['a missing name', {}],
    ['an owner that is not an id', { name: 'x', ownerUserId: 'ada' }],
    ['an id chosen by the client', { name: 'x', id }],
    ['an initiative chosen in the body', { name: 'x', initiativeId: id }],
    ['an organization chosen in the body', { name: 'x', organizationId: id }],
  ])('refuses %s', (_, body) => {
    expect(createWorkstreamBodySchema.safeParse(body).success).toBe(false);
  });
});

describe('workstreamSchema', () => {
  const workstream = {
    id,
    initiativeId: id,
    name: 'Docks',
    ownerUserId: null,
    createdAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-01T10:00:00.000Z',
  };

  it('accepts a workstream with and without an owner', () => {
    expect(workstreamSchema.safeParse(workstream).success).toBe(true);
    expect(
      workstreamSchema.safeParse({ ...workstream, ownerUserId: id }).success,
    ).toBe(true);
  });

  it('needs every field, so a response cannot silently drop one', () => {
    for (const field of Object.keys(workstream)) {
      const rest = Object.fromEntries(
        Object.entries(workstream).filter(([key]) => key !== field),
      );

      expect(workstreamSchema.safeParse(rest).success).toBe(false);
    }
  });
});

describe('updateWorkstreamBodySchema', () => {
  it('takes any one of the fields, trimmed, and null to clear the owner', () => {
    expect(updateWorkstreamBodySchema.parse({ name: '  Quays  ' })).toEqual({
      name: 'Quays',
    });
    expect(updateWorkstreamBodySchema.parse({ ownerUserId: id })).toEqual({
      ownerUserId: id,
    });
    expect(updateWorkstreamBodySchema.parse({ ownerUserId: null })).toEqual({
      ownerUserId: null,
    });
  });

  it.each([
    ['an empty body', {}],
    ['a blank name', { name: ' ' }],
    ['a name with a control character', { name: 'a\u0000b' }],
    ['an owner that is not an id', { ownerUserId: 'ada' }],
    ['a move to another initiative', { initiativeId: id }],
    ['an id', { id }],
    ['an organization', { organizationId: id }],
  ])('refuses %s', (_, body) => {
    expect(updateWorkstreamBodySchema.safeParse(body).success).toBe(false);
  });

  it('gives a body with only an unknown key one issue, not two', () => {
    const result = updateWorkstreamBodySchema.safeParse({ initiativeId: id });

    expect(result.success ? [] : result.error.issues).toHaveLength(1);
  });
});
