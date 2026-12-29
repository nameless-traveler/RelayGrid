import { randomUUID } from 'node:crypto';
import type { Readable } from 'node:stream';

import {
  createAttachmentBodySchema,
  maxAttachmentsPerCheckpoint,
} from '@relaygrid/contracts';
import type { Attachment, AttachmentRepository } from '@relaygrid/db';
import type { FastifyInstance, FastifyRequest } from 'fastify';

import {
  ApiError,
  conflict,
  forbidden,
  notFound,
  validationFailed,
} from '../http/errors.js';
import { readIdParam } from '../http/params.js';
import { parseRequest } from '../http/validation.js';
import { getTenant, requireRole } from '../organizations/context.js';

import type { VirusScanner } from './scanner.js';
import type { ObjectStorage } from './storage.js';

/** How long a signed address works. */
export const uploadSeconds = 5 * 60;
export const downloadSeconds = 5 * 60;
/** When an unconfirmed upload stops counting against the checkpoint's limit. */
const abandonedAfterSeconds = 15 * 60;

export interface AttachmentRoutesOptions {
  readonly attachments: AttachmentRepository;
  readonly storage: ObjectStorage;
  /** Without one, uploads are not scanned; production has one. */
  readonly scanner?: VirusScanner | undefined;
}

const contextOf = (request: FastifyRequest) => {
  const { organization, member } = getTenant(request);

  return { userId: member.userId, organizationId: organization.id };
};

/** Owners and operators add anywhere; a contributor only where assigned. */
const scopeOf = (request: FastifyRequest) =>
  getTenant(request).member.role === 'contributor' ? 'assigned' : 'any';

/** Who uploaded follows the privacy rule (`organizations/privacy.ts`). */
function shown(request: FastifyRequest, attachment: Attachment) {
  const { member } = getTenant(request);
  const { id, checkpointId, fileName, contentType, sizeBytes, createdAt } =
    attachment;
  const seesAll = member.role === 'owner' || member.role === 'operator';

  // Field by field: the stored key is not part of a response.
  return {
    id,
    checkpointId,
    fileName,
    contentType,
    sizeBytes,
    createdAt,
    uploadedByUserId:
      seesAll || attachment.uploadedByUserId === member.userId
        ? attachment.uploadedByUserId
        : null,
  };
}

/** The only key an upload address can write. */
const incomingKey = (organizationId: string, id: string) =>
  `incoming/${organizationId}/${id}`;

const expiresIn = (seconds: number) =>
  new Date(Date.now() + seconds * 1000).toISOString();

const fileNotFound = () => notFound('Attachment not found.');

/**
 * Files on checkpoints under `/v1/orgs/:orgSlug`. Every member lists and
 * downloads them. Call this inside the scoped plugin of
 * `registerOrganizationRoutes`.
 */
export function registerAttachmentRoutes(
  scope: FastifyInstance,
  { attachments, storage, scanner }: AttachmentRoutesOptions,
): void {
  const add = {
    preHandler: requireRole('owner', 'operator', 'contributor'),
  };
  const remove = { preHandler: requireRole('owner', 'operator') };
  const idOf = (request: FastifyRequest) =>
    readIdParam(request, 'attachmentId', 'Attachment not found.');
  const checkpointOf = (request: FastifyRequest) =>
    readIdParam(request, 'checkpointId', 'Checkpoint not found.');

  /** Removes bytes nobody may reach. A failure is logged, not answered. */
  const discard = async (request: FastifyRequest, key: string) => {
    try {
      await storage.remove(key);
    } catch (error) {
      request.log.error(
        { err: error, attachmentId: idOf(request) },
        'A refused or finished upload is still in storage',
      );
    }
  };

  /** Lets only a file the scanner calls clean become an attachment. */
  async function requireClean(
    request: FastifyRequest,
    scanner: VirusScanner,
    incoming: string,
    copy: string,
  ) {
    let content: Readable | undefined;
    let verdict;

    try {
      content = await storage.read(copy);
      verdict = await scanner.scan(content);
    } catch (error) {
      // The upload stays, so that confirming can be tried again.
      await discard(request, copy);
      const failure = new ApiError(
        503,
        'scan_unavailable',
        'The file could not be checked for viruses. Try again later.',
      );
      failure.cause = error;
      throw failure;
    } finally {
      content?.destroy();
    }

    if (verdict === 'infected') {
      request.log.warn(
        {
          attachmentId: idOf(request),
          organizationId: contextOf(request).organizationId,
        },
        'The virus scan refused an upload',
      );
      await discard(request, copy);
      await discard(request, incoming);
      throw new ApiError(
        422,
        'file_infected',
        'The virus scan found a threat in the file, so it was not added.',
      );
    }
  }

  scope.get('/checkpoints/:checkpointId/attachments', async (request) => {
    const found = await attachments.list(
      contextOf(request),
      checkpointOf(request),
    );

    if (!found) throw notFound('Checkpoint not found.');

    return {
      items: found.map((item) => shown(request, item)),
      virusScanning: scanner !== undefined,
    };
  });

  scope.post(
    '/checkpoints/:checkpointId/attachments',
    add,
    async (request, reply) => {
      const context = contextOf(request);
      const checkpointId = checkpointOf(request);
      const file = parseRequest(createAttachmentBodySchema, request.body);
      const result = await attachments.create(context, checkpointId, file, {
        scope: scopeOf(request),
        limit: maxAttachmentsPerCheckpoint,
        abandonedAfterSeconds,
      });

      if (!result.ok) {
        if (result.reason === 'not_assigned') {
          throw forbidden(
            'Contributors add files only to checkpoints assigned to them.',
          );
        }

        if (result.reason === 'full') {
          throw conflict(
            'attachment_limit_reached',
            `A checkpoint holds at most ${maxAttachmentsPerCheckpoint} files.`,
          );
        }

        throw notFound('Checkpoint not found.');
      }

      const url = await storage.uploadUrl(
        incomingKey(context.organizationId, result.id),
        file,
        uploadSeconds,
      );

      return reply.code(201).send({
        attachmentId: result.id,
        upload: {
          url,
          headers: { 'content-type': file.contentType },
          expiresAt: expiresIn(uploadSeconds),
        },
      });
    },
  );

  // After the `PUT`: only now does anyone see the file.
  scope.post('/attachments/:attachmentId/complete', add, async (request) => {
    const context = contextOf(request);
    const id = idOf(request);
    const own = await attachments.findOwn(context, id, scopeOf(request));

    if (!own) throw fileNotFound();

    // A new key for each attempt, so a later upload through the same address
    // cannot replace a file that was already confirmed.
    const key = `files/${context.organizationId}/${id}/${randomUUID()}`;
    const incoming = incomingKey(context.organizationId, id);

    if (!own.confirmed) {
      const arrived = await storage.keep(incoming, key, own.contentType);

      if (!arrived || arrived.sizeBytes !== own.sizeBytes) {
        if (arrived) {
          await storage.remove(key);
          await discard(request, incoming);
        }

        // A second request for the same upload finds the first one's work.
        const now = await attachments.findOwn(context, id, scopeOf(request));

        if (now?.confirmed) return { attachment: shown(request, now) };

        throw validationFailed([{ path: 'upload', code: 'missing' }]);
      }

      // The copy, which the upload address cannot change after the scan.
      if (scanner) await requireClean(request, scanner, incoming, key);
    }

    let confirmed;

    try {
      confirmed = await attachments.confirm(context, id, key);
    } catch (error) {
      if (!own.confirmed) await storage.remove(key);

      throw error;
    }

    // This copy is the file only if this request confirmed it.
    if (!own.confirmed && confirmed?.objectKey !== key) {
      await storage.remove(key);
    }

    if (!confirmed) throw fileNotFound();
    if (!own.confirmed) await discard(request, incoming);

    return { attachment: shown(request, confirmed) };
  });

  // A failed upload gives its place back instead of waiting out the 15 minutes.
  scope.post(
    '/attachments/:attachmentId/cancel',
    add,
    async (request, reply) => {
      const context = contextOf(request);
      const id = idOf(request);

      if (!(await attachments.cancel(context, id))) throw fileNotFound();

      // Best effort: the storage rule removes unconfirmed uploads in a day.
      try {
        await storage.remove(incomingKey(context.organizationId, id));
      } catch (error) {
        request.log.warn(
          { err: error, attachmentId: id },
          'A cancelled upload is still in storage',
        );
      }

      return reply.code(204).send();
    },
  );

  scope.get('/attachments/:attachmentId/download', async (request) => {
    const context = contextOf(request);
    const found = await attachments.get(context, idOf(request));

    if (!found) throw fileNotFound();

    return {
      url: await storage.downloadUrl(
        found.objectKey,
        found.fileName,
        downloadSeconds,
      ),
      expiresAt: expiresIn(downloadSeconds),
    };
  });

  scope.delete('/attachments/:attachmentId', remove, async (request, reply) => {
    const context = contextOf(request);
    const id = idOf(request);

    const key = await attachments.remove(context, id);

    if (!key) throw fileNotFound();

    // The record is gone, so no address is signed for the file again.
    try {
      await storage.remove(key);
    } catch (error) {
      request.log.error(
        { err: error, attachmentId: id },
        'A deleted attachment is still in storage',
      );
    }

    return reply.code(204).send();
  });
}
