import { randomUUID } from 'node:crypto';

import { and, asc, eq, inArray, isNull, or, gt, sql } from 'drizzle-orm';

import type { Database } from '../client.js';
import { withContext, type Transaction } from '../context.js';
import { withOutbox, type EventContext } from '../outbox.js';
import {
  activityEvents,
  checkpointAssignees,
  checkpoints,
  memberships,
  workstreams,
  type CheckpointStatus,
} from '../schema.js';

import { findActiveMembershipId, lockMembership } from './active-membership.js';
import { changedElsewhere, mergedAssignees } from './concurrent-edit.js';
import {
  finishedCheckpointStatuses,
  releaseFormerAssignees,
} from './unfinished-work.js';

/** A checkpoint as seen by a member of its organization. */
export interface Checkpoint {
  readonly id: string;
  readonly workstreamId: string;
  /** The initiative of the checkpoint's workstream. */
  readonly initiativeId: string;
  readonly title: string;
  readonly status: CheckpointStatus;
  /** A calendar date, `YYYY-MM-DD`. */
  readonly dueDate: string | null;
  /** Set exactly when the status is `completed`. */
  readonly completedAt: Date | null;
  /** The users behind the assignees' memberships, in `userId` order. */
  readonly assigneeUserIds: readonly string[];
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

/** Who is acting and for which organization (the row-level security context). */
export type CheckpointContext = EventContext;

export interface NewCheckpoint {
  readonly title: string;
  readonly dueDate?: string | null | undefined;
  readonly assigneeUserIds?: readonly string[] | undefined;
}

/** Something wrong with the values, which a form shows next to the input. */
export type CheckpointProblem =
  'assignee_not_active_member' | 'too_many_assignees';

export type CreateCheckpointResult =
  | { readonly ok: true; readonly checkpoint: Checkpoint }
  | {
      readonly ok: false;
      readonly reason: 'invalid';
      readonly problems: readonly CheckpointProblem[];
    }
  // There is no such workstream in that initiative of the organization.
  | { readonly ok: false; readonly reason: 'not_found' }
  // The caller stopped being an active member after the request was checked.
  | { readonly ok: false; readonly reason: 'not_a_member' };

/**
 * What an update may change. A field left out stays; null clears the due
 * date; a list replaces the assignees, unless `expected` says which list it
 * was made from, when only the difference is applied. The status and the
 * workstream never change here.
 */
export interface CheckpointChanges {
  readonly title?: string | undefined;
  readonly dueDate?: string | null | undefined;
  readonly assigneeUserIds?: readonly string[] | undefined;
  /** What each value was when the caller read it (see `concurrent-edit.ts`). */
  readonly expected?:
    Omit<CheckpointChanges, 'expected' | 'maxAssignees'> | undefined;
  /** The most a merged list may hold; the list sent is already checked. */
  readonly maxAssignees?: number | undefined;
}

export type UpdateCheckpointResult =
  | { readonly ok: true; readonly checkpoint: Checkpoint }
  | {
      readonly ok: false;
      readonly reason: 'invalid';
      readonly problems: readonly CheckpointProblem[];
    }
  // Someone else changed these since the caller read them; nothing is written.
  | {
      readonly ok: false;
      readonly reason: 'changed_elsewhere';
      readonly fields: readonly string[];
    }
  // There is no such checkpoint in the organization (or it is another's).
  | { readonly ok: false; readonly reason: 'not_found' }
  // The caller stopped being an active member after the request was checked.
  | { readonly ok: false; readonly reason: 'not_a_member' };

/** The commands that change a checkpoint's status. */
export type CheckpointCommandName = 'start' | 'complete' | 'reopen' | 'cancel';

export type CheckpointCommandResult =
  | { readonly ok: true; readonly checkpoint: Checkpoint }
  // The command does not apply to the checkpoint as it is now, for example
  // completing one that was cancelled. `status` is what it is now.
  | {
      readonly ok: false;
      readonly reason: 'invalid_status_change';
      readonly status: CheckpointStatus;
    }
  | { readonly ok: false; readonly reason: 'not_found' }
  | { readonly ok: false; readonly reason: 'not_a_member' };

/** Where to start and how many rows to read in a checkpoint listing. */
export interface CheckpointPage {
  readonly limit: number;
  /**
   * The `[dueDate, title, id]` of the last checkpoint already seen, where a
   * checkpoint with no due date has the date {@link noDueDateKey}.
   */
  readonly after?: readonly [dueDate: string, title: string, id: string] | null;
}

/** Sorts a checkpoint with no due date after every real date (the API keeps dates before 2101). */
export const noDueDateKey = '9999-12-31';

export interface CheckpointRepository {
  /**
   * Creates a `not_started` checkpoint in a workstream of an initiative of the
   * context's organization. The id is generated here, never taken from the
   * caller. The checkpoint, its assignees, its `checkpoint.created` activity
   * row (as the caller's own membership), and its outbox event commit
   * together. Every named assignee must be an active member. The caller must
   * already have been checked as an active member with a role that may write
   * (the route's guards).
   */
  create(
    context: CheckpointContext,
    initiativeId: string,
    workstreamId: string,
    input: NewCheckpoint,
  ): Promise<CreateCheckpointResult>;
  /**
   * One checkpoint of the context's organization, or null if there is none:
   * no such id, or another organization's.
   */
  find(context: CheckpointContext, id: string): Promise<Checkpoint | null>;
  /**
   * Changes a checkpoint. The row is locked first, so two edits run one after
   * the other and each activity event's old values are the ones that edit
   * replaced. When no value would change, nothing is written and no event is
   * recorded. Otherwise the checkpoint, its assignee rows, its
   * `checkpoint.updated` activity row (`{ changes: { field: { from, to } } }`),
   * and its outbox event commit together. A newly named assignee must be an
   * active member; one who is already assigned is not checked again, so a
   * list that keeps a member who has since left keeps them.
   */
  update(
    context: CheckpointContext,
    id: string,
    changes: CheckpointChanges,
  ): Promise<UpdateCheckpointResult>;
  /**
   * Applies a status command (see {@link applyCheckpointCommand} for the
   * table). The row is locked first. A command that would leave the status
   * as it is (completing a completed checkpoint) writes nothing and records
   * no event. Otherwise the new status, `completed_at`, a
   * `checkpoint.started`, `.completed`, `.reopened`, or `.cancelled` activity
   * row (`{ from, to }`), and its outbox event commit together. Completing
   * never looks at the checkpoint's dependencies: they stay visible, not
   * blocking.
   */
  command(
    context: CheckpointContext,
    id: string,
    command: CheckpointCommandName,
  ): Promise<CheckpointCommandResult>;
  /**
   * Lists the checkpoints of one workstream ordered by due date (none last),
   * then title, then id, which is a total order. Returns at most `limit` rows
   * after the key when `after` is given, or null when the context's
   * organization has no such workstream in that initiative.
   */
  list(
    context: CheckpointContext,
    initiativeId: string,
    workstreamId: string,
    page: CheckpointPage,
  ): Promise<readonly Checkpoint[] | null>;
}

/**
 * What each command does: it applies from the statuses in `from` and then
 * sets the status `to`; it does nothing when the checkpoint is already in one
 * of the statuses in `already`; from any other status it is refused. `reopen`
 * takes a closed checkpoint back to work, and leaves an open one alone.
 */
const commandTable: Record<
  CheckpointCommandName,
  {
    readonly from: readonly CheckpointStatus[];
    readonly already: readonly CheckpointStatus[];
    readonly to: CheckpointStatus;
    readonly event: string;
  }
> = {
  start: {
    from: ['not_started'],
    already: ['in_progress'],
    to: 'in_progress',
    event: 'checkpoint.started',
  },
  complete: {
    from: ['not_started', 'in_progress'],
    already: ['completed'],
    to: 'completed',
    event: 'checkpoint.completed',
  },
  cancel: {
    from: ['not_started', 'in_progress'],
    already: ['cancelled'],
    to: 'cancelled',
    event: 'checkpoint.cancelled',
  },
  reopen: {
    from: ['completed', 'cancelled'],
    already: ['not_started', 'in_progress'],
    to: 'in_progress',
    event: 'checkpoint.reopened',
  },
};

/** The initiative's workstream, if the organization has that pair. */
async function workstreamExists(
  tx: Transaction,
  organizationId: string,
  initiativeId: string,
  workstreamId: string,
): Promise<boolean> {
  const [found] = await tx
    .select({ id: workstreams.id })
    .from(workstreams)
    .where(
      and(
        eq(workstreams.organizationId, organizationId),
        eq(workstreams.initiativeId, initiativeId),
        eq(workstreams.id, workstreamId),
      ),
    )
    .limit(1);

  return found !== undefined;
}

/** A checkpoint row with the initiative of its workstream, without assignees. */
function selectCheckpoints(tx: Transaction) {
  return tx
    .select({
      id: checkpoints.id,
      workstreamId: checkpoints.workstreamId,
      initiativeId: workstreams.initiativeId,
      title: checkpoints.title,
      status: checkpoints.status,
      dueDate: checkpoints.dueDate,
      completedAt: checkpoints.completedAt,
      createdAt: checkpoints.createdAt,
      updatedAt: checkpoints.updatedAt,
    })
    .from(checkpoints)
    .innerJoin(
      workstreams,
      and(
        eq(workstreams.organizationId, checkpoints.organizationId),
        eq(workstreams.id, checkpoints.workstreamId),
      ),
    );
}

type CheckpointRow = Awaited<ReturnType<typeof selectCheckpoints>>[number];

interface Assignment {
  readonly membershipId: string;
  readonly userId: string;
}

/** The assignees of each checkpoint, by checkpoint id, ordered by user id. */
export async function assignmentsOf(
  tx: Transaction,
  organizationId: string,
  checkpointIds: readonly string[],
): Promise<Map<string, Assignment[]>> {
  const found = new Map<string, Assignment[]>();

  if (checkpointIds.length === 0) {
    return found;
  }

  const rows = await tx
    .select({
      checkpointId: checkpointAssignees.checkpointId,
      membershipId: checkpointAssignees.membershipId,
      userId: memberships.userId,
    })
    .from(checkpointAssignees)
    .innerJoin(
      memberships,
      and(
        eq(memberships.organizationId, checkpointAssignees.organizationId),
        eq(memberships.id, checkpointAssignees.membershipId),
      ),
    )
    .where(
      and(
        eq(checkpointAssignees.organizationId, organizationId),
        inArray(checkpointAssignees.checkpointId, [...checkpointIds]),
      ),
    )
    .orderBy(asc(memberships.userId));

  for (const { checkpointId, ...assignment } of rows) {
    found.set(checkpointId, [...(found.get(checkpointId) ?? []), assignment]);
  }

  return found;
}

function withAssignees(
  row: CheckpointRow,
  assignments: readonly Assignment[] = [],
): Checkpoint {
  return {
    ...row,
    assigneeUserIds: assignments.map((assignment) => assignment.userId),
  };
}

/** The active membership of each user id that has one, by user id. */
async function activeMembershipIds(
  tx: Transaction,
  organizationId: string,
  userIds: readonly string[],
): Promise<Map<string, string>> {
  if (userIds.length === 0) {
    return new Map();
  }

  const rows = await tx
    .select({ id: memberships.id, userId: memberships.userId })
    .from(memberships)
    .where(
      and(
        eq(memberships.organizationId, organizationId),
        inArray(memberships.userId, [...userIds]),
        isNull(memberships.removedAt),
      ),
    );

  return new Map(rows.map((row) => [row.userId, row.id]));
}

/** User ids from a request: lower case, each once, in the order the database sorts them. */
function normalized(userIds: readonly string[]): string[] {
  return [...new Set(userIds.map((id) => id.toLowerCase()))].sort();
}

/**
 * Checkpoint data access. Every query runs through `withContext` or
 * `withOutbox`, so row-level security applies as the restricted runtime role
 * (ADR 0004). The domain rules the database cannot see live here: a named
 * assignee must be an _active_ member, a status changes only by a command that
 * applies to it, and the caller is recorded as the actor.
 */
export function createCheckpointRepository(db: Database): CheckpointRepository {
  return {
    async create(context, initiativeId, workstreamId, input) {
      const id = randomUUID();
      const { organizationId } = context;

      return withOutbox<CreateCheckpointResult>(
        db,
        context,
        async (tx, events) => {
          await lockMembership(tx, organizationId, 'shared');
          const actorMembershipId = await findActiveMembershipId(
            tx,
            organizationId,
            context.userId,
          );

          if (!actorMembershipId) {
            return { ok: false, reason: 'not_a_member' };
          }

          if (
            !(await workstreamExists(
              tx,
              organizationId,
              initiativeId,
              workstreamId,
            ))
          ) {
            return { ok: false, reason: 'not_found' };
          }

          const assigneeUserIds = normalized(input.assigneeUserIds ?? []);
          const assignees = await activeMembershipIds(
            tx,
            organizationId,
            assigneeUserIds,
          );

          if (assigneeUserIds.some((userId) => !assignees.has(userId))) {
            return {
              ok: false,
              reason: 'invalid',
              problems: ['assignee_not_active_member'],
            };
          }

          const dueDate = input.dueDate ?? null;
          const [row] = await tx
            .insert(checkpoints)
            .values({
              id,
              organizationId,
              workstreamId,
              title: input.title,
              dueDate,
            })
            .returning();

          if (assigneeUserIds.length > 0) {
            await tx.insert(checkpointAssignees).values(
              assigneeUserIds.map((userId) => ({
                organizationId,
                checkpointId: id,
                membershipId: assignees.get(userId)!,
              })),
            );
          }

          const checkpoint: Checkpoint = {
            id,
            workstreamId,
            initiativeId,
            title: row!.title,
            status: row!.status,
            dueDate: row!.dueDate,
            completedAt: row!.completedAt,
            assigneeUserIds,
            createdAt: row!.createdAt,
            updatedAt: row!.updatedAt,
          };

          await tx.insert(activityEvents).values({
            organizationId,
            actorMembershipId,
            subjectType: 'checkpoint',
            subjectId: id,
            type: 'checkpoint.created',
            payload: {
              title: checkpoint.title,
              workstreamId,
              initiativeId,
              dueDate,
              assigneeUserIds,
            },
          });
          events.record({
            type: 'checkpoint.created',
            payload: { checkpointId: id, workstreamId, initiativeId },
          });

          return { ok: true, checkpoint };
        },
      );
    },

    async find(context, id) {
      return withContext(db, context, async (tx) => {
        const [row] = await selectCheckpoints(tx)
          .where(
            and(
              eq(checkpoints.organizationId, context.organizationId),
              eq(checkpoints.id, id),
            ),
          )
          .limit(1);

        if (!row) {
          return null;
        }

        const assignments = await assignmentsOf(tx, context.organizationId, [
          id,
        ]);

        return withAssignees(row, assignments.get(id));
      });
    },

    update(context, id, changes) {
      const { organizationId } = context;

      return withOutbox<UpdateCheckpointResult>(
        db,
        context,
        async (tx, events) => {
          await lockMembership(tx, organizationId, 'shared');
          const actorMembershipId = await findActiveMembershipId(
            tx,
            organizationId,
            context.userId,
          );

          if (!actorMembershipId) {
            return { ok: false, reason: 'not_a_member' };
          }

          const [row] = await selectCheckpoints(tx)
            .where(
              and(
                eq(checkpoints.organizationId, organizationId),
                eq(checkpoints.id, id),
              ),
            )
            .for('update', { of: checkpoints });

          if (!row) {
            return { ok: false, reason: 'not_found' };
          }

          const assignments =
            (await assignmentsOf(tx, organizationId, [id])).get(id) ?? [];
          const current = withAssignees(row, assignments);
          const clashes = changedElsewhere(current, changes, changes.expected, [
            'title',
            'dueDate',
          ]);

          if (clashes.length > 0) {
            return { ok: false, reason: 'changed_elsewhere', fields: clashes };
          }

          const wantedList =
            changes.assigneeUserIds && normalized(changes.assigneeUserIds);
          const readList = changes.expected?.assigneeUserIds;
          const next = {
            title: changes.title ?? current.title,
            dueDate:
              changes.dueDate !== undefined ? changes.dueDate : current.dueDate,
            assigneeUserIds: !wantedList
              ? current.assigneeUserIds
              : readList
                ? mergedAssignees(
                    current.assigneeUserIds,
                    wantedList,
                    normalized(readList),
                  )
                : wantedList,
          };
          const changed: Partial<
            Record<keyof typeof next, { from: unknown; to: unknown }>
          > = {};

          for (const field of Object.keys(next) as (keyof typeof next)[]) {
            if (
              JSON.stringify(next[field]) !== JSON.stringify(current[field])
            ) {
              changed[field] = { from: current[field], to: next[field] };
            }
          }

          if (Object.keys(changed).length === 0) {
            return { ok: true, checkpoint: current };
          }

          // Two lists within the limit can merge into one beyond it.
          if (
            changed.assigneeUserIds &&
            changes.maxAssignees !== undefined &&
            next.assigneeUserIds.length > changes.maxAssignees
          ) {
            return {
              ok: false,
              reason: 'invalid',
              problems: ['too_many_assignees'],
            };
          }

          const wanted = new Set(next.assigneeUserIds);
          const present = new Set(current.assigneeUserIds);
          const added = next.assigneeUserIds.filter(
            (userId) => !present.has(userId),
          );
          const removed = assignments.filter(
            (assignment) => !wanted.has(assignment.userId),
          );
          const addedMemberships = await activeMembershipIds(
            tx,
            organizationId,
            added,
          );

          if (added.some((userId) => !addedMemberships.has(userId))) {
            return {
              ok: false,
              reason: 'invalid',
              problems: ['assignee_not_active_member'],
            };
          }

          const [updated] = await tx
            .update(checkpoints)
            .set({
              ...(changed.title ? { title: next.title } : {}),
              ...(changed.dueDate ? { dueDate: next.dueDate } : {}),
              updatedAt: sql`now()`,
            })
            .where(
              and(
                eq(checkpoints.organizationId, organizationId),
                eq(checkpoints.id, id),
              ),
            )
            .returning({ updatedAt: checkpoints.updatedAt });

          if (removed.length > 0) {
            await tx.delete(checkpointAssignees).where(
              and(
                eq(checkpointAssignees.organizationId, organizationId),
                eq(checkpointAssignees.checkpointId, id),
                inArray(
                  checkpointAssignees.membershipId,
                  removed.map((assignment) => assignment.membershipId),
                ),
              ),
            );
          }

          if (added.length > 0) {
            await tx.insert(checkpointAssignees).values(
              added.map((userId) => ({
                organizationId,
                checkpointId: id,
                membershipId: addedMemberships.get(userId)!,
              })),
            );
          }

          const [history] = await tx
            .insert(activityEvents)
            .values({
              organizationId,
              actorMembershipId,
              subjectType: 'checkpoint',
              subjectId: id,
              type: 'checkpoint.updated',
              payload: { changes: changed },
            })
            .returning({ id: activityEvents.id });
          events.record({
            type: 'checkpoint.updated',
            payload: {
              checkpointId: id,
              workstreamId: current.workstreamId,
              initiativeId: current.initiativeId,
              changedFields: Object.keys(changed),
              // Who was taken off is read from it: an event names no user.
              activityId: history!.id,
            },
          });

          return {
            ok: true,
            checkpoint: { ...current, ...next, updatedAt: updated!.updatedAt },
          };
        },
      );
    },

    command(context, id, command) {
      const { organizationId } = context;
      const rule = commandTable[command];

      return withOutbox<CheckpointCommandResult>(
        db,
        context,
        async (tx, events) => {
          await lockMembership(tx, organizationId, 'shared');
          const actorMembershipId = await findActiveMembershipId(
            tx,
            organizationId,
            context.userId,
          );

          if (!actorMembershipId) {
            return { ok: false, reason: 'not_a_member' };
          }

          const [row] = await selectCheckpoints(tx)
            .where(
              and(
                eq(checkpoints.organizationId, organizationId),
                eq(checkpoints.id, id),
              ),
            )
            .for('update', { of: checkpoints });

          if (!row) {
            return { ok: false, reason: 'not_found' };
          }

          const assignments =
            (await assignmentsOf(tx, organizationId, [id])).get(id) ?? [];
          const current = withAssignees(row, assignments);

          if (rule.already.includes(current.status)) {
            return { ok: true, checkpoint: current };
          }

          if (!rule.from.includes(current.status)) {
            return {
              ok: false,
              reason: 'invalid_status_change',
              status: current.status,
            };
          }

          const [updated] = await tx
            .update(checkpoints)
            .set({
              status: rule.to,
              completedAt: rule.to === 'completed' ? sql`now()` : null,
              updatedAt: sql`now()`,
            })
            .where(
              and(
                eq(checkpoints.organizationId, organizationId),
                eq(checkpoints.id, id),
              ),
            )
            .returning({
              completedAt: checkpoints.completedAt,
              updatedAt: checkpoints.updatedAt,
            });

          await tx.insert(activityEvents).values({
            organizationId,
            actorMembershipId,
            subjectType: 'checkpoint',
            subjectId: id,
            type: rule.event,
            payload: { from: current.status, to: rule.to },
          });
          let { assigneeUserIds } = current;

          // Those who left keep finished work, not work that is open again.
          if (
            finishedCheckpointStatuses.includes(current.status) &&
            !finishedCheckpointStatuses.includes(rule.to)
          ) {
            await releaseFormerAssignees(
              tx,
              organizationId,
              actorMembershipId,
              id,
            );
            assigneeUserIds = (
              (await assignmentsOf(tx, organizationId, [id])).get(id) ?? []
            ).map((assignment) => assignment.userId);
          }
          events.record({
            type: rule.event,
            payload: {
              checkpointId: id,
              workstreamId: current.workstreamId,
              initiativeId: current.initiativeId,
              from: current.status,
              to: rule.to,
            },
          });

          return {
            ok: true,
            checkpoint: {
              ...current,
              assigneeUserIds,
              status: rule.to,
              completedAt: updated!.completedAt,
              updatedAt: updated!.updatedAt,
            },
          };
        },
      );
    },

    list(context, initiativeId, workstreamId, { limit, after }) {
      const { organizationId } = context;

      return withContext(db, context, async (tx) => {
        if (
          !(await workstreamExists(
            tx,
            organizationId,
            initiativeId,
            workstreamId,
          ))
        ) {
          return null;
        }

        const dueKey = sql`coalesce(${checkpoints.dueDate}, ${noDueDateKey}::date)`;
        const rows = await selectCheckpoints(tx)
          .where(
            and(
              eq(checkpoints.organizationId, organizationId),
              eq(checkpoints.workstreamId, workstreamId),
              after
                ? or(
                    gt(dueKey, sql`${after[0]}::date`),
                    and(
                      sql`${dueKey} = ${after[0]}::date`,
                      gt(checkpoints.title, after[1]),
                    ),
                    and(
                      sql`${dueKey} = ${after[0]}::date`,
                      eq(checkpoints.title, after[1]),
                      gt(checkpoints.id, after[2]),
                    ),
                  )
                : undefined,
            ),
          )
          .orderBy(asc(dueKey), asc(checkpoints.title), asc(checkpoints.id))
          .limit(limit);
        const assignments = await assignmentsOf(
          tx,
          organizationId,
          rows.map((row) => row.id),
        );

        return rows.map((row) => withAssignees(row, assignments.get(row.id)));
      });
    },
  };
}
