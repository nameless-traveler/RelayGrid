import { Readable } from 'node:stream';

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

  function createServer(role = 'contributor', { scanning = false } = {}) {
    const attachments = {
      list: vi.fn(),
      get: vi.fn(),
      create: vi.fn(),
      findOwn: vi.fn(),
      confirm: vi.fn(),
      cancel: vi.fn(),
      remove: vi.fn(),
    };
    const storage = {
      uploadUrl: vi.fn(() => Promise.resolve('http://storage.test/up')),
      downloadUrl: vi.fn(() => Promise.resolve('http://storage.test/down')),
      keep: vi.fn(),
      read: vi.fn(() => Promise.resolve(Readable.from(['x']))),
      remove: vi.fn<(key: string) => Promise<void>>(() => Promise.resolve()),
    };
    const scanner = { scan: vi.fn() };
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
        ...(scanning && { scanner }),
      } as unknown as AttachmentRoutesOptions,
    });
    servers.add(server);

    return { server, attachments, storage, scanner };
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

  it('confirms only what arrived as it was asked for', async () => {
    const { server, attachments, storage } = createServer('owner');
    const complete = () =>
      server.inject({ method: 'POST', url: `${one}/complete` });

    attachments.findOwn.mockResolvedValueOnce(null);
    expect((await complete()).statusCode).toBe(404);

    attachments.findOwn.mockResolvedValue({ ...record, confirmed: false });
    // The same upload, confirmed by a request just before this one.
    storage.keep.mockResolvedValueOnce(null);
    attachments.findOwn
      .mockResolvedValueOnce({ ...record, confirmed: false })
      .mockResolvedValueOnce({ ...record, confirmed: true });
    expect((await complete()).statusCode).toBe(200);
    storage.keep.mockResolvedValueOnce(null);
    expect((await complete()).statusCode).toBe(400);
    storage.keep.mockResolvedValueOnce({ ...record, sizeBytes: 2 });
    expect((await complete()).statusCode).toBe(400);
    // The copy of the wrong size, and the upload it came from.
    expect(storage.remove).toHaveBeenCalledTimes(2);

    // The record cannot be confirmed, so the copy goes.
    storage.keep.mockResolvedValue(record);
    attachments.confirm.mockRejectedValueOnce(new Error('down'));
    expect((await complete()).statusCode).toBe(500);
    attachments.confirm.mockResolvedValueOnce(null);
    expect((await complete()).statusCode).toBe(404);

    // Another request was first, so this copy goes.
    attachments.confirm.mockResolvedValue(record);
    expect((await complete()).statusCode).toBe(200);
    // Three more copies, and the upload only once one request has succeeded.
    expect(storage.remove).toHaveBeenCalledTimes(6);
    expect(storage.remove).toHaveBeenLastCalledWith(
      `incoming/${organizationId}/${id}`,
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

  describe('with a virus scanner', () => {
    const incoming = `incoming/${organizationId}/${id}`;

    function arrived() {
      const made = createServer('owner', { scanning: true });
      made.attachments.findOwn.mockResolvedValue({
        ...record,
        confirmed: false,
      });
      made.attachments.confirm.mockImplementation((_, __, objectKey) =>
        Promise.resolve({ ...record, objectKey }),
      );
      made.storage.keep.mockResolvedValue(record);
      const complete = () =>
        made.server.inject({ method: 'POST', url: `${one}/complete` });
      const copy = () => made.storage.keep.mock.calls[0]![1] as string;

      return { ...made, complete, copy };
    }

    it('says so on the list', async () => {
      const { server, attachments } = createServer('viewer', {
        scanning: true,
      });
      attachments.list.mockResolvedValue([]);

      expect((await server.inject(list)).json()).toEqual({
        items: [],
        virusScanning: true,
      });
    });

    it('scans the copy that becomes the file, then confirms it', async () => {
      const { complete, copy, storage, scanner, attachments } = arrived();
      scanner.scan.mockResolvedValue('clean');

      expect((await complete()).statusCode).toBe(200);
      expect(storage.read).toHaveBeenCalledWith(copy());
      expect(attachments.confirm.mock.calls[0]![2]).toBe(copy());
      expect(storage.remove.mock.calls).toEqual([[incoming]]);
    });

    it('refuses an infected file and removes its bytes', async () => {
      const { complete, copy, storage, scanner, attachments } = arrived();
      scanner.scan.mockResolvedValue('infected');

      const response = await complete();

      expect(response.statusCode).toBe(422);
      expect(response.json()).toMatchObject({
        error: { code: 'file_infected' },
      });
      expect(attachments.confirm).not.toHaveBeenCalled();
      expect(storage.remove.mock.calls).toEqual([[copy()], [incoming]]);
    });

    it.each(['scan', 'read'])(
      'adds nothing when the %s fails, and keeps the upload for another try',
      async (step) => {
        const { complete, copy, storage, scanner, attachments } = arrived();
        const down = new Error('down');
        if (step === 'scan') scanner.scan.mockRejectedValue(down);
        else storage.read.mockRejectedValue(down);
        // Even when the copy cannot be removed either.
        storage.remove.mockRejectedValueOnce(down);

        const response = await complete();

        expect(response.statusCode).toBe(503);
        expect(response.json()).toMatchObject({
          error: { code: 'scan_unavailable' },
        });
        expect(attachments.confirm).not.toHaveBeenCalled();
        expect(storage.remove.mock.calls).toEqual([[copy()]]);
      },
    );
  });

  it('frees the place of a failed upload, even when storage does not answer', async () => {
    const { server, attachments, storage } = createServer();
    const cancel = () =>
      server.inject({ method: 'POST', url: `${one}/cancel` });
    attachments.cancel.mockResolvedValueOnce(false).mockResolvedValue(true);
    storage.remove.mockRejectedValueOnce(new Error('down'));

    expect((await cancel()).statusCode).toBe(404);
    expect(storage.remove).not.toHaveBeenCalled();
    expect((await cancel()).statusCode).toBe(204);
    expect((await cancel()).statusCode).toBe(204);
    expect(storage.remove).toHaveBeenLastCalledWith(
      `incoming/${organizationId}/${id}`,
    );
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
