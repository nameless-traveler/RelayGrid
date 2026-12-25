import { checkpointStatuses, maxMapCheckpoints } from '@relaygrid/contracts';

import { checkpointStatusLabel } from './checkpoint-shared';
import type { MapCheckpoint } from './delivery-map';
import { detailHref } from './initiative-shared';
import { levelLabel, type ReadinessLevel } from './readiness-shared';

/**
 * The filters of the delivery map, kept in the address so that a filtered view
 * can be shared or bookmarked. Nothing here touches the API or the session.
 */

export function mapHref(slug: string, initiativeId: string): string {
  return `${detailHref(slug, initiativeId)}/map`;
}

/** Most severe first, as the map lists them. */
const levels: readonly ReadinessLevel[] = [
  'blocked',
  'at_risk',
  'on_track',
  'closed',
];

/** The owner choice for work nobody is assigned to. */
export const noOwner = 'none';

/** The same data as a list, a dependency diagram, or a timeline. */
export const mapViews = ['list', 'diagram', 'timeline'] as const;

export type MapView = (typeof mapViews)[number];

export function viewFromSearch(
  search: Readonly<Record<string, string | string[] | undefined>>,
): MapView {
  return mapViews.find((view) => view === search['view']) ?? 'list';
}

export const filterNames = ['workstream', 'owner', 'status', 'risk'] as const;

export type FilterName = (typeof filterNames)[number];

/** The chosen value of each filter; empty means any. */
export type MapFilters = Record<FilterName, string>;

export interface Choice {
  readonly value: string;
  readonly label: string;
}

export type FilterChoices = Record<FilterName, readonly Choice[]>;

/**
 * What can be chosen. `people` is given to owners and operators, who see every
 * assignee. Anyone else is shown only their own assignments, so they can ask
 * for their own work and nothing else.
 */
export function filterChoices(
  workstreams: readonly { id: string; name: string }[],
  userId: string,
  people: readonly Choice[] | undefined,
): FilterChoices {
  return {
    workstream: workstreams.map(({ id, name }) => ({ value: id, label: name })),
    owner:
      people === undefined
        ? [{ value: userId, label: 'Me' }]
        : [{ value: noOwner, label: 'No one' }, ...people],
    status: checkpointStatuses.map((value) => ({
      value,
      label: checkpointStatusLabel(value),
    })),
    risk: levels.map((value) => ({ value, label: levelLabel(value) })),
  };
}

/** The filters of an address. A value that is not one of the choices is ignored. */
export function filtersFromSearch(
  search: Readonly<Record<string, string | string[] | undefined>>,
  choices: FilterChoices,
): MapFilters {
  const chosen = (name: FilterName) => {
    const value = search[name];

    return typeof value === 'string' &&
      choices[name].some((choice) => choice.value === value)
      ? value
      : '';
  };

  return {
    workstream: chosen('workstream'),
    owner: chosen('owner'),
    status: chosen('status'),
    risk: chosen('risk'),
  };
}

export function isFiltered(filters: MapFilters): boolean {
  return filterNames.some((name) => filters[name] !== '');
}

/** How many checkpoints a view shows at first, and adds each time. */
export const mapPageSize = 100;

/** How many the address asks for: at least a page, at most a whole map. */
export function showFromSearch(
  search: Readonly<Record<string, string | string[] | undefined>>,
): number {
  const asked = Number(search['show']);

  return Number.isInteger(asked) && asked > mapPageSize
    ? Math.min(asked, maxMapCheckpoints)
    : mapPageSize;
}

/** The address of one view with these filters, showing this many. */
export function mapViewHref(
  mapAddress: string,
  view: MapView,
  filters?: MapFilters,
  show = mapPageSize,
): string {
  const query = new URLSearchParams(view === 'list' ? {} : { view });

  for (const name of filterNames) {
    if (filters?.[name]) query.set(name, filters[name]);
  }

  if (show > mapPageSize) query.set('show', String(show));

  return query.size === 0 ? mapAddress : `${mapAddress}?${query.toString()}`;
}

/** The checkpoints that pass every filter, in the order the API gave. */
export function filterCheckpoints(
  checkpoints: readonly MapCheckpoint[],
  { workstream, owner, status, risk }: MapFilters,
): MapCheckpoint[] {
  return checkpoints.filter(
    (checkpoint) =>
      (workstream === '' || checkpoint.workstreamId === workstream) &&
      (status === '' || checkpoint.status === status) &&
      (risk === '' || checkpoint.level === risk) &&
      (owner === '' ||
        (owner === noOwner
          ? checkpoint.assigneeUserIds.length === 0
          : checkpoint.assigneeUserIds.includes(owner))),
  );
}
