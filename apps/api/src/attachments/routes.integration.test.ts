import { gzipSync } from 'node:zlib';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  eicar,
  startFakeClamd,
  type FakeClamd,
} from '../testing/fake-clamd.js';
import {
  createTenantWorld,
  type TenantWorld,
} from '../testing/tenant-harness.js';

import { createClamAvScanner } from './scanner.js';
import { createS3Storage } from './storage.js';

// Against real object storage (`pnpm services:up` starts RustFS): only it can
// say what a signed address accepts.
const storage = createS3Storage({
  endpoint: process.env['S3_ENDPOINT'] ?? 'http://localhost:9000',
  region: process.env['S3_REGION'] ?? 'us-east-1',
  bucket: 'relaygrid-test',
  accessKeyId: process.env['S3_ACCESS_KEY_ID'] ?? 'relaygrid',
  secretAccessKey:
    process.env['S3_SECRET_ACCESS_KEY'] ?? 'relaygrid-local-password',
});

const webOrigin = 'http://web.test';

interface Upload {
  attachmentId: string;
  upload: { url: string; headers: Record<string, string> };
}

describe('attachments', () => {
  let world: TenantWorld;
  let org: string;
  let workstream: string;
  let assigned: string;
  let other: string;

  const post = (as: string, url: string, payload: object = {}) =>
    world.request(as, { method: 'POST', url: `${org}${url}`, payload });
  const get = (as: string, url: string) =>
    world.request(as, { url: `${org}${url}` });

  const checkpoint = async (assignees: string[]) => {
    const response = await post('ada', `${workstream}/checkpoints`, {
      title: 'Testing',
      assigneeUserIds: assignees.map((name) => world.user(name).id),
    });

    return (response.json() as { checkpoint: { id: string } }).checkpoint.id;
  };
  const file = (name: string, body: string) => ({
    fileName: name,
    contentType: 'text/plain',
    sizeBytes: body.length,
  });
  const start = async (as: string, to: string, name: string, body: string) => {
    const response = await post(
      as,
      `/checkpoints/${to}/attachments`,
      file(name, body),
    );

    expect(response.statusCode).toBe(201);

    return response.json() as Upload;
  };
  const put = async (
    { upload }: Upload,
    body: string,
    headers = upload.headers,
  ) => (await fetch(upload.url, { method: 'PUT', headers, body })).status;
  const download = async (id: string) => {
    const response = await get('vic', `/attachments/${id}/download`);

    expect(response.statusCode).toBe(200);

    return (response.json() as { url: string }).url;
  };
  const listed = async (as: string, of: string) =>
    (
      (await get(as, `/checkpoints/${of}/attachments`)).json() as {
        items: { fileName: string; uploadedByUserId: string | null }[];
      }
    ).items;

  beforeAll(async () => {
    await storage.createBucket(webOrigin);
    world = await createTenantWorld({ storage });
    org = `/v1/orgs/${world.acme.slug}`;
    const initiative = (
      (await post('ada', '/initiatives', { name: 'Launch' })).json() as {
        initiative: { id: string };
      }
    ).initiative.id;
    const made = await post('ada', `/initiatives/${initiative}/workstreams`, {
      name: 'App',
    });
    workstream = `/initiatives/${initiative}/workstreams/${(made.json() as { workstream: { id: string } }).workstream.id}`;
    assigned = await checkpoint(['con']);
    other = await checkpoint(['oli']);
  });

  afterAll(async () => {
    await world?.close();
    storage.close();
  });

  it('goes to storage, is confirmed, and downloads under its name', async () => {
    const upload = await start('con', assigned, 'run é.txt', 'all passed');

    expect(await put(upload, 'all passed')).toBe(200);
    expect(await listed('con', assigned)).toEqual([]);

    const done = await post(
      'con',
      `/attachments/${upload.attachmentId}/complete`,
    );
    expect(done.statusCode).toBe(200);
    expect(done.body).not.toContain('files/');

    // Another member sees the file, not who added it.
    expect(await listed('vic', assigned)).toMatchObject([
      { fileName: 'run é.txt', uploadedByUserId: null },
    ]);
    expect(await listed('oli', assigned)).toMatchObject([
      { uploadedByUserId: world.user('con').id },
    ]);

    // The upload address still works, but no longer reaches the file.
    expect(await put(upload, 'all FAILED')).toBe(200);
    await post('con', `/attachments/${upload.attachmentId}/complete`);

    const response = await fetch(await download(upload.attachmentId));
    expect(await response.text()).toBe('all passed');
    expect(response.headers.get('content-disposition')).toBe(
      'attachment; filename="run _.txt"; filename*=UTF-8\'\'run%20%C3%A9.txt',
    );

    const activity = await world.database.owner.pool.query(
      `select type from activity_events where subject_id = $1`,
      [upload.attachmentId],
    );
    expect(activity.rows).toEqual([{ type: 'attachment.added' }]);
  });

  it('lets the web origin, and no other, upload from a browser', async () => {
    const upload = await start('ada', other, 'cors.txt', 'x');
    const preflight = (origin: string) =>
      fetch(upload.upload.url, {
        method: 'OPTIONS',
        headers: {
          origin,
          'access-control-request-method': 'PUT',
          'access-control-request-headers': 'content-type',
        },
      });

    const allowed = await preflight(webOrigin);
    expect(allowed.status).toBe(200);
    expect(allowed.headers.get('access-control-allow-origin')).toBe(webOrigin);
    expect(
      (await preflight('http://elsewhere.test')).headers.get(
        'access-control-allow-origin',
      ),
    ).toBeNull();

    await post('ada', `/attachments/${upload.attachmentId}/cancel`);
  });

  it('gives back the place of an upload that was cancelled, only to who started it', async () => {
    const upload = await start('ada', other, 'gone.txt', 'x');
    const cancel = async (as: string) =>
      (await post(as, `/attachments/${upload.attachmentId}/cancel`)).statusCode;

    expect(await cancel('oli')).toBe(404);
    expect(await cancel('ada')).toBe(204);
    expect(await cancel('ada')).toBe(404);
    expect(
      (await post('ada', `/attachments/${upload.attachmentId}/complete`))
        .statusCode,
    ).toBe(404);

    // A confirmed file is deleted, not cancelled.
    const kept = await start('ada', other, 'kept.txt', 'x');
    await put(kept, 'x');
    await post('ada', `/attachments/${kept.attachmentId}/complete`);
    expect(
      (await post('ada', `/attachments/${kept.attachmentId}/cancel`))
        .statusCode,
    ).toBe(404);
  });

  it('takes only the size and type that were asked for', async () => {
    const upload = await start('ada', other, 'a.txt', 'short');

    expect(await put(upload, 'much longer than asked')).toBe(403);
    expect(await put(upload, 'short', { 'content-type': 'text/html' })).toBe(
      403,
    );

    const done = await post(
      'ada',
      `/attachments/${upload.attachmentId}/complete`,
    );
    expect(done.statusCode).toBe(400);
  });

  it('drops a Content-Encoding the uploader added', async () => {
    const packed = gzipSync(Buffer.alloc(100_000, 'a'));
    const made = await post('ada', `/checkpoints/${other}/attachments`, {
      fileName: 'packed.txt',
      contentType: 'text/plain',
      sizeBytes: packed.length,
    });
    const { attachmentId, upload } = made.json() as Upload;
    const sent = await fetch(upload.url, {
      method: 'PUT',
      headers: { ...upload.headers, 'content-encoding': 'gzip' },
      body: new Uint8Array(packed),
    });
    expect(sent.status).toBe(200);
    await post('ada', `/attachments/${attachmentId}/complete`);

    const response = await fetch(await download(attachmentId));
    expect(response.headers.get('content-encoding')).toBeNull();
    expect((await response.arrayBuffer()).byteLength).toBe(packed.length);
  });

  it('keeps the records inside their organization in the database', async () => {
    const client = await world.database.runtime.pool.connect();

    try {
      await client.query('begin');
      await client.query(`select set_config('app.organization_id', $1, true)`, [
        world.bolt.id,
      ]);
      expect((await client.query('select id from attachments')).rows).toEqual(
        [],
      );
      await expect(
        client.query(
          `insert into attachments (organization_id, checkpoint_id, file_name,
             content_type, size_bytes, uploaded_by_membership_id)
           values ($1, $2, 'a.txt', 'text/plain', 1, gen_random_uuid())`,
          [world.acme.id, assigned],
        ),
      ).rejects.toThrow(/row-level security/);
    } finally {
      await client.query('rollback');
      client.release();
    }
  });

  it('refuses what the rules refuse', async () => {
    const add = (as: string, to: string, body: object) =>
      post(as, `/checkpoints/${to}/attachments`, body).then(
        (response) => response.statusCode,
      );
    const good = file('a.txt', 'x');

    expect(await add('vic', assigned, good)).toBe(403);
    expect(await add('con', other, good)).toBe(403);
    for (const bad of [
      { ...good, fileName: 'a.html' },
      { ...good, fileName: '../a.txt' },
      { ...good, fileName: 'a\u202Etxt.txt' },
      { ...good, contentType: 'text/html', fileName: 'a.html' },
      { ...good, sizeBytes: 10 * 1024 * 1024 + 1 },
    ]) {
      expect(await add('ada', other, bad)).toBe(400);
    }

    // Only whoever started an upload confirms it.
    const upload = await start('ada', assigned, 'mine.txt', 'x');
    await put(upload, 'x');
    const taken = await post(
      'oli',
      `/attachments/${upload.attachmentId}/complete`,
    );
    expect(taken.statusCode).toBe(404);
  });

  it('holds twenty files to a checkpoint, however they are asked for', async () => {
    const full = await checkpoint([]);
    const answers = await Promise.all(
      Array.from({ length: 22 }, () =>
        post('ada', `/checkpoints/${full}/attachments`, file('a.txt', 'x')),
      ),
    );

    expect(answers.filter((answer) => answer.statusCode === 201)).toHaveLength(
      20,
    );
    expect(answers.filter((answer) => answer.statusCode === 409)).toHaveLength(
      2,
    );

    // Uploads that were never finished give their places back.
    await world.database.owner.pool.query(
      `update attachments set created_at = now() - interval '16 minutes'
       where checkpoint_id = $1`,
      [full],
    );
    await start('ada', full, 'a.txt', 'x');
  });

  it('is deleted by an owner or operator, from storage too', async () => {
    const to = await checkpoint(['con']);
    const upload = await start('con', to, 'gone.txt', 'x');
    await put(upload, 'x');
    const url = `/attachments/${upload.attachmentId}`;
    await post('con', `${url}/complete`);
    const address = await download(upload.attachmentId);
    const remove = (as: string) =>
      world.request(as, { method: 'DELETE', url: `${org}${url}` });

    expect((await remove('con')).statusCode).toBe(403);
    expect((await remove('oli')).statusCode).toBe(204);
    expect((await remove('oli')).statusCode).toBe(404);
    expect((await get('ada', `${url}/download`)).statusCode).toBe(404);
    expect((await fetch(address)).status).toBe(404);
  });
});

// Real storage, and a stand-in for the scanner.
describe('attachments with a virus scanner', () => {
  let world: TenantWorld;
  let clamd: FakeClamd;
  let org: string;
  let files: string;

  const post = (url: string, payload: object = {}) =>
    world.request('ada', { method: 'POST', url: `${org}${url}`, payload });
  const made = async (url: string, payload: object, key: string) =>
    ((await post(url, payload)).json() as Record<string, { id: string }>)[key]!
      .id;

  const send = async (body: string) => {
    const started = await post(files, {
      fileName: 'a.txt',
      contentType: 'text/plain',
      sizeBytes: body.length,
    });
    const { attachmentId, upload } = started.json() as Upload;
    const sent = await fetch(upload.url, {
      method: 'PUT',
      headers: upload.headers,
      body,
    });
    expect(sent.status).toBe(200);

    return attachmentId;
  };
  const complete = (id: string) => post(`/attachments/${id}/complete`);
  const isThere = async (id: string) => {
    const list = await world.request('ada', { url: `${org}${files}` });
    const download = await world.request('ada', {
      url: `${org}/attachments/${id}/download`,
    });

    return [
      (list.json() as { items: { id: string }[] }).items.some(
        (item) => item.id === id,
      ),
      download.statusCode,
    ];
  };

  beforeAll(async () => {
    await storage.createBucket(webOrigin);
    clamd = await startFakeClamd();
    world = await createTenantWorld({
      storage,
      scanner: createClamAvScanner({ host: '127.0.0.1', port: clamd.port }),
    });
    org = `/v1/orgs/${world.acme.slug}`;
    const initiative = `/initiatives/${await made('/initiatives', { name: 'Launch' }, 'initiative')}`;
    const workstream = `${initiative}/workstreams/${await made(`${initiative}/workstreams`, { name: 'App' }, 'workstream')}`;
    files = `/checkpoints/${await made(`${workstream}/checkpoints`, { title: 'Scan' }, 'checkpoint')}/attachments`;
  });

  afterAll(async () => {
    await world?.close();
    await clamd?.close();
  });

  it('adds a clean file, after the scanner saw all of it', async () => {
    const id = await send('all passed');

    expect((await complete(id)).statusCode).toBe(200);
    expect(clamd.scanned.at(-1)!.toString()).toBe('all passed');
    expect(await isThere(id)).toEqual([true, 200]);
  });

  it('never lists or serves an infected file', async () => {
    const id = await send(eicar);

    expect((await complete(id)).statusCode).toBe(422);
    expect(await isThere(id)).toEqual([false, 404]);
    // Its bytes are gone, so trying again finds nothing.
    expect((await complete(id)).statusCode).toBe(400);
    expect((await post(`/attachments/${id}/cancel`)).statusCode).toBe(204);
  });

  it('holds a file back while the scanner is down, and takes it afterwards', async () => {
    const id = await send('later');
    const { port } = clamd;
    await clamd.close();

    expect((await complete(id)).statusCode).toBe(503);
    expect(await isThere(id)).toEqual([false, 404]);

    clamd = await startFakeClamd({ port });
    expect((await complete(id)).statusCode).toBe(200);
    expect(await isThere(id)).toEqual([true, 200]);
  });
});
