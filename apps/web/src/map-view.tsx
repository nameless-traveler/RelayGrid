import { Button, SelectField } from '@relaygrid/design-system';
import NextLink from 'next/link';

import { checkpointHref, checkpointStatusLabel } from './checkpoint-shared';
import type { DeliveryMap, MapCheckpoint } from './delivery-map';
import {
  filterCheckpoints,
  filterNames,
  isFiltered,
  mapHref,
  mapPageSize,
  mapViewHref,
  mapViews,
  type FilterChoices,
  type FilterName,
  type MapFilters,
  type MapView as View,
} from './map-filters';
import { MapDiagram, MapTimeline } from './map-pictures';
import {
  checkpointByIdHref,
  levelLabel,
  testingText,
} from './readiness-shared';

const fields: Record<FilterName, { label: string; any: string }> = {
  workstream: { label: 'Workstream', any: 'Any workstream' },
  owner: { label: 'Assigned to', any: 'Anyone' },
  status: { label: 'Status', any: 'Any status' },
  risk: { label: 'Readiness', any: 'Any readiness' },
};

const viewLabels: Record<View, string> = {
  list: 'List',
  diagram: 'Diagram',
  timeline: 'Timeline',
};

/**
 * Who a checkpoint is assigned to, in words. Names are given to owners and
 * operators only; anyone else is told of their own assignment and no other.
 */
function assignedText(
  assigneeUserIds: readonly string[],
  userId: string,
  names: Record<string, string> | undefined,
): string | null {
  if (names === undefined) {
    return assigneeUserIds.includes(userId) ? 'Assigned to you' : null;
  }

  return assigneeUserIds.length === 0
    ? 'Assigned to no one'
    : `Assigned to ${assigneeUserIds
        .map((id) => (id === userId ? 'you' : (names[id] ?? 'Former member')))
        .join(', ')}`;
}

/**
 * The delivery map: a form of filters that works as any page address does, and
 * the checkpoints that pass it as a list, a diagram, or a timeline. The list
 * holds everything the pictures show.
 */
export function MapView({
  slug,
  map,
  userId,
  names,
  choices,
  filters,
  view = 'list',
  show = mapPageSize,
}: {
  slug: string;
  map: DeliveryMap;
  userId: string;
  /** Member names by user id, for owners and operators. */
  names: Record<string, string> | undefined;
  choices: FilterChoices;
  filters: MapFilters;
  view?: View;
  /** How many of the checkpoints that match to show. */
  show?: number;
}) {
  const href = mapHref(slug, map.initiative.id);
  const matched = filterCheckpoints(map.checkpoints, filters);
  // The most severe first; the rest follow on request, so a large map stays light.
  const shown = matched.slice(0, show);
  const hidden = matched.length - shown.length;
  const workstreams = new Map(
    map.workstreams.map(({ id, name }) => [id, name]),
  );
  const item = (checkpoint: MapCheckpoint) => {
    const assigned = assignedText(checkpoint.assigneeUserIds, userId, names);

    return (
      <li key={checkpoint.id} id={`checkpoint-${checkpoint.id}`}>
        <p className="initiative-name">
          <NextLink
            className="rg-link"
            href={checkpointHref(
              slug,
              map.initiative.id,
              checkpoint.workstreamId,
              checkpoint.id,
            )}
          >
            {checkpoint.title}
          </NextLink>
        </p>
        <p>
          {levelLabel(checkpoint.level)} ·{' '}
          {checkpointStatusLabel(checkpoint.status)} ·{' '}
          {workstreams.get(checkpoint.workstreamId)}
        </p>
        <p>
          {checkpoint.dueDate === null
            ? 'No due date'
            : `Due ${checkpoint.dueDate}`}
        </p>
        <p>{testingText(checkpoint.checks)}</p>
        {assigned === null ? null : <p>{assigned}</p>}
        {checkpoint.blockers.length === 0 ? null : (
          <>
            <p>Depends on:</p>
            <ul className="map-blockers">
              {checkpoint.blockers.map((blocker) => (
                <li key={blocker.id}>
                  <NextLink
                    className="rg-link"
                    href={checkpointByIdHref(slug, blocker.id)}
                  >
                    {blocker.title}
                  </NextLink>{' '}
                  ({checkpointStatusLabel(blocker.status)}
                  {blocker.initiativeId === map.initiative.id
                    ? ''
                    : ', in another initiative'}
                  )
                </li>
              ))}
            </ul>
            {checkpoint.moreBlockers === 0 ? null : (
              <p>And {checkpoint.moreBlockers} more, on its page.</p>
            )}
          </>
        )}
      </li>
    );
  };

  return (
    <>
      <nav aria-label="View" className="map-views">
        {mapViews.map((each) => (
          <NextLink
            key={each}
            className="rg-link"
            href={mapViewHref(href, each, filters, show)}
            aria-current={each === view ? 'page' : undefined}
          >
            {viewLabels[each]}
          </NextLink>
        ))}
      </nav>
      {/* The key makes the choices follow the address when only that changes. */}
      <form
        key={[view, ...filterNames.map((name) => filters[name])].join('|')}
        className="map-filters"
        method="get"
        action={`${href}#results`}
        aria-label="Filters"
      >
        {view === 'list' ? null : (
          <input type="hidden" name="view" value={view} />
        )}
        {filterNames.map((name) => (
          <SelectField
            key={name}
            label={fields[name].label}
            name={name}
            defaultValue={filters[name]}
          >
            <option value="">{fields[name].any}</option>
            {choices[name].map((choice) => (
              <option key={choice.value} value={choice.value}>
                {choice.label}
              </option>
            ))}
          </SelectField>
        ))}
        <Button type="submit">Apply filters</Button>
      </form>
      <h2 id="results" tabIndex={-1}>
        Checkpoints
      </h2>
      <p>
        Showing {shown.length} of {map.checkpoints.length}.
        {view === 'list'
          ? ' Blocked first, then at risk, on track, and closed.'
          : null}
        {hidden === 0
          ? null
          : ` ${hidden} more are not shown yet; the most severe come first.`}
      </p>
      {map.moreCheckpoints === 0 ? null : (
        <p>
          This initiative has {map.moreCheckpoints} more that are less severe.
          They are not listed, and the filters do not search them.
        </p>
      )}
      {isFiltered(filters) ? (
        <p>
          <NextLink className="rg-link" href={mapViewHref(href, view)}>
            Clear filters
          </NextLink>
        </p>
      ) : null}
      {shown.length === 0 ? (
        <p>
          {map.checkpoints.length === 0
            ? 'This initiative has no checkpoints yet.'
            : 'No checkpoint matches these filters.'}
        </p>
      ) : view === 'diagram' ? (
        <MapDiagram slug={slug} map={map} shown={shown} />
      ) : view === 'timeline' ? (
        <MapTimeline slug={slug} map={map} shown={shown} />
      ) : (
        <ol className="initiative-list" aria-labelledby="results">
          {shown.map(item)}
        </ol>
      )}
      {hidden === 0 ? null : (
        <p>
          {/* A plain link: the browser then starts at the first one added. */}
          <a
            className="rg-link"
            href={`${mapViewHref(href, view, filters, show + mapPageSize)}#${
              view === 'list' ? `checkpoint-${matched[show]!.id}` : 'results'
            }`}
          >
            Show {Math.min(mapPageSize, hidden)} more
          </a>
        </p>
      )}
    </>
  );
}
