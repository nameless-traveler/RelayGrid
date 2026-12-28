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

  function createServer(role = 'contributor') {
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
      remove: vi.fn(() => Promise.resolve()),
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
    expect(storage.remove).toHaveBeenCalledTimes(1);

    // The record cannot be confirmed, so the copy goes.
    storage.keep.mockResolvedValue(record);
    attachments.confirm.mockRejectedValueOnce(new Error('down'));
    expect((await complete()).statusCode).toBe(500);
    attachments.confirm.mockResolvedValueOnce(null);
    expect((await complete()).statusCode).toBe(404);

    // Another request was first, so this copy goes.
    attachments.confirm.mockResolvedValue(record);
    expect((await complete()).statusCode).toBe(200);
    expect(storage.remove).toHaveBeenCalledTimes(4);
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
