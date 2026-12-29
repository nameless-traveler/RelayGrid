import { createLogger } from '@relaygrid/observability';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { AuthPort } from '../auth/port.js';
import type { OrganizationService } from '../organizations/port.js';
import { createApiServer } from '../server.js';

import type { AttachmentRoutesOptions } from './routes.js';

const id = '22222222-2222-4222-8222-222222222222';
const one = `/v1/orgs/acme/attachments/${id}`;
const list = `/v1/orgs/acme/checkpoints/${id}/attachments`;
const organizationId = '11111111-1111-4111-8111-111111111111';

const record = {
  id,
  status: 'ready' as const,
  checkpointId: id,
  fileName: 'a.txt',
  contentType: 'text/plain',
  sizeBytes: 1,
  uploadedByUserId: 'someone-else',
  createdAt: new Date('2027-01-01T00:00:00Z'),
  objectKey: 'files/secret',
};
const file = { fileName: 'a.txt', contentType: 'text/plain', sizeBytes: 1 };

describe('attachment routes', () => {
  const servers = new Set<ReturnType<typeof createApiServer>>();

  function createServer(role = 'contributor', { virusScanning = false } = {}) {
    const attachments = {
      list: vi.fn(),
      get: vi.fn(),
      create: vi.fn(),
      findOwn: vi.fn(),
      submit: vi.fn(),
      confirm: vi.fn(),
      cancel: vi.fn(),
      remove: vi.fn(),
    };
    const storage = {
      uploadUrl: vi.fn(() => Promise.resolve('http://storage.test/up')),
      downloadUrl: vi.fn(() => Promise.resolve('http://storage.test/down')),
      keep: vi.fn(),
      remove: vi.fn<(key: string) => Promise<void>>(() => Promise.resolve()),
    };
    const auth: AuthPort = {
      handle: () => Promise.resolve(new Response('ok')),
      getSession: () =>
        Promise.resolve({
          user: { id: 'user-1', email: 'a@example.com', name: 'A' },
          session: { id: 's', expiresAt: new Date('2030-01-01T00:00:00Z') },
        }),
    };
    const server = createApiServer({
      logger: createLogger({ level: 'silent', service: 'api' }),
      auth,
      organizations: {
        findForMember: vi.fn(() =>
          Promise.resolve({
            id: organizationId,
            name: 'Acme',
            slug: 'acme',
            role,
          }),
        ),
      } as unknown as OrganizationService,
      files: {
        attachments,
        storage,
        virusScanning,
      } as unknown as AttachmentRoutesOptions,
    });
    servers.add(server);

    return { server, attachments, storage };
  }

  afterEach(async () => {
    await Promise.all([...servers].map((server) => server.close()));
    servers.clear();
  });

  it('lists without the storage key or another uploader', async () => {
    const { server, attachments } = createServer('viewer');
    attachments.list.mockResolvedValueOnce([record]).mockResolvedValue(null);

    const found = await server.inject(list);
    expect(found.body).not.toContain('secret');
    expect(found.json()).toMatchObject({
      items: [{ uploadedByUserId: null }],
      virusScanning: false,
    });
    expect((await server.inject(list)).statusCode).toBe(404);
  });

  it.each([
    [{ ok: true, id }, 201],
    [{ ok: false, reason: 'not_assigned' }, 403],
    [{ ok: false, reason: 'full' }, 409],
    [{ ok: false, reason: 'not_found' }, 404],
  ])('answers a new upload that is %j with %i', async (result, status) => {
    const { server, attachments } = createServer();
    attachments.create.mockResolvedValue(result);

    const response = await server.inject({
      method: 'POST',
      url: list,
      payload: file,
    });

    expect(response.statusCode).toBe(status);
    expect(attachments.create.mock.calls[0]![3]).toMatchObject({
      scope: 'assigned',
    });
  });

  const reserved = { ...record, state: 'reserved' };
  const ready = { ...record, state: 'ready' };
  const incoming = `incoming/${organizationId}/${id}`;

  it('confirms only what arrived as it was asked for', async () => {
    const { server, attachments, storage } = createServer('owner');
    const complete = () =>
      server.inject({ method: 'POST', url: `${one}/complete` });

    attachments.findOwn.mockResolvedValueOnce(null);
    expect((await complete()).statusCode).toBe(404);

    attachments.findOwn.mockResolvedValue(reserved);
    // The same upload, confirmed by a request just before this one.
    storage.keep.mockResolvedValueOnce(null);
    attachments.findOwn
      .mockResolvedValueOnce(reserved)
      .mockResolvedValueOnce(ready);
    expect((await complete()).json()).toMatchObject({
      attachment: { status: 'ready' },
    });
    storage.keep.mockResolvedValueOnce(null);
    expect((await complete()).statusCode).toBe(400);
    storage.keep.mockResolvedValueOnce({ ...record, sizeBytes: 2 });
    expect((await complete()).statusCode).toBe(400);
    // The copy of the wrong size, and the upload it came from.
    expect(storage.remove).toHaveBeenCalledTimes(2);

    // The record cannot be confirmed, so the copy goes.
    storage.keep.mockResolvedValue(record);
    const copy = () => storage.keep.mock.calls.at(-1)![1] as string;
    attachments.confirm.mockRejectedValueOnce(new Error('down'));
    expect((await complete()).statusCode).toBe(500);
    expect(storage.remove).toHaveBeenLastCalledWith(copy());
    attachments.confirm.mockResolvedValueOnce(null);
    expect((await complete()).statusCode).toBe(404);
    expect(storage.remove).toHaveBeenLastCalledWith(copy());

    // Another request was first, so this copy goes, and then the upload.
    attachments.confirm.mockResolvedValueOnce(record);
    attachments.findOwn
      .mockResolvedValueOnce(reserved)
      .mockResolvedValueOnce(ready);
    storage.remove.mockClear();
    expect((await complete()).statusCode).toBe(200);
    expect(storage.remove.mock.calls).toEqual([[copy()], [incoming]]);

    // This copy became the file: it stays.
    attachments.confirm.mockImplementationOnce((_, __, objectKey) =>
      Promise.resolve({ ...record, objectKey }),
    );
    attachments.findOwn
      .mockResolvedValueOnce(reserved)
      .mockResolvedValueOnce(ready);
    storage.remove.mockClear();
    expect((await complete()).statusCode).toBe(200);
    expect(storage.remove.mock.calls).toEqual([[incoming]]);

    // Deleted between the confirmation and the answer.
    attachments.confirm.mockResolvedValueOnce(record);
    attachments.findOwn
      .mockResolvedValueOnce(reserved)
      .mockResolvedValueOnce(null);
    expect((await complete()).statusCode).toBe(404);
  });

  describe('with a virus scanner', () => {
    function arrived() {
      const made = createServer('owner', { virusScanning: true });
      made.storage.keep.mockResolvedValue(record);
      made.attachments.findOwn
        .mockResolvedValueOnce(reserved)
        .mockResolvedValue({ ...record, state: 'checking' });
      const complete = () =>
        made.server.inject({ method: 'POST', url: `${one}/complete` });
      const copy = () => made.storage.keep.mock.calls[0]![1] as string;

      return { ...made, complete, copy };
    }

    it('says so on the list', async () => {
      const { server, attachments } = createServer('viewer', {
        virusScanning: true,
      });
      attachments.list.mockResolvedValue([]);

      expect((await server.inject(list)).json()).toEqual({
        items: [],
        virusScanning: true,
      });
    });

    it('leaves the copy for the worker and answers checking', async () => {
      const { complete, copy, attachments, storage } = arrived();
      attachments.submit.mockResolvedValue(true);

      const response = await complete();

      expect(response.json()).toMatchObject({
        attachment: { status: 'checking' },
      });
      expect(response.body).not.toContain('files/');
      expect(attachments.submit.mock.calls[0]![2]).toBe(copy());
      expect(attachments.confirm).not.toHaveBeenCalled();
      // The copy stays; the upload it came from does not.
      expect(storage.remove.mock.calls).toEqual([[incoming]]);
    });

    it('drops the copy of a request that was second', async () => {
      const { complete, copy, attachments, storage } = arrived();
      attachments.submit.mockResolvedValue(false);

      expect((await complete()).statusCode).toBe(200);
      expect(storage.remove.mock.calls).toEqual([[copy()], [incoming]]);
    });

    it('answers 404 when the reservation is gone', async () => {
      const { complete, copy, attachments, storage } = arrived();
      attachments.submit.mockResolvedValue(null);

      expect((await complete()).statusCode).toBe(404);
      expect(storage.remove.mock.calls).toEqual([[copy()]]);
    });

    it.each(['checking', 'refused'])(
      'answers a file that is %s as it stands',
      async (state) => {
        const { server, attachments, storage } = createServer('owner', {
          virusScanning: true,
        });
        attachments.findOwn.mockResolvedValue({ ...record, state });

        const response = await server.inject({
          method: 'POST',
          url: `${one}/complete`,
        });

        expect(response.json()).toMatchObject({
          attachment: { status: state },
        });
        expect(storage.keep).not.toHaveBeenCalled();
      },
    );
  });

  it('signs a download only for a file that is there', async () => {
    const { server, attachments } = createServer('viewer');
    attachments.get.mockResolvedValueOnce(record).mockResolvedValue(null);

    expect((await server.inject(`${one}/download`)).json()).toMatchObject({
      url: 'http://storage.test/down',
    });
    expect((await server.inject(`${one}/download`)).statusCode).toBe(404);
  });

  it('frees the place of a failed upload, even when storage does not answer', async () => {
    const { server, attachments, storage } = createServer();
    const cancel = () =>
      server.inject({ method: 'POST', url: `${one}/cancel` });
    attachments.cancel
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ pendingObjectKey: null })
      .mockResolvedValueOnce({ pendingObjectKey: null })
      .mockResolvedValue({ pendingObjectKey: 'files/waiting' });
    storage.remove.mockRejectedValueOnce(new Error('down'));

    expect((await cancel()).statusCode).toBe(404);
    expect(storage.remove).not.toHaveBeenCalled();
    expect((await cancel()).statusCode).toBe(204);
    expect((await cancel()).statusCode).toBe(204);
    expect(storage.remove).toHaveBeenLastCalledWith(incoming);
    // One waiting for its scan: the copy goes too.
    expect((await cancel()).statusCode).toBe(204);
    expect(storage.remove).toHaveBeenLastCalledWith('files/waiting');
  });

  it('deletes, even when storage does not answer', async () => {
    const { server, attachments, storage } = createServer('operator');
    const remove = () => server.inject({ method: 'DELETE', url: one });
    attachments.remove.mockResolvedValueOnce(null).mockResolvedValue('files/k');
    storage.remove.mockRejectedValueOnce(new Error('down'));

    expect((await remove()).statusCode).toBe(404);
    expect((await remove()).statusCode).toBe(204);
    expect((await remove()).statusCode).toBe(204);
  });
});
