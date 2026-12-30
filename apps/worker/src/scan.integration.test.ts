import {
  CreateBucketCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import {
  createAttachmentRepository,
  createCheckpointRepository,
  createInitiativeRepository,
  createNotificationRepository,
  createOrganizationRepository,
  createOutboxRelay,
  createUploadScanRepository,
  createWorkstreamRepository,
  memberships,
  users,
  withContext,
  type OutboxRelay,
} from '@relaygrid/db';
import { createTestDatabase, type TestDatabase } from '@relaygrid/db/testing';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

import { drainOutbox } from './relay.js';
import { drainScans, type ScanOptions } from './scan.js';
import { createClamAvScanner } from './scanner.js';
import { createUploadStore, type UploadStore } from './storage.js';
import { eicar, startFakeClamd, type FakeClamd } from './testing/fake-clamd.js';

// Real database and object storage (`pnpm services:up`); a stand-in scanner.
const where = {
  endpoint: process.env['S3_ENDPOINT'] ?? 'http://localhost:9000',
  region: process.env['S3_REGION'] ?? 'us-east-1',
  bucket: 'relaygrid-test',
};
const credentials = {
  accessKeyId: process.env['S3_ACCESS_KEY_ID'] ?? 'relaygrid',
  secretAccessKey:
    process.env['S3_SECRET_ACCESS_KEY'] ?? 'relaygrid-local-password',
};

describe('the worker, from a submitted upload to a verdict', () => {
  const s3 = new S3Client({ ...where, credentials, forcePathStyle: true });
  let storage: UploadStore;
  let database: TestDatabase;
  let relay: OutboxRelay;
  let clamd: FakeClamd;
  let organizationId: string;
  let checkpointId: string;
  let ada: string;
  let con: string;

  const rows = async <Row>(text: string, params: unknown[] = []) =>
    (await database.owner.pool.query(text, params)).rows as Row[];
  const files = () => createAttachmentRepository(database.runtime.db);
  const acting = (userId: string) => ({ userId, organizationId });

  /** What the API does: reserve, store the copy, and submit it. */
  async function submit(body: string, userId = ada) {
    const made = await files().create(
      acting(userId),
      checkpointId,
      { fileName: 'a.txt', contentType: 'text/plain', sizeBytes: body.length },
      {
        scope: 'any',
        limit: 20,
        abandonedAfterSeconds: 900,
        refusedForSeconds: 86_400,
      },
    );

    if (!made.ok) throw new Error(made.reason);

    const key = `files/${organizationId}/${made.id}/copy`;
    await s3.send(
      new PutObjectCommand({ Bucket: where.bucket, Key: key, Body: body }),
    );
    await files().submit(acting(userId), made.id, key);

    return { id: made.id, key };
  }

  const logger = () => ({ error: vi.fn(), warn: vi.fn() });
  const options = (more: Partial<ScanOptions> = {}): ScanOptions => ({
    relay,
    uploads: createUploadScanRepository(database.runtime.db),
    storage,
    scanner: createClamAvScanner({ host: '127.0.0.1', port: clamd.port }),
    logger: logger(),
    ...more,
  });
  const record = async (id: string) =>
    (
      await rows<{
        uploaded_at: Date | null;
        object_key: string | null;
        pending_object_key: string | null;
        refused_at: Date | null;
      }>(
        'select uploaded_at, object_key, pending_object_key, refused_at from attachments where id = $1',
        [id],
      )
    )[0];
  const events = async (id: string) =>
    rows<{ type: string; actor: string; done: boolean }>(
      `select type, actor_user_id as actor, delivered_at is not null as done
       from outbox_events where payload->>'attachmentId' = $1 order by id`,
      [id],
    );
  const history = async (id: string) =>
    (
      await rows<{ type: string }>(
        'select type from activity_events where subject_id = $1',
        [id],
      )
    ).map(({ type }) => type);
  const inStorage = async (key: string) => {
    const content = await storage.read(key);
    content?.destroy();

    return content !== null;
  };

  beforeAll(async () => {
    await s3
      .send(new CreateBucketCommand({ Bucket: where.bucket }))
      .catch((error: Error) => {
        if (!error.name.startsWith('BucketAlready')) throw error;
      });
    storage = createUploadStore({ ...where, ...credentials });
    database = await createTestDatabase({ prefix: 'relaygrid_scan_it' });
    const { db } = database.runtime;
    relay = createOutboxRelay(database.relay.db);
    const person = async (name: string) => {
      const [user] = await db
        .insert(users)
        .values({ email: `${name}@example.com`, name })
        .returning();

      return user!.id;
    };
    ada = await person('ada');
    con = await person('con');
    const acme = await createOrganizationRepository(db).create(ada, {
      name: 'Acme',
      slug: 'acme',
    });

    if (!acme.ok) throw new Error('no organization');

    organizationId = acme.organization.id;
    await withContext(db, { organizationId }, (tx) =>
      tx
        .insert(memberships)
        .values({ organizationId, userId: con, role: 'contributor' }),
    );
    const initiative = await createInitiativeRepository(db).create(
      acting(ada),
      {
        name: 'Launch',
      },
    );

    if (!initiative.ok) throw new Error('no initiative');

    const workstream = await createWorkstreamRepository(db).create(
      acting(ada),
      initiative.initiative.id,
      { name: 'App' },
    );

    if (!workstream.ok) throw new Error('no workstream');

    const checkpoint = await createCheckpointRepository(db).create(
      acting(ada),
      initiative.initiative.id,
      workstream.workstream.id,
      { title: 'Scan' },
    );

    if (!checkpoint.ok) throw new Error('no checkpoint');

    checkpointId = checkpoint.checkpoint.id;
  });

  beforeEach(async () => {
    clamd = await startFakeClamd();
  });

  afterEach(async () => {
    await clamd.close();
    // Each test starts with nothing waiting.
    await rows(
      'update outbox_events set delivered_at = now() where delivered_at is null',
    );
  });

  afterAll(async () => {
    storage?.close();
    s3.destroy();
    await database?.drop();
  });

  it('publishes a clean file as the uploader’s doing', async () => {
    const { id, key } = await submit('all passed');
    expect(await record(id)).toMatchObject({ uploaded_at: null });

    await drainScans(options());

    expect(clamd.scanned.map(String)).toEqual(['all passed']);
    expect(await record(id)).toMatchObject({
      object_key: key,
      pending_object_key: null,
      refused_at: null,
    });
    expect((await record(id))!.uploaded_at).not.toBeNull();
    expect(await history(id)).toEqual(['attachment.added']);
    expect(await events(id)).toEqual([
      { type: 'attachment.submitted', actor: ada, done: true },
      { type: 'attachment.added', actor: ada, done: false },
    ]);
    expect(
      await files()
        .get(acting(con), id)
        .then((found) => found?.objectKey),
    ).toBe(key);
  });

  it('refuses an infected file and deletes its bytes', async () => {
    // Not the owner, so the membership named is the uploader's own.
    const { id, key } = await submit(eicar, con);
    const log = logger();

    await drainScans(options({ logger: log }));

    expect((await record(id))!.refused_at).not.toBeNull();
    expect(await record(id)).toMatchObject({
      uploaded_at: null,
      pending_object_key: null,
    });
    expect(await files().get(acting(ada), id)).toBeNull();
    expect(await inStorage(key)).toBe(false);
    expect(await history(id)).toEqual([]);
    expect((await events(id)).map(({ type }) => type)).toEqual([
      'attachment.submitted',
      'attachment.refused',
    ]);
    const [member] = await rows<{ id: string }>(
      'select id from memberships where user_id = $1',
      [con],
    );
    expect(log.warn).toHaveBeenCalledExactlyOnceWith(
      { attachmentId: id, organizationId, uploaderMembershipId: member!.id },
      'The virus scan refused an upload',
    );
  });

  it('keeps the file waiting while the scanner is down', async () => {
    const { id } = await submit('later');
    const { port } = clamd;
    await clamd.close();
    const retryAt = new Map<number, number>();
    const log = logger();

    await drainScans(options({ retryAt, logger: log }));
    // Passed over for a minute: not tried, and not logged again.
    await drainScans(options({ retryAt, logger: log }));

    expect(log.error).toHaveBeenCalledExactlyOnceWith(
      expect.anything(),
      'Could not scan an upload',
    );
    expect(await record(id)).toMatchObject({ uploaded_at: null });
    expect((await record(id))!.pending_object_key).not.toBeNull();

    clamd = await startFakeClamd({ port });
    await drainScans(options());
    expect(await history(id)).toEqual(['attachment.added']);
  });

  it('leaves alone a file its uploader removed first', async () => {
    const { id } = await submit('gone');
    await files().cancel(acting(ada), id);
    const log = logger();

    await drainScans(options({ logger: log }));

    expect(clamd.scanned).toEqual([]);
    expect(log.error).not.toHaveBeenCalled();
    expect((await events(id)).map(({ done }) => done)).toEqual([true]);
  });

  it('drops the file of an uploader who has left', async () => {
    const { id, key } = await submit('mine', con);
    await rows('update memberships set removed_at = now() where user_id = $1', [
      con,
    ]);

    try {
      await drainScans(options());
    } finally {
      await rows(
        'update memberships set removed_at = null where user_id = $1',
        [con],
      );
    }

    expect(await record(id)).toBeUndefined();
    expect(await inStorage(key)).toBe(false);
    expect(await history(id)).toEqual([]);
  });

  it('drops a record whose copy is not in storage', async () => {
    const { id, key } = await submit('lost');
    await storage.remove(key);
    const log = logger();

    await drainScans(options({ logger: log }));

    expect(await record(id)).toBeUndefined();
    expect(log.error).toHaveBeenCalledOnce();
  });

  it('is not taken by the loop for notifications', async () => {
    const { id } = await submit('mine to scan');

    await drainOutbox({
      relay,
      notifications: createNotificationRepository(database.runtime.db),
      logger: { ...logger(), info: vi.fn() },
    });

    expect((await events(id)).map(({ done }) => done)).toEqual([false]);
  });

  it('settles a file once, and only in its own organization', async () => {
    const { id, key } = await submit('once');
    const uploads = createUploadScanRepository(database.runtime.db);
    const other = '00000000-0000-4000-8000-000000000000';

    expect(await uploads.pending(other, id)).toBeNull();
    expect(await uploads.publish(other, id, key)).toBe(false);
    expect(await uploads.refuse(organizationId, id, `${key}-other`)).toBe(
      false,
    );
    expect(await uploads.publish(organizationId, id, key)).toBe(true);
    expect(await uploads.publish(organizationId, id, key)).toBe(false);
    expect(await uploads.refuse(organizationId, id, key)).toBe(false);
    expect(await history(id)).toEqual(['attachment.added']);
  });
});
