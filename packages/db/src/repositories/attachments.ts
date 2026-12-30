import { and, asc, eq, isNotNull, isNull, lt, or, sql } from 'drizzle-orm';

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

/** Asks the worker to scan a submitted file. */
export const scanRequested = 'attachment.submitted';

/**
 * `ready` is confirmed and downloadable. `checking` waits for the virus scan,
 * and `refused` did not pass it: only the uploader sees those two.
 */
export type AttachmentStatus = 'ready' | 'checking' | 'refused';

export interface Attachment {
  readonly status: AttachmentStatus;
  readonly id: string;
  readonly checkpointId: string;
  readonly fileName: string;
  readonly contentType: string;
  readonly sizeBytes: number;
  readonly uploadedByUserId: string;
  readonly createdAt: Date;
}

/** A reservation whose upload has not been confirmed is `reserved`. */
export type OwnUpload = Omit<Attachment, 'status'> & {
  readonly state: 'reserved' | AttachmentStatus;
};

/** A file waiting for its scan. */
export interface PendingScan {
  /** The copy to scan. */
  readonly objectKey: string;
  /** Whoever uploaded it, for the log: an id, never a name or an address. */
  readonly uploaderMembershipId: string;
  /** False once they have left the organization. */
  readonly uploaderActive: boolean;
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
  /**
   * The confirmed files and the caller's own that are being checked or were
   * refused, oldest first; null when there is no checkpoint.
   */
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
      /** How long a refused file stays for its uploader to see. */
      readonly refusedForSeconds: number;
    },
  ): Promise<CreateAttachmentResult>;
  /**
   * The caller's own upload, in any state, if they may still upload to its
   * checkpoint.
   */
  findOwn(
    context: EventContext,
    id: string,
    scope: UploadScope,
  ): Promise<OwnUpload | null>;
  /**
   * Leaves a reservation's file at `objectKey` for the worker to scan, with
   * the event that asks for it. False when another request was first; null
   * when the reservation is gone.
   */
  submit(
    context: EventContext,
    id: string,
    objectKey: string,
  ): Promise<boolean | null>;
  /**
   * Marks a reservation as uploaded to `objectKey`, unscanned. The first
   * caller wins: later ones get the file as it is, with the key of the first.
   */
  confirm(
    context: EventContext,
    id: string,
    objectKey: string,
  ): Promise<StoredAttachment | null>;
  /**
   * Gives up the caller's own upload that was never confirmed: a failed one,
   * or one being checked or refused. Null when there is none; else the copy
   * that was waiting for a scan, to remove.
   */
  cancel(
    context: EventContext,
    id: string,
  ): Promise<{ pendingObjectKey: string | null } | null>;
  /** Deletes a confirmed file's record and returns its key, or null. */
  remove(context: EventContext, id: string): Promise<string | null>;
}

/**
 * The worker's side of a scan. It acts inside one organization, which the
 * event names, and records what follows as the uploader's doing. Each of
 * `publish`, `refuse`, and `abandon` answers false when the file is no longer
 * waiting under that key, so it is safe to repeat.
 */
export interface UploadScanRepository {
  /** The file as it waits, or null when it no longer does. */
  pending(organizationId: string, id: string): Promise<PendingScan | null>;
  /** The scan passed: the file is now listed and downloadable. */
  publish(
    organizationId: string,
    id: string,
    objectKey: string,
  ): Promise<boolean>;
  /** The scan found a threat. The caller removes the bytes. */
  refuse(
    organizationId: string,
    id: string,
    objectKey: string,
  ): Promise<boolean>;
  /** The uploader has left: the record goes. The caller removes the bytes. */
  abandon(
    organizationId: string,
    id: string,
    objectKey: string,
  ): Promise<boolean>;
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
      pendingObjectKey: attachments.pendingObjectKey,
      refusedAt: attachments.refusedAt,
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

const stateOf = (row: Row): OwnUpload['state'] =>
  row.uploadedAt
    ? 'ready'
    : row.refusedAt
      ? 'refused'
      : row.pendingObjectKey
        ? 'checking'
        : 'reserved';

const fields = (row: Row) => ({
  id: row.id,
  checkpointId: row.checkpointId,
  fileName: row.fileName,
  contentType: row.contentType,
  sizeBytes: row.sizeBytes,
  uploadedByUserId: row.uploadedByUserId,
  createdAt: row.createdAt,
});

/** For rows that are shown, which a bare reservation never is. */
const visible = (row: Row): Attachment => ({
  ...fields(row),
  status: stateOf(row) as AttachmentStatus,
});

/** A confirmed row has its key; the database checks that. */
const stored = (row: Row): StoredAttachment => ({
  ...visible(row),
  objectKey: row.objectKey!,
});

const one = (context: { organizationId: string }, id: string) =>
  and(
    eq(attachments.organizationId, context.organizationId),
    eq(attachments.id, id),
  );

/** Neither confirmed, nor waiting for a scan, nor refused. */
const stillReserved = and(
  isNull(attachments.uploadedAt),
  isNull(attachments.pendingObjectKey),
  isNull(attachments.refusedAt),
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
              or(
                isNotNull(attachments.uploadedAt),
                and(
                  eq(memberships.userId, context.userId),
                  or(
                    isNotNull(attachments.pendingObjectKey),
                    isNotNull(attachments.refusedAt),
                  ),
                ),
              ),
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

        const before = (seconds: number) =>
          sql`now() - make_interval(secs => ${seconds})`;
        // Not one waiting for a scan, however long the scanner takes.
        await tx
          .delete(attachments)
          .where(
            and(
              here,
              or(
                and(
                  stillReserved,
                  lt(
                    attachments.createdAt,
                    before(options.abandonedAfterSeconds),
                  ),
                ),
                lt(attachments.refusedAt, before(options.refusedForSeconds)),
              ),
            ),
          );

        const held = and(here, isNull(attachments.refusedAt));

        if ((await tx.$count(attachments, held)) >= options.limit) {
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

        return { ...fields(row), state: stateOf(row) };
      });
    },

    submit(context, id, objectKey) {
      const { organizationId, userId } = context;

      return withOutbox(db, context, async (tx, events) => {
        const membershipId = await findActiveMembershipId(
          tx,
          organizationId,
          userId,
        );

        if (!membershipId) return null;

        const [marked] = await tx
          .update(attachments)
          .set({ pendingObjectKey: objectKey })
          .where(and(one(context, id), stillReserved))
          .returning({ checkpointId: attachments.checkpointId });

        if (marked) {
          events.record({
            type: scanRequested,
            payload: { attachmentId: id, checkpointId: marked.checkpointId },
          });

          return true;
        }

        const [row] = await select(tx).where(one(context, id));

        return row ? false : null;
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
          .where(and(one(context, id), stillReserved))
          .returning({ id: attachments.id });
        const [row] = await select(tx).where(
          and(one(context, id), isNotNull(attachments.uploadedAt)),
        );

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

        if (!membershipId) return null;

        // No history or event: nobody else has seen this file.
        const [removed] = await tx
          .delete(attachments)
          .where(
            and(
              one(context, id),
              eq(attachments.uploadedByMembershipId, membershipId),
              isNull(attachments.uploadedAt),
            ),
          )
          .returning({ pendingObjectKey: attachments.pendingObjectKey });

        return removed ?? null;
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

export function createUploadScanRepository(db: Database): UploadScanRepository {
  const waiting = (organizationId: string, id: string, objectKey: string) =>
    and(
      one({ organizationId }, id),
      eq(attachments.pendingObjectKey, objectKey),
    );
  const uploaderOf = (organizationId: string, id: string) =>
    withContext(db, { organizationId }, async (tx) => {
      const [found] = await tx
        .select({
          userId: memberships.userId,
          membershipId: memberships.id,
          removedAt: memberships.removedAt,
          objectKey: attachments.pendingObjectKey,
        })
        .from(attachments)
        .innerJoin(
          memberships,
          and(
            eq(memberships.organizationId, attachments.organizationId),
            eq(memberships.id, attachments.uploadedByMembershipId),
          ),
        )
        .where(one({ organizationId }, id));

      return found ?? null;
    });

  /** Ends the wait as the uploader, so history and events name them. */
  async function settle(
    organizationId: string,
    id: string,
    objectKey: string,
    verdict: 'clean' | 'infected',
  ): Promise<boolean> {
    const uploader = await uploaderOf(organizationId, id);

    if (!uploader) return false;

    const context = { organizationId, userId: uploader.userId };

    return withOutbox(db, context, async (tx, events) => {
      const [settled] = await tx
        .update(attachments)
        .set(
          verdict === 'clean'
            ? { uploadedAt: sql`now()`, objectKey, pendingObjectKey: null }
            : { refusedAt: sql`now()`, pendingObjectKey: null },
        )
        .where(waiting(organizationId, id, objectKey))
        .returning({
          id: attachments.id,
          checkpointId: attachments.checkpointId,
          fileName: attachments.fileName,
        });

      if (!settled) return false;

      if (verdict === 'clean') {
        await record(
          tx,
          events,
          organizationId,
          uploader.membershipId,
          'attachment.added',
          settled,
        );
      } else {
        // Only so that the uploader's open page reads again.
        events.record({
          type: 'attachment.refused',
          payload: {
            attachmentId: id,
            checkpointId: settled.checkpointId,
          },
        });
      }

      return true;
    });
  }

  return {
    async pending(organizationId, id) {
      const found = await uploaderOf(organizationId, id);

      return found?.objectKey
        ? {
            objectKey: found.objectKey,
            uploaderMembershipId: found.membershipId,
            uploaderActive: found.removedAt === null,
          }
        : null;
    },

    publish(organizationId, id, objectKey) {
      return settle(organizationId, id, objectKey, 'clean');
    },

    refuse(organizationId, id, objectKey) {
      return settle(organizationId, id, objectKey, 'infected');
    },

    abandon(organizationId, id, objectKey) {
      return withContext(db, { organizationId }, async (tx) => {
        const removed = await tx
          .delete(attachments)
          .where(waiting(organizationId, id, objectKey))
          .returning({ id: attachments.id });

        return removed.length > 0;
      });
    },
  };
}
