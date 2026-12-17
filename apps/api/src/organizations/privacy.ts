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
