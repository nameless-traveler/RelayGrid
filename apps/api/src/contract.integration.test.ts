import {
  activityPageSchema,
  activitySubjectTypePattern as contractSubjectTypePattern,
  checkpointPageSchema,
  checkpointResponseSchema,
  checkpointStatuses as contractCheckpointStatuses,
  createCheckpointBodySchema,
  checkpointDependencyPageSchema,
  createDependencyBodySchema,
  dependencyResponseSchema,
  createInitiativeBodySchema,
  deliveryMapResponseSchema,
  nextActionsResponseSchema,
  notificationPageSchema,
  notificationPreferencesResponseSchema,
  notificationReasonValues,
  createOrganizationBodySchema,
  updateReadinessCheckBodySchema,
  updateDecisionBodySchema,
  readinessReviewPageSchema,
  readinessResultBodySchema,
  readinessCheckResponseSchema,
  readinessCheckPageSchema,
  initiativeReadinessResponseSchema,
  decisionResponseSchema,
  decisionPageSchema,
  checkpointReadinessResponseSchema,
  errorBodySchema,
  formerMemberPageSchema,
  initiativePageSchema,
  initiativeResponseSchema,
  initiativeStatuses as contractStatuses,
  invitationAcceptedResponseSchema,
  invitationOfferResponseSchema,
  invitationPageSchema,
  invitationResponseSchema,
  memberDetailsResponseSchema,
  memberResponseSchema,
  meResponseSchema,
  membershipRoles as contractRoles,
  organizationListResponseSchema,
  organizationMemberPageSchema,
  organizationResponseSchema,
  updateCheckpointBodySchema,
  updateInitiativeBodySchema,
  updateWorkstreamBodySchema,
  workstreamPageSchema,
  workstreamResponseSchema,
  attachmentContentTypes,
  attachmentDownloadResponseSchema,
  attachmentListResponseSchema,
  attachmentResponseSchema,
  attachmentUploadResponseSchema,
} from '@relaygrid/contracts';
import {
  activitySubjectTypePattern as databaseSubjectTypePattern,
  checkpointStatuses as databaseCheckpointStatuses,
  initiativeStatuses as databaseStatuses,
  membershipRoles as databaseRoles,
  notificationReasons as databaseReasons,
  attachmentContentTypeValues,
} from '@relaygrid/db';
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

  it('uses the same initiative statuses as the database check', () => {
    expect(contractStatuses).toEqual(databaseStatuses);
  });

  it('uses the same checkpoint statuses as the database check', () => {
    expect(contractCheckpointStatuses).toEqual(databaseCheckpointStatuses);
  });

  it('uses the same subject type rule as the database check', () => {
    expect(contractSubjectTypePattern.source).toBe(
      databaseSubjectTypePattern.source,
    );
  });

  it('uses the same notification reasons as the database check', () => {
    expect(notificationReasonValues).toEqual(databaseReasons);
  });

  it('uses the same attachment types as the database check', () => {
    expect(attachmentContentTypes).toEqual([...attachmentContentTypeValues]);
  });

  it('describes the attachment routes', async () => {
    const org = `/v1/orgs/${world.acme.slug}`;
    const post = (url: string, payload: object) =>
      world.request('ada', { method: 'POST', url: `${org}${url}`, payload });
    const id = (response: { json(): unknown }, key: string) =>
      (response.json() as Record<string, { id: string }>)[key]!.id;
    const initiative = id(
      await post('/initiatives', { name: 'Files' }),
      'initiative',
    );
    const workstreams = `/initiatives/${initiative}/workstreams`;
    const checkpoints = `${workstreams}/${id(await post(workstreams, { name: 'Files' }), 'workstream')}/checkpoints`;
    const files = `/checkpoints/${id(await post(checkpoints, { title: 'Files' }), 'checkpoint')}/attachments`;
    const started = await post(files, {
      fileName: 'a.txt',
      contentType: 'text/plain',
      sizeBytes: 1,
    });

    expectContract(attachmentUploadResponseSchema, started, 201);
    const { attachmentId } = started.json() as { attachmentId: string };
    const file = `/attachments/${attachmentId}`;

    expectContract(
      attachmentResponseSchema,
      await post(`${file}/complete`, {}),
      200,
    );
    expectContract(
      attachmentListResponseSchema,
      await world.request('vic', { url: `${org}${files}` }),
      200,
    );
    expectContract(
      attachmentDownloadResponseSchema,
      await world.request('vic', { url: `${org}${file}/download` }),
      200,
    );

    const unfinished = await post(files, {
      fileName: 'b.txt',
      contentType: 'text/plain',
      sizeBytes: 1,
    });
    const given = (unfinished.json() as { attachmentId: string }).attachmentId;

    expect((await post(`/attachments/${given}/cancel`, {})).statusCode).toBe(
      204,
    );
  });

  it('describes the change stream as server-sent events', async () => {
    const response = await world.request('vic', {
      url: `/v1/orgs/${world.acme.slug}/changes`,
    });

    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toContain('text/event-stream');
    expect(response.headers['x-request-id']).toBeDefined();
  });

  it('describes the inbox and the notification preferences', async () => {
    const org = `/v1/orgs/${world.acme.slug}`;

    expectContract(
      notificationPageSchema,
      await world.request('vic', { url: `${org}/notifications` }),
      200,
    );
    expectContract(
      notificationPreferencesResponseSchema,
      await world.request('vic', { url: `${org}/notification-preferences` }),
      200,
    );
    expectContract(
      notificationPreferencesResponseSchema,
      await world.request('vic', {
        method: 'PATCH',
        url: `${org}/notification-preferences`,
        payload: { owner: true },
      }),
      200,
    );
    for (const [method, url, payload] of [
      ['PATCH', 'notification-preferences', {}],
      ['POST', 'notifications/read-all', { upTo: 7 }],
    ] as const) {
      expectContract(
        errorBodySchema,
        await world.request('vic', {
          method,
          url: `${org}/${url}`,
          payload,
        }),
        400,
      );
    }
    expectContract(
      errorBodySchema,
      await world.request('vic', {
        method: 'POST',
        url: `${org}/notifications/99999999-9999-4999-8999-999999999999/read`,
        payload: {},
      }),
      404,
    );
  });

  it('describes the activity feed, filtered and unfiltered', async () => {
    const base = `/v1/orgs/${world.acme.slug}/activity`;

    for (const name of ['Activity one', 'Activity two']) {
      await world.request('ada', {
        method: 'POST',
        url: `/v1/orgs/${world.acme.slug}/initiatives`,
        payload: { name },
      });
    }

    const first = await world.request('oli', { url: `${base}?limit=1` });

    expectContract(activityPageSchema, first, 200);

    const page = activityPageSchema.parse(first.json());

    expect(page.items).toHaveLength(1);
    expect(page.nextCursor).toEqual(expect.any(String));
    expectContract(
      activityPageSchema,
      await world.request('oli', {
        url: `${base}?subjectType=initiative&subjectId=${page.items[0]!.subjectId}&cursor=${page.nextCursor}`,
      }),
      200,
    );
    expectContract(
      errorBodySchema,
      await world.request('oli', { url: `${base}?subjectType=Not%20A%20Type` }),
      400,
    );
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

  it('refuses an organization name with an invisible character', async () => {
    const refused = await world.request('loner', {
      method: 'POST',
      url: '/v1/orgs',
      payload: { name: 'Ac\u200Bme', slug: 'invisible-co' },
    });

    expect(refused.statusCode).toBe(400);
    expect(refused.json()).toMatchObject({
      error: {
        code: 'validation_failed',
        fields: [{ path: 'name', code: 'invalid' }],
      },
    });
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

  it('describes the invitation routes, from inviting to accepting', async () => {
    const url = `/v1/orgs/${world.acme.slug}/invitations`;
    const sent = await world.request('ada', {
      method: 'POST',
      url,
      payload: { email: 'loner@example.com', role: 'viewer' },
    });

    expectContract(invitationResponseSchema, sent, 201);

    const listed = await world.request('oli', { url });

    expectContract(invitationPageSchema, listed, 200);

    const { token } = world.invitationEmails.at(-1)!;
    const to = (action: string, as: string) =>
      world.request(as, {
        method: 'POST',
        url: `/v1/invitations/${action}`,
        payload: { token },
      });

    expectContract(errorBodySchema, await to('lookup', 'bob'), 403);
    expectContract(
      invitationOfferResponseSchema,
      await to('lookup', 'loner'),
      200,
    );

    const [waiting] = invitationPageSchema.parse(listed.json()).items;
    const accepted = await to('accept', 'loner');

    expectContract(invitationAcceptedResponseSchema, accepted, 200);
    expectContract(errorBodySchema, await to('accept', 'loner'), 404);
    expectContract(
      errorBodySchema,
      await world.request('ada', {
        method: 'DELETE',
        url: `${url}/${waiting!.id}`,
      }),
      404,
    );

    // The later tests expect the loner to belong to no organization.
    await world.database.owner.pool.query(
      'update memberships set removed_at = now() where user_id = $1',
      [world.user('loner').id],
    );
  });

  it('describes a page of former members', async () => {
    const response = await world.request('ada', {
      url: `/v1/orgs/${world.acme.slug}/former-members`,
    });

    expectContract(formerMemberPageSchema, response, 200);
  });

  it('describes the routes of one member', async () => {
    const url = `/v1/orgs/${world.acme.slug}/members/${world.user('vic').id}`;

    expectContract(
      memberDetailsResponseSchema,
      await world.request('oli', { url }),
      200,
    );
    const changed = await world.request('ada', {
      method: 'PATCH',
      url,
      payload: { role: 'contributor' },
    });

    expectContract(memberResponseSchema, changed, 200);

    const self = `/v1/orgs/${world.acme.slug}/members/${world.user('ada').id}`;
    await world.request('ada', {
      method: 'PATCH',
      url: `/v1/orgs/${world.acme.slug}/members/${world.user('dual').id}`,
      payload: { role: 'operator' },
    });
    expectContract(
      errorBodySchema,
      await world.request('ada', { method: 'DELETE', url: self }),
      409,
    );

    // The later tests expect the roles the world started with.
    await world.database.owner.pool.query(
      `update memberships set role = case user_id
         when $1 then 'viewer' else 'owner' end where user_id in ($1, $2)`,
      [world.user('vic').id, world.user('dual').id],
    );
  });

  it('describes the initiative routes and a page of initiatives', async () => {
    const body = {
      name: 'Contract initiative',
      status: 'active',
      startDate: '2026-01-01',
      dueDate: '2026-12-31',
      ownerUserId: world.user('oli').id,
    };

    expect(createInitiativeBodySchema.safeParse(body).success).toBe(true);
    expectContract(
      initiativeResponseSchema,
      await world.request('ada', {
        method: 'POST',
        url: `/v1/orgs/${world.acme.slug}/initiatives`,
        payload: body,
      }),
      201,
    );
    await world.request('ada', {
      method: 'POST',
      url: `/v1/orgs/${world.acme.slug}/initiatives`,
      payload: { name: 'Second contract initiative' },
    });

    const first = await world.request('vic', {
      url: `/v1/orgs/${world.acme.slug}/initiatives?limit=1`,
    });

    expectContract(initiativePageSchema, first, 200);

    const { items, nextCursor } = initiativePageSchema.parse(first.json());

    expect(items).toHaveLength(1);
    expect(nextCursor).toEqual(expect.any(String));
    expectContract(
      initiativePageSchema,
      await world.request('vic', {
        url: `/v1/orgs/${world.acme.slug}/initiatives?limit=100&cursor=${nextCursor}`,
      }),
      200,
    );
  });

  it('describes reading and changing one initiative', async () => {
    const base = `/v1/orgs/${world.acme.slug}/initiatives`;
    const created = initiativeResponseSchema.parse(
      (
        await world.request('ada', {
          method: 'POST',
          url: base,
          payload: { name: 'Contract one', dueDate: '2026-06-01' },
        })
      ).json(),
    ).initiative;
    const changes = { name: 'Contract one, renamed', dueDate: null };

    expect(updateInitiativeBodySchema.safeParse(changes).success).toBe(true);
    expectContract(
      initiativeResponseSchema,
      await world.request('vic', { url: `${base}/${created.id}` }),
      200,
    );

    const changed = await world.request('oli', {
      method: 'PATCH',
      url: `${base}/${created.id}`,
      payload: changes,
    });

    expectContract(initiativeResponseSchema, changed, 200);
    expect(initiativeResponseSchema.parse(changed.json()).initiative).toEqual(
      expect.objectContaining({ id: created.id, ...changes }),
    );
    expectContract(
      errorBodySchema,
      await world.request('ada', {
        url: `${base}/99999999-9999-4999-8999-999999999999`,
      }),
      404,
    );
    expectContract(
      errorBodySchema,
      await world.request('vic', {
        method: 'PATCH',
        url: `${base}/${created.id}`,
        payload: { name: 'Nope' },
      }),
      403,
    );
  });

  it('describes the workstream routes, a page of workstreams, and their errors', async () => {
    const initiative = initiativeResponseSchema.parse(
      (
        await world.request('ada', {
          method: 'POST',
          url: `/v1/orgs/${world.acme.slug}/initiatives`,
          payload: { name: 'Contract workstreams' },
        })
      ).json(),
    ).initiative;
    const base = `/v1/orgs/${world.acme.slug}/initiatives/${initiative.id}/workstreams`;

    for (const name of ['Contract ws one', 'Contract ws two']) {
      const created = await world.request('oli', {
        method: 'POST',
        url: base,
        payload: { name, ownerUserId: world.user('con').id },
      });

      expectContract(workstreamResponseSchema, created, 201);
      expect(workstreamResponseSchema.parse(created.json()).workstream).toEqual(
        expect.objectContaining({
          initiativeId: initiative.id,
          name,
          ownerUserId: world.user('con').id,
        }),
      );
    }

    const first = await world.request('vic', { url: `${base}?limit=1` });

    expectContract(workstreamPageSchema, first, 200);

    const { items, nextCursor } = workstreamPageSchema.parse(first.json());

    expect(items).toHaveLength(1);
    expect(items[0]!.ownerUserId).toBeNull();
    expect(nextCursor).toEqual(expect.any(String));
    expectContract(
      workstreamPageSchema,
      await world.request('con', {
        url: `${base}?limit=100&cursor=${nextCursor}`,
      }),
      200,
    );
    expectContract(
      errorBodySchema,
      await world.request('ada', {
        url: `/v1/orgs/${world.acme.slug}/initiatives/99999999-9999-4999-8999-999999999999/workstreams`,
      }),
      404,
    );
    expectContract(
      errorBodySchema,
      await world.request('vic', {
        method: 'POST',
        url: base,
        payload: { name: 'Nope' },
      }),
      403,
    );

    const bad = await world.request('ada', {
      method: 'POST',
      url: base,
      payload: { name: ' ', ownerUserId: world.user('bob').id },
    });
    const badOwner = await world.request('ada', {
      method: 'POST',
      url: base,
      payload: { name: 'Valid name', ownerUserId: world.user('bob').id },
    });

    expectContract(errorBodySchema, bad, 400);
    expectContract(errorBodySchema, badOwner, 400);
    expect(errorBodySchema.parse(badOwner.json()).error.fields).toEqual([
      { path: 'ownerUserId', code: 'not_active_member' },
    ]);

    // One workstream: read by a viewer, changed by an operator.
    const one = `${base}/${items[0]!.id}`;
    const changes = { name: 'Contract ws renamed', ownerUserId: null };

    expect(updateWorkstreamBodySchema.safeParse(changes).success).toBe(true);
    expectContract(
      workstreamResponseSchema,
      await world.request('vic', { url: one }),
      200,
    );

    const patched = await world.request('oli', {
      method: 'PATCH',
      url: one,
      payload: changes,
    });

    expectContract(workstreamResponseSchema, patched, 200);
    expect(workstreamResponseSchema.parse(patched.json()).workstream).toEqual(
      expect.objectContaining({
        id: items[0]!.id,
        initiativeId: initiative.id,
        name: 'Contract ws renamed',
        ownerUserId: null,
      }),
    );
    expectContract(
      errorBodySchema,
      await world.request('ada', { url: `${base}/${initiative.id}` }),
      404,
    );
    expectContract(
      errorBodySchema,
      await world.request('vic', {
        method: 'PATCH',
        url: one,
        payload: changes,
      }),
      403,
    );
    expectContract(
      errorBodySchema,
      await world.request('ada', { method: 'PATCH', url: one, payload: {} }),
      400,
    );
    expectContract(
      errorBodySchema,
      await world.request('ada', {
        method: 'PATCH',
        url: one,
        payload: { ownerUserId: world.user('bob').id },
      }),
      400,
    );
  });

  it('describes the checkpoint routes, a page of checkpoints, and their errors', async () => {
    const initiative = initiativeResponseSchema.parse(
      (
        await world.request('ada', {
          method: 'POST',
          url: `/v1/orgs/${world.acme.slug}/initiatives`,
          payload: { name: 'Contract checkpoints' },
        })
      ).json(),
    ).initiative;
    const workstream = workstreamResponseSchema.parse(
      (
        await world.request('ada', {
          method: 'POST',
          url: `/v1/orgs/${world.acme.slug}/initiatives/${initiative.id}/workstreams`,
          payload: { name: 'Contract checkpoint workstream' },
        })
      ).json(),
    ).workstream;
    const base = `/v1/orgs/${world.acme.slug}/initiatives/${initiative.id}/workstreams/${workstream.id}/checkpoints`;
    const one = (id: string) => `/v1/orgs/${world.acme.slug}/checkpoints/${id}`;
    const body = {
      title: 'Contract checkpoint',
      dueDate: '2027-03-01',
      assigneeUserIds: [world.user('con').id],
    };

    expect(createCheckpointBodySchema.safeParse(body).success).toBe(true);

    for (const title of ['Contract cp one', 'Contract cp two']) {
      const created = await world.request('oli', {
        method: 'POST',
        url: base,
        payload: { ...body, title },
      });

      expectContract(checkpointResponseSchema, created, 201);
      expect(checkpointResponseSchema.parse(created.json()).checkpoint).toEqual(
        expect.objectContaining({
          workstreamId: workstream.id,
          initiativeId: initiative.id,
          title,
          status: 'not_started',
          dueDate: '2027-03-01',
          completedAt: null,
          assigneeUserIds: [world.user('con').id],
        }),
      );
    }

    const first = await world.request('vic', { url: `${base}?limit=1` });

    expectContract(checkpointPageSchema, first, 200);

    const { items, nextCursor } = checkpointPageSchema.parse(first.json());

    expect(items).toHaveLength(1);
    expect(items[0]!.assigneeUserIds).toEqual([]);
    expect(nextCursor).toEqual(expect.any(String));
    expectContract(
      checkpointPageSchema,
      await world.request('con', {
        url: `${base}?limit=100&cursor=${nextCursor}`,
      }),
      200,
    );
    expectContract(
      errorBodySchema,
      await world.request('ada', {
        url: `/v1/orgs/${world.acme.slug}/initiatives/${initiative.id}/workstreams/99999999-9999-4999-8999-999999999999/checkpoints`,
      }),
      404,
    );
    expectContract(
      errorBodySchema,
      await world.request('vic', {
        method: 'POST',
        url: base,
        payload: body,
      }),
      403,
    );
    expectContract(
      errorBodySchema,
      await world.request('ada', {
        method: 'POST',
        url: base,
        payload: { ...body, title: ' ' },
      }),
      400,
    );

    const badAssignee = await world.request('ada', {
      method: 'POST',
      url: base,
      payload: { ...body, assigneeUserIds: [world.user('bob').id] },
    });

    expectContract(errorBodySchema, badAssignee, 400);
    expect(errorBodySchema.parse(badAssignee.json()).error.fields).toEqual([
      { path: 'assigneeUserIds', code: 'not_active_member' },
    ]);

    // One checkpoint: read by a viewer, changed by an operator.
    const id = items[0]!.id;
    const changes = { title: 'Contract cp renamed', dueDate: null };

    expect(updateCheckpointBodySchema.safeParse(changes).success).toBe(true);
    expectContract(
      checkpointResponseSchema,
      await world.request('vic', { url: one(id) }),
      200,
    );

    const patched = await world.request('oli', {
      method: 'PATCH',
      url: one(id),
      payload: changes,
    });

    expectContract(checkpointResponseSchema, patched, 200);
    expect(checkpointResponseSchema.parse(patched.json()).checkpoint).toEqual(
      expect.objectContaining({
        id,
        title: 'Contract cp renamed',
        dueDate: null,
      }),
    );
    expectContract(
      errorBodySchema,
      await world.request('vic', {
        method: 'PATCH',
        url: one(id),
        payload: changes,
      }),
      403,
    );
    expectContract(
      errorBodySchema,
      await world.request('ada', {
        method: 'PATCH',
        url: one(id),
        payload: {},
      }),
      400,
    );
    expectContract(
      errorBodySchema,
      await world.request('ada', { url: one(initiative.id) }),
      404,
    );

    // The commands: each answers the checkpoint, and one that does not apply
    // answers the documented 409.
    for (const command of ['start', 'complete', 'reopen', 'cancel']) {
      expectContract(
        checkpointResponseSchema,
        await world.request('oli', {
          method: 'POST',
          url: `${one(id)}/${command}`,
        }),
        200,
      );
    }

    const refused = await world.request('oli', {
      method: 'POST',
      url: `${one(id)}/complete`,
    });

    expectContract(errorBodySchema, refused, 409);
    expect(errorBodySchema.parse(refused.json()).error.code).toBe(
      'invalid_status_change',
    );
    expectContract(
      errorBodySchema,
      await world.request('vic', {
        method: 'POST',
        url: `${one(id)}/start`,
      }),
      403,
    );
  });

  it('describes the dependency routes and their errors', async () => {
    const org = `/v1/orgs/${world.acme.slug}`;
    const initiative = initiativeResponseSchema.parse(
      (
        await world.request('ada', {
          method: 'POST',
          url: `${org}/initiatives`,
          payload: { name: 'Contract dependencies' },
        })
      ).json(),
    ).initiative;
    const workstream = workstreamResponseSchema.parse(
      (
        await world.request('ada', {
          method: 'POST',
          url: `${org}/initiatives/${initiative.id}/workstreams`,
          payload: { name: 'Contract dependency workstream' },
        })
      ).json(),
    ).workstream;
    const checkpoint = async (title: string) =>
      checkpointResponseSchema.parse(
        (
          await world.request('ada', {
            method: 'POST',
            url: `${org}/initiatives/${initiative.id}/workstreams/${workstream.id}/checkpoints`,
            payload: { title },
          })
        ).json(),
      ).checkpoint.id;
    const body = {
      fromCheckpointId: await checkpoint('Contract blocker'),
      toCheckpointId: await checkpoint('Contract blocked'),
    };
    const add = () =>
      world.request('oli', {
        method: 'POST',
        url: `${org}/dependencies`,
        payload: body,
      });

    expect(createDependencyBodySchema.safeParse(body).success).toBe(true);

    const added = await add();

    expectContract(dependencyResponseSchema, added, 201);

    const { id } = dependencyResponseSchema.parse(added.json()).dependency;

    expectContract(errorBodySchema, await add(), 400);

    const listed = await world.request('vic', {
      url: `${org}/checkpoints/${body.toCheckpointId}/dependencies`,
    });

    expectContract(checkpointDependencyPageSchema, listed, 200);
    expect(
      checkpointDependencyPageSchema.parse(listed.json()).items,
    ).toMatchObject([{ id, direction: 'blocked_by' }]);

    const remove = () =>
      world.request('oli', {
        method: 'DELETE',
        url: `${org}/dependencies/${id}`,
      });

    expect((await remove()).statusCode).toBe(204);
    expectContract(errorBodySchema, await remove(), 404);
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
      name: 'an initiative by a viewer',
      status: 403,
      send: () =>
        world.request('vic', {
          method: 'POST',
          url: `/v1/orgs/${world.acme.slug}/initiatives`,
          payload: { name: 'Nope' },
        }),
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

    const badInitiative = await world.request('ada', {
      method: 'POST',
      url: `/v1/orgs/${world.acme.slug}/initiatives`,
      payload: { name: ' ', startDate: '2026-02-30', status: 'paused' },
    });

    const { initiative } = initiativeResponseSchema.parse(
      (
        await world.request('ada', {
          method: 'POST',
          url: `/v1/orgs/${world.acme.slug}/initiatives`,
          payload: { name: 'To be changed badly', startDate: '2026-05-10' },
        })
      ).json(),
    );
    const badChange = await world.request('ada', {
      method: 'PATCH',
      url: `/v1/orgs/${world.acme.slug}/initiatives/${initiative.id}`,
      payload: { dueDate: '2026-05-09', ownerUserId: world.user('bob').id },
    });

    expectContract(errorBodySchema, bad, 400);
    expectContract(errorBodySchema, badCursor, 400);
    expectContract(errorBodySchema, badInitiative, 400);
    expectContract(errorBodySchema, badChange, 400);
    expect(errorBodySchema.parse(badChange.json()).error.fields).toEqual([
      { path: 'ownerUserId', code: 'not_active_member' },
      { path: 'dueDate', code: 'before_start_date' },
    ]);
    expect(errorBodySchema.parse(badInitiative.json()).error.fields).toEqual([
      { path: 'name', code: 'too_small' },
      { path: 'status', code: 'invalid_value' },
      { path: 'startDate', code: 'invalid_format' },
    ]);
    expect(errorBodySchema.parse(bad.json()).error.fields).toEqual(
      expect.arrayContaining([{ path: 'name', code: 'too_small' }]),
    );
  });

  it("describes the member's next actions", async () => {
    const url = `/v1/orgs/${world.acme.slug}/next-actions`;

    expectContract(
      nextActionsResponseSchema,
      await world.request('vic', { url }),
      200,
    );
    expectContract(errorBodySchema, await world.request(null, { url }), 401);
  });

  it('describes the delivery map and its missing initiative', async () => {
    const base = `/v1/orgs/${world.acme.slug}/initiatives`;
    const { initiative } = initiativeResponseSchema.parse(
      (
        await world.request('ada', {
          method: 'POST',
          url: base,
          payload: { name: 'Contract map' },
        })
      ).json(),
    );

    expectContract(
      deliveryMapResponseSchema,
      await world.request('vic', { url: `${base}/${initiative.id}/map` }),
      200,
    );
    expectContract(
      errorBodySchema,
      await world.request('vic', {
        url: `${base}/99999999-9999-4999-8999-999999999999/map`,
      }),
      404,
    );
  });

  it('describes the readiness check, decision, review, and summary routes', async () => {
    const org = `/v1/orgs/${world.acme.slug}`;
    const post = async (url: string, payload?: object) => {
      const response = await world.request('ada', {
        method: 'POST',
        url,
        ...(payload ? { payload: { ...payload } } : {}),
      });

      expect(response.statusCode).toBeLessThan(300);

      return response;
    };
    const { initiative } = initiativeResponseSchema.parse(
      (await post(`${org}/initiatives`, { name: 'Contract readiness' })).json(),
    );
    const workstreams = `${org}/initiatives/${initiative.id}/workstreams`;
    const { workstream } = workstreamResponseSchema.parse(
      (await post(workstreams, { name: 'Contract stream' })).json(),
    );
    const { checkpoint } = checkpointResponseSchema.parse(
      (
        await post(`${workstreams}/${workstream.id}/checkpoints`, {
          title: 'Contract checkpoint',
        })
      ).json(),
    );
    const checks = `${org}/checkpoints/${checkpoint.id}/readiness-checks`;
    const decisions = `${org}/initiatives/${initiative.id}/decisions`;
    const madeCheck = await post(checks, { title: 'Contract check' });
    const madeDecision = await post(decisions, { title: 'Contract decision' });

    expectContract(readinessCheckResponseSchema, madeCheck, 201);
    expectContract(decisionResponseSchema, madeDecision, 201);

    const check = `${org}/readiness-checks/${readinessCheckResponseSchema.parse(madeCheck.json()).readinessCheck.id}`;
    const decision = `${org}/decisions/${decisionResponseSchema.parse(madeDecision.json()).decision.id}`;
    const tested = { testedVersion: 'build-1', testedNote: 'All of it' };

    expect(readinessResultBodySchema.safeParse(tested).success).toBe(true);

    for (const [url, payload, schema] of [
      [`${check}/pass`, tested, readinessCheckResponseSchema],
      [`${check}/fail`, tested, readinessCheckResponseSchema],
      [`${check}/reset`, undefined, readinessCheckResponseSchema],
      [`${decision}/decide`, undefined, decisionResponseSchema],
      [`${decision}/reopen`, undefined, decisionResponseSchema],
      [`${decision}/cancel`, undefined, decisionResponseSchema],
    ] as const) {
      expectContract(schema, await post(url, payload), 200);
    }

    for (const [url, schema] of [
      [check, readinessCheckResponseSchema],
      [decision, decisionResponseSchema],
      [checks, readinessCheckPageSchema],
      [decisions, decisionPageSchema],
      [`${check}/reviews`, readinessReviewPageSchema],
      [
        `${org}/checkpoints/${checkpoint.id}/readiness`,
        checkpointReadinessResponseSchema,
      ],
      [
        `${org}/initiatives/${initiative.id}/readiness`,
        initiativeReadinessResponseSchema,
      ],
    ] as const) {
      expectContract(schema, await world.request('vic', { url }), 200);
    }

    for (const [url, schema] of [
      [check, updateReadinessCheckBodySchema],
      [decision, updateDecisionBodySchema],
    ] as const) {
      const payload = { title: 'Contract, renamed' };

      expect(schema.safeParse(payload).success).toBe(true);
      expectContract(
        url === check ? readinessCheckResponseSchema : decisionResponseSchema,
        await world.request('ada', { method: 'PATCH', url, payload }),
        200,
      );
    }

    expectContract(
      errorBodySchema,
      await world.request('ada', { method: 'POST', url: `${check}/pass` }),
      400,
    );
    expectContract(
      errorBodySchema,
      await world.request('con', {
        method: 'POST',
        url: `${check}/pass`,
        payload: tested,
      }),
      403,
    );
    await post(`${decision}/reopen`);
    await post(`${decision}/decide`);
    expectContract(
      errorBodySchema,
      await world.request('ada', {
        method: 'POST',
        url: `${decision}/cancel`,
      }),
      409,
    );

    for (const url of [check, decision]) {
      expect(
        (await world.request('ada', { method: 'DELETE', url })).statusCode,
      ).toBe(204);
      expectContract(errorBodySchema, await world.request('vic', { url }), 404);
    }
  });
});
