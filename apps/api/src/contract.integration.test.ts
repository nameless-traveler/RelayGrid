import {
  createOrganizationBodySchema,
  errorBodySchema,
  meResponseSchema,
  membershipRoles as contractRoles,
  organizationListResponseSchema,
  organizationMemberPageSchema,
  organizationResponseSchema,
} from '@relaygrid/contracts';
import { membershipRoles as databaseRoles } from '@relaygrid/db';
import type { ZodType } from 'zod';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  createTenantWorld,
  type TenantWorld,
} from './testing/tenant-harness.js';

/**
 * The shared schemas in @relaygrid/contracts are what the generated OpenAPI
 * document describes. These tests send real requests through the real routes
 * and database and check each answer against them, so the document cannot say
 * something the API does not do.
 */
describe('API responses match @relaygrid/contracts', () => {
  let world: TenantWorld;

  beforeAll(async () => {
    world = await createTenantWorld();
  });

  afterAll(async () => {
    await world?.close();
  });

  function expectContract(
    schema: ZodType,
    response: { statusCode: number; json(): unknown },
    statusCode: number,
  ) {
    expect(response.statusCode).toBe(statusCode);

    const result = schema.safeParse(response.json());

    // Show the schema's complaint instead of just "false".
    expect(result.error?.issues ?? []).toEqual([]);
  }

  it('uses the same roles as the database check', () => {
    expect(contractRoles).toEqual(databaseRoles);
  });

  it('describes GET /v1/me', async () => {
    expectContract(
      meResponseSchema,
      await world.request('ada', { url: '/v1/me' }),
      200,
    );
  });

  it('describes the organization routes', async () => {
    expectContract(
      organizationListResponseSchema,
      await world.request('ada', { url: '/v1/orgs' }),
      200,
    );
    expectContract(
      organizationResponseSchema,
      await world.request('con', { url: `/v1/orgs/${world.acme.slug}` }),
      200,
    );

    const created = await world.request('loner', {
      method: 'POST',
      url: '/v1/orgs',
      payload: { name: 'Loner Co', slug: 'loner-co' },
    });

    expectContract(organizationResponseSchema, created, 201);
    expect(
      createOrganizationBodySchema.safeParse({
        name: 'Loner Co',
        slug: 'loner-co',
      }).success,
    ).toBe(true);
  });

  it('describes a page of members and its cursor', async () => {
    const first = await world.request('ada', {
      url: `/v1/orgs/${world.acme.slug}/members?limit=2`,
    });

    expectContract(organizationMemberPageSchema, first, 200);

    const { items, nextCursor } = organizationMemberPageSchema.parse(
      first.json(),
    );

    expect(items).toHaveLength(2);
    expect(nextCursor).toEqual(expect.any(String));

    const last = await world.request('ada', {
      url: `/v1/orgs/${world.acme.slug}/members?limit=100&cursor=${nextCursor}`,
    });

    expectContract(organizationMemberPageSchema, last, 200);
    expect(
      organizationMemberPageSchema.parse(last.json()).nextCursor,
    ).toBeNull();
  });

  it.each([
    {
      name: 'unauthenticated',
      status: 401,
      send: () => world.request(null, { url: '/v1/orgs' }),
    },
    {
      name: 'forbidden',
      status: 403,
      send: () =>
        world.request('vic', { url: `/v1/orgs/${world.acme.slug}/members` }),
    },
    {
      name: 'not found for a non-member',
      status: 404,
      send: () =>
        world.request('loner', { url: `/v1/orgs/${world.acme.slug}` }),
    },
    {
      name: 'a taken slug',
      status: 409,
      send: () =>
        world.request('loner', {
          method: 'POST',
          url: '/v1/orgs',
          payload: { name: 'Acme again', slug: world.acme.slug },
        }),
    },
  ])('describes the $status error: $name', async ({ status, send }) => {
    expectContract(errorBodySchema, await send(), status);
  });

  it('describes a validation error with its fields', async () => {
    const bad = await world.request('loner', {
      method: 'POST',
      url: '/v1/orgs',
      payload: { name: '', slug: 'Not A Slug' },
    });
    const badCursor = await world.request('ada', {
      url: `/v1/orgs/${world.acme.slug}/members?cursor=not-a-cursor`,
    });

    expectContract(errorBodySchema, bad, 400);
    expectContract(errorBodySchema, badCursor, 400);
    expect(errorBodySchema.parse(bad.json()).error.fields).toEqual(
      expect.arrayContaining([{ path: 'name', code: 'too_small' }]),
    );
  });
});
