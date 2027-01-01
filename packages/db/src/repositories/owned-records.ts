import { randomUUID } from 'node:crypto';

import { and, eq, ne, sql } from 'drizzle-orm';

import type { Database } from '../client.js';
import { withContext, type Transaction } from '../context.js';
import { withOutbox, type EventContext } from '../outbox.js';
import { activityEvents } from '../schema.js';

import { findActiveMembershipId, lockMembership } from './active-membership.js';
import { changedElsewhere, oneSpelling } from './concurrent-edit.js';

/** Who is acting and for which organization (the row-level security context). */
export type RecordContext = EventContext;

/** What a readiness check and a decision record have in common. */
export interface OwnedRecord {
  readonly id: string;
  readonly title: string;
  /** The user behind the owner's membership; null when there is no owner. */
  readonly ownerUserId: string | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

/** The values a caller may set. Only a decision has a due date. */
export interface RecordInput {
  readonly title: string;
  readonly ownerUserId?: string | null | undefined;
  readonly dueDate?: string | null | undefined;
}

/** What a test result was recorded against. */
export interface Evidence {
  readonly testedVersion: string | null;
  readonly testedNote: string | null;
}

/** A field left out stays; null clears the owner or the due date. */
export type RecordChanges = Partial<{
  [Field in keyof RecordInput]: RecordInput[Field] | undefined;
}> & {
  /** What each value was when the caller read it (see `concurrent-edit.ts`). */
  readonly expected?:
    | Partial<{
        [Field in keyof RecordInput]: RecordInput[Field] | undefined;
      }>
    | undefined;
};

/** Something wrong with the values, which a form shows next to the input. */
export type RecordProblem = 'owner_not_active_member';

type Refused =
  // There is no such record (or, when creating, parent) in the organization.
  | { readonly ok: false; readonly reason: 'not_found' }
  // The caller stopped being an active member after the request was checked.
  | { readonly ok: false; readonly reason: 'not_a_member' };

export type SaveRecordResult<R> =
  | { readonly ok: true; readonly record: R }
  | {
      readonly ok: false;
      readonly reason: 'invalid';
      readonly problems: readonly RecordProblem[];
    }
  // Someone else changed these since the caller read them; nothing is written.
  | {
      readonly ok: false;
      readonly reason: 'changed_elsewhere';
      readonly fields: readonly string[];
    }
  | Refused;

export type RecordCommandResult<R> =
  | { readonly ok: true; readonly record: R }
  // The command does not apply to the record as it is now; `status` is that.
  | {
      readonly ok: false;
      readonly reason: 'invalid_status_change';
      readonly status: string;
    }
  // Only the record's owner was to be allowed, and the caller is not them.
  | { readonly ok: false; readonly reason: 'not_owner' }
  | Refused;

export type RemoveRecordResult =
  | { readonly ok: true }
  // Someone else changed it after the caller looked; it is not deleted.
  | {
      readonly ok: false;
      readonly reason: 'changed_elsewhere';
      readonly fields: readonly string[];
    }
  | Refused;

/**
 * What a command does: it applies from the statuses in `from` and sets `to`,
 * does nothing when the record is already in a status in `already`, and is
 * refused otherwise. `event` is the activity and outbox type it records.
 */
export interface CommandRule<Status> {
  readonly from: readonly Status[];
  readonly already: readonly Status[];
  readonly to: Status;
  readonly event: string;
  /**
   * The command records a result: the evidence given replaces the old one,
   * and none clears it, so a result is never shown against another version.
   * Each one is a review somebody answers for, so it is written and logged
   * even when nothing differs from the result already held.
   */
  readonly recordsEvidence?: boolean;
}

export interface RecordPage<Key> {
  readonly limit: number;
  /** The sort key of the last record already seen. */
  readonly after?: Key | null;
}

export interface RecordRepository<
  R extends OwnedRecord,
  Command extends string,
  Key,
> {
  /**
   * Creates a record under a parent of the context's organization, with an id
   * generated here. A named owner must be an active member. The record, its
   * activity row, and its outbox event commit together. The caller must
   * already have been checked as an active member with a role that may write.
   */
  create(
    context: RecordContext,
    parentId: string,
    input: RecordInput,
  ): Promise<SaveRecordResult<R>>;
  /** One record of the context's organization, or null. */
  find(context: RecordContext, id: string): Promise<R | null>;
  /**
   * Changes a record under a row lock. When no value would change, nothing is
   * written. A newly named owner must be an active member; an unchanged one is
   * not checked again.
   */
  update(
    context: RecordContext,
    id: string,
    changes: RecordChanges,
  ): Promise<SaveRecordResult<R>>;
  /** Applies a status command under a row lock (see {@link CommandRule}). */
  command(
    context: RecordContext,
    id: string,
    command: Command,
    evidence?: {
      readonly testedVersion?: string | undefined;
      readonly testedNote?: string | undefined;
    },
    /** `onlyOwner` refuses a caller who is not the record's owner. */
    options?: { readonly onlyOwner?: boolean },
  ): Promise<RecordCommandResult<R>>;
  /**
   * Hard-deletes a record; the activity row outlives it (ADR 0006). With
   * `unchangedSince`, the `updatedAt` the caller first saw, it is refused when
   * someone else has changed the record after that.
   */
  remove(
    context: RecordContext,
    id: string,
    options?: { readonly unchangedSince?: string | undefined },
  ): Promise<RemoveRecordResult>;
  /** The records of one parent, or null when there is no such parent. */
  list(
    context: RecordContext,
    parentId: string,
    page: RecordPage<Key>,
  ): Promise<readonly R[] | null>;
}

/** The values written to the row; the owner is stored as a membership. */
export interface RowValues {
  readonly title?: string;
  readonly ownerMembershipId?: string | null;
  readonly dueDate?: string | null;
  readonly testedVersion?: string | null;
  readonly testedNote?: string | null;
}

/** What differs between the two kinds of record. */
export interface RecordDefinition<
  R extends OwnedRecord,
  Status extends string,
  Command extends string,
  Key,
> {
  /** The activity subject type, and the prefix of the event types. */
  readonly subject: string;
  /** How outbox payloads name the record's id. */
  readonly idKey: string;
  readonly parentKey: keyof R & string;
  readonly statusKey: keyof R & string;
  readonly fields: readonly (keyof RecordInput & keyof R)[];
  readonly commands: Readonly<Record<Command, CommandRule<Status>>>;
  /** The statuses in which an owner who left still keeps the record. */
  readonly finished: readonly Status[];
  parentExists(
    tx: Transaction,
    organizationId: string,
    parentId: string,
  ): Promise<boolean>;
  /** One record; `lock` takes a row lock until the transaction ends. */
  select(
    tx: Transaction,
    organizationId: string,
    id: string,
    lock: boolean,
  ): Promise<R | undefined>;
  selectPage(
    tx: Transaction,
    organizationId: string,
    parentId: string,
    page: RecordPage<Key>,
  ): Promise<readonly R[]>;
  insert(
    tx: Transaction,
    row: RowValues & {
      readonly id: string;
      readonly organizationId: string;
      readonly parentId: string;
      readonly title: string;
    },
  ): Promise<void>;
  /** Writes the values. The database moves `updated_at` (migration 0027). */
  write(
    tx: Transaction,
    organizationId: string,
    id: string,
    values: RowValues & { readonly status?: Status },
  ): Promise<void>;
  delete(tx: Transaction, organizationId: string, id: string): Promise<void>;
}

/**
 * Data access for records with a title, an owner, and a status. Every query
 * runs through `withContext` or `withOutbox`, so row-level security applies as
 * the restricted runtime role (ADR 0004).
 */
export function createOwnedRecordRepository<
  R extends OwnedRecord,
  Status extends string,
  Command extends string,
  Key,
>(
  db: Database,
  definition: RecordDefinition<R, Status, Command, Key>,
): RecordRepository<R, Command, Key> {
  const { subject, idKey, parentKey, statusKey, fields } = definition;

  /** Runs a write as the caller's own membership, in one transaction. */
  function mutate<Result>(
    context: RecordContext,
    work: (
      tx: Transaction,
      record: (
        id: string,
        parentId: unknown,
        type: string,
        activity: Record<string, unknown>,
        outbox?: Record<string, unknown>,
      ) => Promise<void>,
    ) => Promise<Result>,
  ) {
    const { organizationId, userId } = context;

    return withOutbox<Result | { ok: false; reason: 'not_a_member' }>(
      db,
      context,
      async (tx, events) => {
        await lockMembership(tx, organizationId, 'shared');
        const actorMembershipId = await findActiveMembershipId(
          tx,
          organizationId,
          userId,
        );

        if (!actorMembershipId) {
          return { ok: false, reason: 'not_a_member' };
        }

        return work(tx, async (id, parentId, type, activity, outbox) => {
          const [history] = await tx
            .insert(activityEvents)
            .values({
              organizationId,
              actorMembershipId,
              subjectType: subject,
              subjectId: id,
              type,
              payload: activity,
            })
            .returning({ id: activityEvents.id });
          events.record({
            type,
            // Who owned it before is read from the row: an event names no user.
            payload: {
              [idKey]: id,
              [parentKey]: parentId,
              activityId: history!.id,
              ...outbox,
            },
          });
        });
      },
    );
  }

  /**
   * Whether anyone but the caller changed the record after `since`. Times are
   * compared to the millisecond, which is all a client is told.
   */
  async function changedByAnother(
    tx: Transaction,
    organizationId: string,
    userId: string,
    id: string,
    since: string,
  ): Promise<boolean> {
    const actor = await findActiveMembershipId(tx, organizationId, userId);
    const rows = await tx
      .select({ id: activityEvents.id })
      .from(activityEvents)
      .where(
        and(
          eq(activityEvents.organizationId, organizationId),
          eq(activityEvents.subjectType, subject),
          eq(activityEvents.subjectId, id),
          ne(activityEvents.actorMembershipId, actor!),
          sql`date_trunc('milliseconds', ${activityEvents.createdAt}) > ${since}::timestamptz`,
        ),
      )
      .limit(1);

    return rows.length > 0;
  }

  /** The record after a write, read back so the stored values are answered. */
  async function reread(
    tx: Transaction,
    organizationId: string,
    id: string,
  ): Promise<R> {
    return (await definition.select(tx, organizationId, id, false))!;
  }

  return {
    create({ userId, organizationId }, parentId, input) {
      const id = randomUUID();

      return mutate<SaveRecordResult<R>>(
        { userId, organizationId },
        async (tx, record) => {
          if (!(await definition.parentExists(tx, organizationId, parentId))) {
            return { ok: false, reason: 'not_found' };
          }

          let ownerMembershipId: string | null = null;

          if (input.ownerUserId) {
            ownerMembershipId = await findActiveMembershipId(
              tx,
              organizationId,
              input.ownerUserId.toLowerCase(),
            );

            if (!ownerMembershipId) {
              return {
                ok: false,
                reason: 'invalid',
                problems: ['owner_not_active_member'],
              };
            }
          }

          await definition.insert(tx, {
            id,
            organizationId,
            parentId,
            title: input.title,
            ownerMembershipId,
            dueDate: input.dueDate ?? null,
          });
          const created = await reread(tx, organizationId, id);

          await record(id, created[parentKey], `${subject}.created`, {
            [parentKey]: created[parentKey],
            ...Object.fromEntries(
              fields.map((field) => [field, created[field]]),
            ),
          });

          return { ok: true, record: created };
        },
      );
    },

    find(context, id) {
      return withContext(db, context, async (tx) => {
        const found = await definition.select(
          tx,
          context.organizationId,
          id,
          false,
        );

        return found ?? null;
      });
    },

    update(context, id, changes) {
      const { organizationId } = context;

      return mutate<SaveRecordResult<R>>(context, async (tx, record) => {
        const current = await definition.select(tx, organizationId, id, true);

        if (!current) {
          return { ok: false, reason: 'not_found' };
        }

        const clashes = changedElsewhere<keyof RecordInput>(
          current as unknown as Record<keyof RecordInput, unknown>,
          { ...changes, ownerUserId: oneSpelling(changes.ownerUserId) },
          changes.expected && {
            ...changes.expected,
            ownerUserId: oneSpelling(changes.expected.ownerUserId),
          },
          fields,
        );

        if (clashes.length > 0) {
          return { ok: false, reason: 'changed_elsewhere', fields: clashes };
        }

        const changed: Record<string, { from: unknown; to: unknown }> = {};
        const values: {
          title?: string;
          ownerMembershipId?: string | null;
          dueDate?: string | null;
        } = {};

        for (const field of fields) {
          const to =
            field === 'ownerUserId'
              ? oneSpelling(changes[field])
              : changes[field];

          if (to === undefined || to === current[field]) {
            continue;
          }

          changed[field] = { from: current[field], to };
        }

        if (Object.keys(changed).length === 0) {
          return { ok: true, record: current };
        }

        if (changed['title']) {
          values.title = changed['title'].to as string;
        }

        if (changed['dueDate']) {
          values.dueDate = changed['dueDate'].to as string | null;
        }

        if (changed['ownerUserId']) {
          const userId = changed['ownerUserId'].to as string | null;
          values.ownerMembershipId = userId
            ? await findActiveMembershipId(tx, organizationId, userId)
            : null;

          if (userId && !values.ownerMembershipId) {
            return {
              ok: false,
              reason: 'invalid',
              problems: ['owner_not_active_member'],
            };
          }
        }

        await definition.write(tx, organizationId, id, values);
        await record(
          id,
          current[parentKey],
          `${subject}.updated`,
          { changes: changed },
          { changedFields: Object.keys(changed) },
        );

        return { ok: true, record: await reread(tx, organizationId, id) };
      });
    },

    command(context, id, command, evidence, options) {
      const { organizationId } = context;
      const rule = definition.commands[command];

      return mutate<RecordCommandResult<R>>(context, async (tx, record) => {
        const current = await definition.select(tx, organizationId, id, true);

        if (!current) {
          return { ok: false, reason: 'not_found' };
        }

        // Read under the lock, so ownership cannot move before the write.
        if (options?.onlyOwner && current.ownerUserId !== context.userId) {
          return { ok: false, reason: 'not_owner' };
        }

        const status = current[statusKey] as Status;

        if (!rule.recordsEvidence && rule.already.includes(status)) {
          return { ok: true, record: current };
        }

        if (!rule.from.includes(status) && !rule.already.includes(status)) {
          return { ok: false, reason: 'invalid_status_change', status };
        }

        const recorded = rule.recordsEvidence
          ? {
              testedVersion: evidence?.testedVersion ?? null,
              testedNote: evidence?.testedNote ?? null,
            }
          : undefined;
        // Only those given go into the activity row, with the title as it is
        // at this moment, so a later rename cannot change what was recorded.
        const signed = recorded && {
          title: current.title,
          ...Object.fromEntries(
            Object.entries(recorded).filter(([, value]) => value !== null),
          ),
        };

        await definition.write(tx, organizationId, id, {
          status: rule.to,
          ...recorded,
        });
        const change = { from: status, to: rule.to };
        await record(
          id,
          current[parentKey],
          rule.event,
          { ...change, ...signed },
          change,
        );

        // An owner who left keeps a finished record, not one open again.
        if (
          definition.finished.includes(status) &&
          !definition.finished.includes(rule.to) &&
          current.ownerUserId &&
          !(await findActiveMembershipId(
            tx,
            organizationId,
            current.ownerUserId,
          ))
        ) {
          await definition.write(tx, organizationId, id, {
            ownerMembershipId: null,
          });
          await record(
            id,
            current[parentKey],
            `${subject}.updated`,
            {
              changes: { ownerUserId: { from: current.ownerUserId, to: null } },
            },
            { changedFields: ['ownerUserId'] },
          );
        }

        return { ok: true, record: await reread(tx, organizationId, id) };
      });
    },

    remove(context, id, options) {
      const { organizationId, userId } = context;

      return mutate<RemoveRecordResult>(context, async (tx, record) => {
        const current = await definition.select(tx, organizationId, id, true);

        if (!current) {
          return { ok: false, reason: 'not_found' };
        }

        if (
          options?.unchangedSince !== undefined &&
          (await changedByAnother(
            tx,
            organizationId,
            userId,
            id,
            options.unchangedSince,
          ))
        ) {
          return { ok: false, reason: 'changed_elsewhere', fields: [] };
        }

        await definition.delete(tx, organizationId, id);
        await record(id, current[parentKey], `${subject}.deleted`, {
          [parentKey]: current[parentKey],
          title: current.title,
          [statusKey]: current[statusKey],
        });

        return { ok: true };
      });
    },

    list(context, parentId, page) {
      const { organizationId } = context;

      return withContext(db, context, async (tx) =>
        (await definition.parentExists(tx, organizationId, parentId))
          ? definition.selectPage(tx, organizationId, parentId, page)
          : null,
      );
    },
  };
}
