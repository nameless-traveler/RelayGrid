import { randomUUID } from 'node:crypto';

import { and, asc, eq, gt, isNull, or } from 'drizzle-orm';

import type { Database } from '../client.js';
import { withContext } from '../context.js';
import { withOutbox } from '../outbox.js';
import {
  memberships,
  organizations,
  users,
  type MembershipRole,
} from '../schema.js';

/** An organization as seen by one of its members. */
export interface OrganizationSummary {
  readonly id: string;
  readonly name: string;
  readonly slug: string;
  /** The caller's own role in the organization. */
  readonly role: MembershipRole;
}

/** An active member of an organization, as shown to its other members. */
export interface OrganizationMember {
  readonly userId: string;
  readonly name: string;
  readonly email: string;
  readonly role: MembershipRole;
}

/** Where to start and how many rows to read in a member listing. */
export interface MemberPage {
  readonly limit: number;
  /** The `[name, email]` of the last member already seen. */
  readonly after?: readonly [name: string, email: string] | null;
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
  /**
   * Resolves a slug to the organization, but only if the user is an active
   * member. A slug that does not exist and one the user does not belong to
   * both give null, so the two cannot be told apart.
   */
  findForMember(
    userId: string,
    slug: string,
  ): Promise<OrganizationSummary | null>;
  /**
   * Lists the active members of an organization ordered by name, then email,
   * which is a total order because emails are unique. Returns at most `limit`
   * rows after the key `[name, email]` when `after` is given. The caller must
   * already have verified that `userId` is a member (see `findForMember`).
   */
  listMembers(
    userId: string,
    organizationId: string,
    page: MemberPage,
  ): Promise<readonly OrganizationMember[]>;
}

const UNIQUE_VIOLATION = '23505';

const summaryColumns = {
  id: organizations.id,
  name: organizations.name,
  slug: organizations.slug,
  role: memberships.role,
};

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
        await withOutbox(
          db,
          { userId, organizationId: id },
          async (tx, events) => {
            await tx.insert(organizations).values({ id, name, slug });
            await tx
              .insert(memberships)
              .values({ organizationId: id, userId, role: 'owner' });
            events.record({
              type: 'organization.created',
              payload: { name, slug },
            });
          },
        );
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
          .select(summaryColumns)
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

    async findForMember(userId, slug) {
      const [found] = await withContext(db, { userId }, (tx) =>
        tx
          .select(summaryColumns)
          .from(memberships)
          .innerJoin(
            organizations,
            eq(organizations.id, memberships.organizationId),
          )
          .where(
            and(
              eq(memberships.userId, userId),
              isNull(memberships.removedAt),
              eq(organizations.slug, slug),
            ),
          )
          .limit(1),
      );

      return found ?? null;
    },

    listMembers(userId, organizationId, { limit, after }) {
      return withContext(db, { userId, organizationId }, (tx) =>
        tx
          .select({
            userId: users.id,
            name: users.name,
            email: users.email,
            role: memberships.role,
          })
          .from(memberships)
          .innerJoin(users, eq(users.id, memberships.userId))
          .where(
            and(
              eq(memberships.organizationId, organizationId),
              isNull(memberships.removedAt),
              after
                ? or(
                    gt(users.name, after[0]),
                    and(eq(users.name, after[0]), gt(users.email, after[1])),
                  )
                : undefined,
            ),
          )
          .orderBy(asc(users.name), asc(users.email))
          .limit(limit),
      );
    },
  };
}
