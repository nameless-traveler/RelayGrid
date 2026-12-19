import { initiativeStatuses } from '@relaygrid/contracts';

/** What the server pages and the create form both need; nothing here touches the API or the session. */
export type InitiativeStatus = (typeof initiativeStatuses)[number];

const statusLabels: Record<InitiativeStatus, string> = {
  planned: 'Planned',
  active: 'Active',
  on_hold: 'On hold',
  completed: 'Completed',
  cancelled: 'Cancelled',
};

export function statusLabel(status: InitiativeStatus): string {
  return statusLabels[status];
}

/** Every status with its words, in the order the contract lists them. */
export const statusOptions = initiativeStatuses.map((status) => ({
  value: status,
  label: statusLabels[status],
}));

/** The address of a page of the list: the first page has no cursor. */
export function listHref(slug: string, cursor?: string): string {
  const base = `/orgs/${encodeURIComponent(slug)}/initiatives`;

  return cursor === undefined
    ? base
    : `${base}?after=${encodeURIComponent(cursor)}`;
}

export function newHref(slug: string): string {
  return `${listHref(slug)}/new`;
}

/** The page of one initiative, or of a later page of its workstreams (`?after=`). */
export function detailHref(
  slug: string,
  initiativeId: string,
  cursor?: string,
): string {
  const base = `${listHref(slug)}/${encodeURIComponent(initiativeId)}`;

  return cursor === undefined
    ? base
    : `${base}?after=${encodeURIComponent(cursor)}`;
}

export function newWorkstreamHref(slug: string, initiativeId: string): string {
  return `${detailHref(slug, initiativeId)}/workstreams/new`;
}

/** The page of one workstream of an initiative. */
export function workstreamHref(
  slug: string,
  initiativeId: string,
  workstreamId: string,
): string {
  return `${detailHref(slug, initiativeId)}/workstreams/${encodeURIComponent(workstreamId)}`;
}

/** The API lets only owners and operators create and change initiatives; the pages offer it to no one else. */
export function canManageInitiatives(role: string): boolean {
  return role === 'owner' || role === 'operator';
}
