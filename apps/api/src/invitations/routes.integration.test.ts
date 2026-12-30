import { MailError } from '@relaygrid/observability';
import { createInvitationRepository } from '@relaygrid/db';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import {
  createTenantWorld,
  type TenantWorld,
} from '../testing/tenant-harness.js';

import { hashInvitationToken } from './token.js';

interface Listed {
  items: { id: string; email: string; role: string; canWithdraw: boolean }[];
  invitableRoles: string[];
}

describe('invitations', () => {
  let world: TenantWorld;

  beforeAll(async () => {
    world = await createTenantWorld();
  });

  afterAll(async () => {
    await world?.close();
  });

  // Each test starts with no invitation waiting and no email counted.
  beforeEach(async () => {
    const { pool } = world.database.owner;
    await pool.query('delete from invitation_emails');
    await pool.query('delete from invitations');
  });

  const base = (slug: string) => `/v1/orgs/${slug}/invitations`;

  const invite = (
    as: string,
    email: string,
    role = 'contributor',
    slug = 'acme',
  ) =>
    world.request(as, {
      method: 'POST',
      url: base(slug),
      payload: { email, role },
    });

  const listed = async (as: string, slug = 'acme') =>
    (await world.request(as, { url: base(slug) })).json() as Listed;

  const withdraw = (as: string, id: string) =>
    world.request(as, { method: 'DELETE', url: `${base('acme')}/${id}` });

  const lookup = (as: string | null, token: string) =>
    world.request(as, {
      method: 'POST',
      url: '/v1/invitations/lookup',
      payload: { token },
    });

  const accept = (as: string | null, token: string) =>
    world.request(as, {
      method: 'POST',
      url: '/v1/invitations/accept',
      payload: { token },
    });

  /** The token of the newest invitation email. */
  const token = () => world.invitationEmails.at(-1)!.token;

  const codeOf = (response: { json(): unknown }) =>
    (response.json() as { error: { code: string } }).error.code;

  const membership = async (slug: 'acme' | 'bolt', name: string) => {
    const { rows } = await world.database.owner.pool.query(
      `select id, role, removed_at from memberships
       where organization_id = $1 and user_id = $2`,
      [world[slug].id, world.user(name).id],
    );

    return rows[0] as
      { id: string; role: string; removed_at: Date | null } | undefined;
  };

  it('mails a link that names the organization and role, and stores only a hash of its token', async () => {
    const response = await invite('ada', 'New.Person@Example.com', 'viewer');

    expect(response.statusCode).toBe(201);
    expect(world.invitationEmails.at(-1)).toEqual({
      email: 'new.person@example.com',
      token: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/),
      organizationName: 'Acme',
      role: 'viewer',
    });

    const { rows } = await world.database.owner.pool.query(
      `select token_hash, email, expires_at - created_at as lifetime,
         row_to_json(invitations)::text as whole from invitations`,
    );
    const [stored] = rows as {
      token_hash: string;
      email: string;
      lifetime: { days: number };
      whole: string;
    }[];

    expect(stored!.token_hash).toBe(hashInvitationToken(token()));
    expect(stored!.whole).not.toContain(token());
    expect(stored!.lifetime).toEqual({ days: 7 });

    const events = await world.database.owner.pool.query(
      `select payload::text as payload from activity_events
         where subject_type = 'invitation'
       union all select payload::text from outbox_events
         where type like 'invitation.%'`,
    );

    expect(events.rows.length).toBeGreaterThan(0);
    expect(JSON.stringify(events.rows)).not.toMatch(/new\.person|example/i);
  });

  it('lets owners invite any role, and operators only contributors and viewers', async () => {
    for (const role of ['owner', 'operator', 'contributor', 'viewer']) {
      expect(
        (await invite('ada', `by-owner-${role}@x.test`, role)).statusCode,
        role,
      ).toBe(201);
    }

    for (const [role, status] of [
      ['owner', 403],
      ['operator', 403],
      ['contributor', 201],
      ['viewer', 201],
    ] as const) {
      expect(
        (await invite('oli', `by-operator-${role}@x.test`, role)).statusCode,
        role,
      ).toBe(status);
    }

    for (const as of ['con', 'vic']) {
      expect((await invite(as, 'nobody@x.test', 'viewer')).statusCode, as).toBe(
        403,
      );
      expect((await world.request(as, { url: base('acme') })).statusCode).toBe(
        403,
      );
    }

    const forOperator = await listed('oli');

    expect(forOperator.invitableRoles).toEqual(['contributor', 'viewer']);
    expect(
      forOperator.items.map((item) => [item.role, item.canWithdraw]),
    ).toContainEqual(['owner', false]);
    expect((await listed('ada')).items.every((item) => item.canWithdraw)).toBe(
      true,
    );
  });

  it('refuses an address that already belongs to a member, whatever its case', async () => {
    const response = await invite('ada', 'CON@example.com');

    expect(response.statusCode).toBe(409);
    expect(codeOf(response)).toBe('already_member');
    expect(world.invitationEmails.at(-1)?.email).not.toBe('con@example.com');
  });

  it('replaces the waiting invitation, so the older link stops working', async () => {
    await invite('ada', 'loner@example.com', 'viewer');
    const first = token();
    await invite('ada', 'loner@example.com', 'contributor');

    expect((await lookup('loner', first)).statusCode).toBe(404);
    expect((await lookup('loner', token())).statusCode).toBe(200);
    expect((await listed('ada')).items.map((item) => item.role)).toEqual([
      'contributor',
    ]);
  });

  it('keeps an operator from replacing or withdrawing what they could not send', async () => {
    await invite('ada', 'boss@x.test', 'owner');
    const [boss] = (await listed('oli')).items;

    const replaced = await invite('oli', 'boss@x.test', 'viewer');
    expect(replaced.statusCode).toBe(409);
    expect(codeOf(replaced)).toBe('invitation_waiting');
    expect((await withdraw('oli', boss!.id)).statusCode).toBe(403);
    expect((await listed('ada')).items.map((item) => item.role)).toEqual([
      'owner',
    ]);

    // An owner replaces an operator's.
    await invite('oli', 'hand@x.test', 'viewer');
    expect((await invite('ada', 'hand@x.test', 'operator')).statusCode).toBe(
      201,
    );
  });

  it('withdraws an invitation, which then cannot be used', async () => {
    await invite('oli', 'loner@example.com', 'viewer');
    const [waiting] = (await listed('oli')).items;

    expect((await withdraw('oli', waiting!.id)).statusCode).toBe(204);
    expect((await withdraw('ada', waiting!.id)).statusCode).toBe(404);
    expect((await listed('ada')).items).toEqual([]);
    expect((await accept('loner', token())).statusCode).toBe(404);
    expect(await membership('acme', 'loner')).toBeUndefined();
  });

  it('drops an invitation after it expires, and lets anyone allowed to invite replace it', async () => {
    await invite('ada', 'loner@example.com', 'owner');
    const expired = token();
    await world.database.owner.pool.query(
      "update invitations set expires_at = now() - interval '1 second'",
    );

    expect((await listed('ada')).items).toEqual([]);
    expect(codeOf(await lookup('loner', expired))).toBe('invitation_invalid');
    expect((await accept('loner', expired)).statusCode).toBe(404);
    expect(
      (await invite('oli', 'loner@example.com', 'viewer')).statusCode,
    ).toBe(201);
  });

  it('sends at most 3 emails a day to one address, from any organization, and withdrawing does not reset it', async () => {
    const address = 'often@x.test';
    expect((await invite('ada', address)).statusCode).toBe(201);
    const [waiting] = (await listed('ada')).items;
    await withdraw('ada', waiting!.id);
    expect((await invite('ada', address)).statusCode).toBe(201);
    expect((await invite('bob', address, 'viewer', 'bolt')).statusCode).toBe(
      201,
    );

    const fourth = await invite('oli', address);

    expect(fourth.statusCode).toBe(429);
    expect(codeOf(fourth)).toBe('invitation_address_limit');

    // A day later the address can be invited again.
    await world.database.owner.pool.query(
      "update invitation_emails set sent_at = now() - interval '25 hours'",
    );
    expect((await invite('oli', address)).statusCode).toBe(201);
  });

  it('sends at most 20 emails a day for one person, in all their organizations', async () => {
    const other = await world.request('ada', {
      method: 'POST',
      url: '/v1/orgs',
      payload: { name: 'Second', slug: `second-${Date.now()}` },
    });
    const second = (other.json() as { organization: { slug: string } })
      .organization.slug;

    for (let n = 0; n < 20; n++) {
      const slug = n % 2 === 0 ? 'acme' : second;
      expect(
        (await invite('ada', `n${n}@x.test`, 'viewer', slug)).statusCode,
        `${n}`,
      ).toBe(201);
    }

    const sent = world.invitationEmails.length;
    const refused = await invite('ada', 'one-more@x.test', 'viewer', second);

    expect(refused.statusCode).toBe(429);
    expect(codeOf(refused)).toBe('invitation_sender_limit');
    expect(world.invitationEmails).toHaveLength(sent);
    // Somebody else still can.
    expect((await invite('oli', 'one-more@x.test', 'viewer')).statusCode).toBe(
      201,
    );
  });

  it('keeps at most as many waiting invitations as the limit', async () => {
    const repository = createInvitationRepository(world.database.runtime.db, {
      perSenderPerDay: 100,
      perAddressPerDay: 100,
      waitingPerOrganization: 2,
      lifetimeDays: 7,
    });
    const context = {
      userId: world.user('ada').id,
      organizationId: world.acme.id,
    };
    const send = () => Promise.resolve();
    const make = (email: string) =>
      repository.invite(
        context,
        {
          email,
          role: 'viewer',
          tokenHash: hashInvitationToken(`${email}${Math.random()}`),
        },
        send,
      );

    expect((await make('a@x.test')).ok).toBe(true);
    expect((await make('b@x.test')).ok).toBe(true);
    expect(await make('c@x.test')).toEqual({
      ok: false,
      reason: 'too_many_waiting',
    });
    // Replacing one of them is not one more.
    expect((await make('a@x.test')).ok).toBe(true);
  });

  it('saves and counts nothing when the email cannot be sent', async () => {
    await invite('ada', 'loner@example.com', 'viewer');
    const kept = token();
    const repository = createInvitationRepository(world.database.runtime.db);

    await expect(
      repository.invite(
        { userId: world.user('ada').id, organizationId: world.acme.id },
        {
          email: 'loner@example.com',
          role: 'contributor',
          tokenHash: hashInvitationToken('never-sent'),
        },
        () => Promise.reject(new MailError({ responseCode: 554 })),
      ),
    ).rejects.toThrow(MailError);

    // The first invitation still works, and only its email is counted.
    expect((await lookup('loner', kept)).statusCode).toBe(200);
    const { rows } = await world.database.owner.pool.query(
      'select count(*)::int as sent from invitation_emails',
    );
    expect(rows).toEqual([{ sent: 1 }]);
  });

  it('counts an email that may have gone, though sending it failed', async () => {
    const repository = createInvitationRepository(world.database.runtime.db);
    const attempt = () =>
      repository.invite(
        { userId: world.user('ada').id, organizationId: world.acme.id },
        {
          email: 'slow@x.test',
          role: 'viewer',
          tokenHash: hashInvitationToken(`${Math.random()}`),
        },
        () => Promise.reject(new MailError({ code: 'ETIMEDOUT' })),
      );

    for (let n = 0; n < 3; n++) {
      await expect(attempt()).rejects.toThrow(MailError);
    }

    expect(await attempt()).toEqual({ ok: false, reason: 'address_limit' });
    expect((await listed('ada')).items).toEqual([]);
  });

  it('counts the plus-aliases of an address as that address', async () => {
    for (const alias of ['box+1@x.test', 'box+2@x.test', 'BOX@x.test']) {
      expect((await invite('ada', alias, 'viewer')).statusCode, alias).toBe(
        201,
      );
    }

    const fourth = await invite('oli', 'box+3@x.test', 'viewer');

    expect(codeOf(fourth)).toBe('invitation_address_limit');
    // Each alias is still an invitation of its own.
    expect((await listed('ada')).items).toHaveLength(3);
  });

  it('holds no lock or transaction while the email is on its way', async () => {
    const repository = createInvitationRepository(world.database.runtime.db);
    const context = {
      userId: world.user('ada').id,
      organizationId: world.acme.id,
    };
    const invitation = (email: string) => ({
      email,
      role: 'viewer' as const,
      tokenHash: hashInvitationToken(email),
    });
    let meanwhile: unknown;

    // Sending the first waits for a second in the same organization.
    await repository.invite(context, invitation('slow@x.test'), async () => {
      meanwhile = await repository.invite(
        context,
        invitation('quick@x.test'),
        () => Promise.resolve(),
      );
    });

    expect(meanwhile).toMatchObject({ ok: true });
    expect((await listed('ada')).items.map((item) => item.email)).toEqual([
      'quick@x.test',
      'slow@x.test',
    ]);
  });

  it('saves nothing when the sender lost the right while the email was on its way', async () => {
    const repository = createInvitationRepository(world.database.runtime.db);
    const { pool } = world.database.owner;
    const oli = world.user('oli').id;
    const result = await repository.invite(
      { userId: oli, organizationId: world.acme.id },
      {
        email: 'late@x.test',
        role: 'viewer',
        tokenHash: hashInvitationToken('late'),
      },
      async () => {
        await pool.query(
          "update memberships set role = 'viewer' where organization_id = $1 and user_id = $2",
          [world.acme.id, oli],
        );
      },
    );

    await pool.query(
      "update memberships set role = 'operator' where organization_id = $1 and user_id = $2",
      [world.acme.id, oli],
    );
    expect(result).toEqual({ ok: false, reason: 'role_not_allowed' });
    expect((await listed('ada')).items).toEqual([]);
  });

  it('offers the organization only to the address it was sent to, and only signed in', async () => {
    await invite('ada', 'loner@example.com', 'operator');
    const sent = token();

    expect((await lookup(null, sent)).statusCode).toBe(401);
    expect((await accept(null, sent)).statusCode).toBe(401);

    for (const refused of [
      await lookup('bob', sent),
      await accept('bob', sent),
    ]) {
      expect(refused.statusCode).toBe(403);
      expect(codeOf(refused)).toBe('invitation_for_other_address');
      expect(refused.body).not.toMatch(/Acme|loner/);
    }

    const offer = await lookup('loner', sent);

    expect(offer.statusCode).toBe(200);
    expect(offer.json()).toEqual({
      invitation: {
        organization: { name: 'Acme', slug: 'acme' },
        role: 'operator',
      },
    });
    expect((await lookup('loner', 'x'.repeat(43))).statusCode).toBe(404);
    expect((await lookup('loner', 'short')).statusCode).toBe(400);
  });

  it('makes the invitee a member once, also when two requests race', async () => {
    await invite('ada', 'bob@example.com', 'contributor');
    const sent = token();

    const answers = await Promise.all([
      accept('bob', sent),
      accept('bob', sent),
    ]);

    expect(answers.map((answer) => answer.statusCode).sort()).toEqual([
      200, 404,
    ]);
    expect(await membership('acme', 'bob')).toMatchObject({
      role: 'contributor',
      removed_at: null,
    });
    expect((await lookup('bob', sent)).statusCode).toBe(404);

    const { rows } = await world.database.owner.pool.query(
      `select actor_membership_id from activity_events
       where organization_id = $1 and type = 'member.joined'`,
      [world.acme.id],
    );
    expect(rows).toEqual([
      { actor_membership_id: (await membership('acme', 'bob'))!.id },
    ]);
  });

  it('brings a removed member back in the invited role, with the same membership', async () => {
    const before = await membership('acme', 'gone');
    expect(before?.removed_at).not.toBeNull();

    expect((await invite('oli', 'gone@example.com', 'viewer')).statusCode).toBe(
      201,
    );
    expect((await accept('gone', token())).statusCode).toBe(200);

    expect(await membership('acme', 'gone')).toEqual({
      id: before!.id,
      role: 'viewer',
      removed_at: null,
    });
    await world.database.owner.pool.query(
      "update memberships set removed_at = now(), role = 'operator' where id = $1",
      [before!.id],
    );
  });

  describe('in the database', () => {
    const asRuntime = async (
      settings: Record<string, string>,
      text: string,
    ) => {
      const client = await world.database.runtime.pool.connect();

      try {
        await client.query('begin');
        for (const [name, value] of Object.entries(settings)) {
          await client.query('select set_config($1, $2, true)', [name, value]);
        }

        return (await client.query(text)).rows as unknown[];
      } finally {
        await client.query('rollback');
        client.release();
      }
    };

    it('shows another organization nothing, and a token holder only their own', async () => {
      await invite('ada', 'one@x.test');
      const mine = hashInvitationToken(token());
      await invite('ada', 'two@x.test');
      const all = 'select email from invitations order by email';

      expect(await asRuntime({}, all)).toEqual([]);
      expect(
        await asRuntime({ 'app.organization_id': world.bolt.id }, all),
      ).toEqual([]);
      expect(
        await asRuntime({ 'app.invitation_token_hash': mine }, all),
      ).toEqual([{ email: 'one@x.test' }]);
    });

    it('lets the runtime role change only how an invitation ended', async () => {
      await invite('ada', 'one@x.test', 'viewer');
      const inside = { 'app.organization_id': world.acme.id };

      for (const statement of [
        "update invitations set role = 'owner'",
        "update invitations set email = 'me@x.test'",
        "update invitations set expires_at = now() + interval '1 year'",
        "update invitations set token_hash = 'mine'",
        'delete from invitations',
        'select * from invitation_emails',
        'delete from invitation_emails',
        "insert into invitation_emails (sender_user_id, address_hash) values (gen_random_uuid(), 'a')",
      ]) {
        await expect(asRuntime(inside, statement), statement).rejects.toThrow(
          /permission denied/,
        );
      }

      // An end, once set, stays: a used or withdrawn link cannot be revived.
      await world.database.owner.pool.query(
        'update invitations set withdrawn_at = now()',
      );

      for (const statement of [
        'update invitations set withdrawn_at = null',
        "update invitations set withdrawn_at = now() + interval '1 day'",
        'update invitations set withdrawn_at = null, accepted_at = now()',
      ]) {
        await expect(asRuntime(inside, statement), statement).rejects.toThrow(
          /an ended invitation cannot change/,
        );
      }

      await expect(
        asRuntime(inside, "select claim_invitation_email('a', 1, 1)"),
      ).rejects.toThrow(/needs a user/);

      // Releasing takes back one's own count, never another sender's.
      await asRuntime(
        { 'app.user_id': world.user('oli').id },
        "select release_invitation_email((select 'a'))",
      );
      await asRuntime({}, "select release_invitation_email('a')");
    });
  });
});
