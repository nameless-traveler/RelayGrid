import type { FastifyRequest } from 'fastify';

import { getTenant } from './context.js';

/**
 * Members must not learn which work is assigned to other members. Owners and
 * operators see every owner. A contributor or viewer sees an owner only when
 * it is themselves; for every other record `ownerUserId` is `null`, the same
 * as for a record with no owner, so the response cannot tell them whose it
 * is. Apply this in the route, after the page is built, so ordering and
 * cursors are unchanged.
 */
export function maskOwner<T extends { readonly ownerUserId: string | null }>(
  request: FastifyRequest,
  record: T,
): T {
  const { member } = getTenant(request);

  if (member.role === 'owner' || member.role === 'operator') {
    return record;
  }

  return record.ownerUserId === member.userId
    ? record
    : { ...record, ownerUserId: null };
}

/**
 * The same rule for a record with several assignees (a checkpoint). Owners
 * and operators see every assignee. A contributor or viewer sees only
 * themselves, when they are one, so the list cannot tell them who else the
 * work is assigned to, or how many people share it. Apply this in the route,
 * after the page is built, so ordering and cursors are unchanged.
 */
export function maskAssignees<
  T extends { readonly assigneeUserIds: readonly string[] },
>(request: FastifyRequest, record: T): T {
  const { member } = getTenant(request);

  if (member.role === 'owner' || member.role === 'operator') {
    return record;
  }

  return {
    ...record,
    assigneeUserIds: record.assigneeUserIds.filter(
      (userId) => userId === member.userId,
    ),
  };
}
