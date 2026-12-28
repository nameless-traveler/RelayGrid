import { and, asc, eq, isNotNull, isNull, lt, sql } from 'drizzle-orm';

import type { Database } from '../client.js';
import { withContext, type Transaction } from '../context.js';
import {
  withOutbox,
  type EventContext,
  type EventRecorder,
} from '../outbox.js';
import {
  activityEvents,
  attachments,
  checkpointAssignees,
  checkpoints,
  memberships,
} from '../schema.js';

import { findActiveMembershipId } from './active-membership.js';

export interface Attachment {
  readonly id: string;
  readonly checkpointId: string;
  readonly fileName: string;
  readonly contentType: string;
  readonly sizeBytes: number;
  readonly uploadedByUserId: string;
  readonly createdAt: Date;
}

/** A confirmed file and where it is stored, which no response carries. */
export interface StoredAttachment extends Attachment {
  readonly objectKey: string;
}

export interface NewAttachment {
  readonly fileName: string;
  readonly contentType: string;
  readonly sizeBytes: number;
}

/**
 * Who may add a file to the checkpoint. `assigned` is for a contributor: only
 * to a checkpoint they are assigned to.
 */
export type UploadScope = 'any' | 'assigned';

export type UploadRefusal = 'not_found' | 'not_assigned';

export type CreateAttachmentResult =
  | { readonly ok: true; readonly id: string }
  | { readonly ok: false; readonly reason: UploadRefusal | 'full' };

export interface AttachmentRepository {
  /** The confirmed files, oldest first, or null when there is no checkpoint. */
  list(
    context: EventContext,
    checkpointId: string,
  ): Promise<readonly Attachment[] | null>;
  /** One confirmed file, or null. */
  get(context: EventContext, id: string): Promise<StoredAttachment | null>;
  /**
   * Reserves a place for a file. Unconfirmed places older than
   * `abandonedAfterSeconds` are given up first.
   */
  create(
    context: EventContext,
    checkpointId: string,
    file: NewAttachment,
    options: {
      readonly scope: UploadScope;
      readonly limit: number;
      readonly abandonedAfterSeconds: number;
    },
  ): Promise<CreateAttachmentResult>;
  /**
   * The caller's own reservation, confirmed or not, if they may still upload
   * to its checkpoint.
   */
  findOwn(
    context: EventContext,
    id: string,
    scope: UploadScope,
  ): Promise<(Attachment & { readonly confirmed: boolean }) | null>;
  /**
   * Marks a reservation as uploaded to `objectKey`. The first caller wins:
   * later ones get the file as it is, with the key of the first.
   */
  confirm(
    context: EventContext,
    id: string,
    objectKey: string,
  ): Promise<StoredAttachment | null>;
  /**
   * Gives up the caller's own reservation that was never confirmed, so that a
   * failed upload holds no place. False when there is none.
   */
  cancel(context: EventContext, id: string): Promise<boolean>;
  /** Deletes a confirmed file's record and returns its key, or null. */
  remove(context: EventContext, id: string): Promise<string | null>;
}

const select = (tx: Transaction) =>
  tx
    .select({
      id: attachments.id,
      checkpointId: attachments.checkpointId,
      fileName: attachments.fileName,
      contentType: attachments.contentType,
      sizeBytes: attachments.sizeBytes,
      uploadedByUserId: memberships.userId,
      createdAt: attachments.createdAt,
      uploadedAt: attachments.uploadedAt,
      objectKey: attachments.objectKey,
    })
    .from(attachments)
    .innerJoin(
      memberships,
      and(
        eq(memberships.organizationId, attachments.organizationId),
        eq(memberships.id, attachments.uploadedByMembershipId),
      ),
    );

type Row = Awaited<ReturnType<typeof select>>[number];

const visible = (row: Row): Attachment => ({
  id: row.id,
  checkpointId: row.checkpointId,
  fileName: row.fileName,
  contentType: row.contentType,
  sizeBytes: row.sizeBytes,
  uploadedByUserId: row.uploadedByUserId,
  createdAt: row.createdAt,
});

/** A confirmed row has its key; the database checks that. */
const stored = (row: Row): StoredAttachment => ({
  ...visible(row),
  objectKey: row.objectKey!,
});

const one = (context: EventContext, id: string) =>
  and(
    eq(attachments.organizationId, context.organizationId),
    eq(attachments.id, id),
  );

async function isAssigned(
  tx: Transaction,
  organizationId: string,
  checkpointId: string,
  membershipId: string,
): Promise<boolean> {
  const rows = await tx
    .select({ id: checkpointAssignees.id })
    .from(checkpointAssignees)
    .where(
      and(
        eq(checkpointAssignees.organizationId, organizationId),
        eq(checkpointAssignees.checkpointId, checkpointId),
        eq(checkpointAssignees.membershipId, membershipId),
      ),
    );

  return rows.length > 0;
}

/** Writes the history row and the outbox event of one change (ADR 0001). */
async function record(
  tx: Transaction,
  events: EventRecorder,
  organizationId: string,
  actorMembershipId: string,
  type: 'attachment.added' | 'attachment.deleted',
  file: Pick<Attachment, 'id' | 'checkpointId' | 'fileName'>,
) {
  const payload = {
    attachmentId: file.id,
    checkpointId: file.checkpointId,
    fileName: file.fileName,
  };

  await tx.insert(activityEvents).values({
    organizationId,
    actorMembershipId,
    subjectType: 'attachment',
    subjectId: file.id,
    type,
    payload,
  });
  events.record({ type, payload });
}

export function createAttachmentRepository(db: Database): AttachmentRepository {
  return {
    list(context, checkpointId) {
      return withContext(db, context, async (tx) => {
        const found = await tx
          .select({ id: checkpoints.id })
          .from(checkpoints)
          .where(
            and(
              eq(checkpoints.organizationId, context.organizationId),
              eq(checkpoints.id, checkpointId),
            ),
          );

        if (found.length === 0) return null;

        const rows = await select(tx)
          .where(
            and(
              eq(attachments.organizationId, context.organizationId),
              eq(attachments.checkpointId, checkpointId),
              isNotNull(attachments.uploadedAt),
            ),
          )
          .orderBy(asc(attachments.createdAt), asc(attachments.id));

        return rows.map(visible);
      });
    },

    get(context, id) {
      return withContext(db, context, async (tx) => {
        const [row] = await select(tx).where(
          and(one(context, id), isNotNull(attachments.uploadedAt)),
        );

        return row ? stored(row) : null;
      });
    },

    create(context, checkpointId, file, options) {
      const { organizationId, userId } = context;

      return withContext(db, context, async (tx) => {
        // Locked, so that two requests cannot both take the last place.
        const found = await tx
          .select({ id: checkpoints.id })
          .from(checkpoints)
          .where(
            and(
              eq(checkpoints.organizationId, organizationId),
              eq(checkpoints.id, checkpointId),
            ),
          )
          .for('update');
        const membershipId = await findActiveMembershipId(
          tx,
          organizationId,
          userId,
        );

        if (found.length === 0 || !membershipId) {
          return { ok: false, reason: 'not_found' };
        }

        if (
          options.scope === 'assigned' &&
          !(await isAssigned(tx, organizationId, checkpointId, membershipId))
        ) {
          return { ok: false, reason: 'not_assigned' };
        }

        const here = and(
          eq(attachments.organizationId, organizationId),
          eq(attachments.checkpointId, checkpointId),
        );

        await tx
          .delete(attachments)
          .where(
            and(
              here,
              isNull(attachments.uploadedAt),
              lt(
                attachments.createdAt,
                sql`now() - make_interval(secs => ${options.abandonedAfterSeconds})`,
              ),
            ),
          );

        if ((await tx.$count(attachments, here)) >= options.limit) {
          return { ok: false, reason: 'full' };
        }

        const [added] = await tx
          .insert(attachments)
          .values({
            organizationId,
            checkpointId,
            ...file,
            uploadedByMembershipId: membershipId,
          })
          .returning({ id: attachments.id });

        return { ok: true, id: added!.id };
      });
    },

    findOwn(context, id, scope) {
      const { organizationId, userId } = context;

      return withContext(db, context, async (tx) => {
        const [row] = await select(tx).where(
          and(one(context, id), eq(memberships.userId, userId)),
        );
        const membershipId = await findActiveMembershipId(
          tx,
          organizationId,
          userId,
        );

        if (!row || !membershipId) return null;

        if (
          scope === 'assigned' &&
          !(await isAssigned(
            tx,
            organizationId,
            row.checkpointId,
            membershipId,
          ))
        ) {
          return null;
        }

        return { ...visible(row), confirmed: row.uploadedAt !== null };
      });
    },

    confirm(context, id, objectKey) {
      const { organizationId, userId } = context;

      return withOutbox(db, context, async (tx, events) => {
        const membershipId = await findActiveMembershipId(
          tx,
          organizationId,
          userId,
        );

        if (!membershipId) return null;

        const marked = await tx
          .update(attachments)
          .set({ uploadedAt: sql`now()`, objectKey })
          .where(and(one(context, id), isNull(attachments.uploadedAt)))
          .returning({ id: attachments.id });
        const [row] = await select(tx).where(one(context, id));

        if (!row) return null;

        if (marked.length > 0) {
          await record(
            tx,
            events,
            organizationId,
            membershipId,
            'attachment.added',
            row,
          );
        }

        return stored(row);
      });
    },

    cancel(context, id) {
      const { organizationId, userId } = context;

      return withContext(db, context, async (tx) => {
        const membershipId = await findActiveMembershipId(
          tx,
          organizationId,
          userId,
        );

        if (!membershipId) return false;

        // No history or event: nobody has seen this file.
        const removed = await tx
          .delete(attachments)
          .where(
            and(
              one(context, id),
              eq(attachments.uploadedByMembershipId, membershipId),
              isNull(attachments.uploadedAt),
            ),
          )
          .returning({ id: attachments.id });

        return removed.length > 0;
      });
    },

    remove(context, id) {
      const { organizationId, userId } = context;

      return withOutbox(db, context, async (tx, events) => {
        const membershipId = await findActiveMembershipId(
          tx,
          organizationId,
          userId,
        );

        if (!membershipId) return null;

        const [removed] = await tx
          .delete(attachments)
          .where(and(one(context, id), isNotNull(attachments.uploadedAt)))
          .returning({
            id: attachments.id,
            checkpointId: attachments.checkpointId,
            fileName: attachments.fileName,
            objectKey: attachments.objectKey,
          });

        if (!removed) return null;

        await record(
          tx,
          events,
          organizationId,
          membershipId,
          'attachment.deleted',
          removed,
        );

        return removed.objectKey!;
      });
    },
  };
}
