import { randomUUID } from 'node:crypto';

import { and, asc, eq, isNull } from 'drizzle-orm';

import type { Database } from '../client.js';
import { withContext } from '../context.js';
import { memberships, organizations, type MembershipRole } from '../schema.js';

/** An organization as seen by one of its members. */
export interface OrganizationSummary {
  readonly id: string;
  readonly name: string;
  readonly slug: string;
  /** The caller's own role in the organization. */
  readonly role: MembershipRole;
}

export interface CreateOrganizationInput {
  readonly name: string;
  readonly slug: string;
}

export type CreateOrganizationResult =
  | { readonly ok: true; readonly organization: OrganizationSummary }
  | { readonly ok: false; readonly reason: 'slug_taken' };

export interface OrganizationRepository {
  /** Creates an organization with the caller as its owner. */
  create(
    userId: string,
    input: CreateOrganizationInput,
  ): Promise<CreateOrganizationResult>;
  /** Lists the organizations the caller actively belongs to, by name. */
  listForUser(userId: string): Promise<readonly OrganizationSummary[]>;
}

const UNIQUE_VIOLATION = '23505';

/** Drizzle wraps driver errors, so look through `cause` for the SQLSTATE. */
function isUniqueViolation(error: unknown): boolean {
  let current: unknown = error;

  while (current && typeof current === 'object') {
    const { code, cause } = current as { code?: unknown; cause?: unknown };

    if (code === UNIQUE_VIOLATION) {
      return true;
    }

    current = cause;
  }

  return false;
}

/**
 * Organization data access. Every query runs through `withContext`, so
 * row-level security applies as the restricted runtime role (ADR 0004).
 */
export function createOrganizationRepository(
  db: Database,
): OrganizationRepository {
  return {
    async create(userId, { name, slug }) {
      // The new organization's id is the context, so its own rows are visible
      // and writable inside this transaction and nowhere else.
      const id = randomUUID();

      try {
        await withContext(db, { userId, organizationId: id }, async (tx) => {
          await tx.insert(organizations).values({ id, name, slug });
          await tx
            .insert(memberships)
            .values({ organizationId: id, userId, role: 'owner' });
        });
      } catch (error) {
        if (isUniqueViolation(error)) {
          return { ok: false, reason: 'slug_taken' };
        }

        throw error;
      }

      return { ok: true, organization: { id, name, slug, role: 'owner' } };
    },

    listForUser(userId) {
      return withContext(db, { userId }, (tx) =>
        tx
          .select({
            id: organizations.id,
            name: organizations.name,
            slug: organizations.slug,
            role: memberships.role,
          })
          .from(memberships)
          .innerJoin(
            organizations,
            eq(organizations.id, memberships.organizationId),
          )
          .where(
            and(eq(memberships.userId, userId), isNull(memberships.removedAt)),
          )
          .orderBy(asc(organizations.name)),
      );
    },
  };
}
