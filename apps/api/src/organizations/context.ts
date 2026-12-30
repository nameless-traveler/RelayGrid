import { organizationSlugSchema } from '@relaygrid/contracts';
import type { FastifyRequest } from 'fastify';

import { getAuthSession } from '../auth/plugin.js';
import { forbidden, notFound, validationFailed } from '../http/errors.js';

import type { MembershipRole, OrganizationService } from './port.js';

/**
 * The verified answer to "who is asking, and for which organization".
 * It exists only after `requireMember` has checked the caller's membership,
 * and everything downstream reads this instead of anything the client sent
 * (ADR 0005).
 */
export interface TenantContext {
  readonly organization: {
    readonly id: string;
    readonly name: string;
    readonly slug: string;
  };
  readonly member: {
    readonly userId: string;
    readonly role: MembershipRole;
  };
}

declare module 'fastify' {
  interface FastifyRequest {
    /** Set by `requireMember` on /v1/orgs/:orgSlug routes; null elsewhere. */
    tenant: TenantContext | null;
  }
}

/** Client-supplied names for an organization id that must never be read. */
const forbiddenOrganizationKeys = ['organization_id', 'organizationId'];

function readSlug(request: FastifyRequest): string | null {
  const params: unknown = request.params;

  if (params && typeof params === 'object' && 'orgSlug' in params) {
    return typeof params.orgSlug === 'string' ? params.orgSlug : null;
  }

  return null;
}

function offendingKeys(value: unknown): string[] {
  if (!value || typeof value !== 'object') {
    return [];
  }

  return forbiddenOrganizationKeys.filter((key) => key in value);
}

/**
 * Resolves `:orgSlug` against the caller's own active memberships. A slug that
 * does not exist and one the caller does not belong to both answer 404, so
 * the response never confirms that another organization exists.
 * Run it after the session guard.
 */
export function createMemberGuard(organizations: OrganizationService) {
  return async function requireMember(request: FastifyRequest): Promise<void> {
    const { user } = getAuthSession(request);
    const slug = readSlug(request);
    // A slug the API could never have issued is unknown, and is not sent to
    // the database: PostgreSQL refuses a text with a NUL byte.
    const organization =
      slug && organizationSlugSchema.safeParse(slug).success
        ? await organizations.findForMember(user.id, slug)
        : null;

    if (!organization) {
      throw notFound('Organization not found.');
    }

    request.tenant = {
      organization: {
        id: organization.id,
        name: organization.name,
        slug: organization.slug,
      },
      member: { userId: user.id, role: organization.role },
    };
  };
}

/**
 * Rejects a request that names an organization id in its query string or
 * body. The organization comes from the path and membership only, so a
 * client-sent id is never ignored silently. Run it after `requireMember`.
 */
export async function rejectClientOrganizationId(
  request: FastifyRequest,
): Promise<void> {
  const fields = [
    ...new Set([
      ...offendingKeys(request.query),
      ...offendingKeys(request.body),
    ]),
  ];

  if (fields.length > 0) {
    throw validationFailed(
      fields.map((path) => ({ path, code: 'not_allowed' })),
      'The organization is chosen by the URL, not by a parameter.',
    );
  }
}

/** Returns the tenant context; only call it in routes behind `requireMember`. */
export function getTenant(request: FastifyRequest): TenantContext {
  if (!request.tenant) {
    throw new Error('getTenant was called on a route without requireMember.');
  }

  return request.tenant;
}

/** Allows only the listed roles; run it after `requireMember`. */
export function requireRole(...allowed: readonly MembershipRole[]) {
  return async function requireAllowedRole(
    request: FastifyRequest,
  ): Promise<void> {
    if (!allowed.includes(getTenant(request).member.role)) {
      throw forbidden();
    }
  };
}
