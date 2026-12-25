import { checkpointHref, checkpointStatusLabel } from './checkpoint-shared';
import type { DeliveryMap, MapCheckpoint } from './delivery-map';
import {
  layoutDiagram,
  layoutTimeline,
  nodeHeight,
  nodeWidth,
  timelineAxisWidth,
  timelineLabelWidth,
  timelineRowHeight,
  type DiagramNode,
} from './map-layout';
import { checkpointByIdHref, levelLabel } from './readiness-shared';

/*
 * The delivery map drawn: SVG made on the server, styled by class because the
 * Content-Security-Policy allows no inline style. Every word on a mark is also
 * in the list view, and each mark is a link to the checkpoint's page.
 */

/** A title cut to fit its mark; the whole of it is in the tooltip. */
function short(title: string): string {
  return title.length > 23 ? `${title.slice(0, 22)}…` : title;
}

/**
 * A mark's accessible name: the words on it, in their order, so that someone
 * can ask a voice control for what they see, then what the mark cannot hold.
 */
function markName(
  title: string,
  words: readonly string[],
  more: readonly string[] = [],
): string {
  const shown = short(title);

  return [
    shown,
    ...words,
    ...(shown === title ? [] : [`in full: ${title}`]),
    ...more,
  ].join(', ');
}

function ownHref(
  slug: string,
  initiativeId: string,
  checkpoint: MapCheckpoint,
): string {
  return checkpointHref(
    slug,
    initiativeId,
    checkpoint.workstreamId,
    checkpoint.id,
  );
}

function dueText(date: string | null): string {
  return date === null ? 'No due date' : `Due ${date}`;
}

export function MapDiagram({
  slug,
  map,
  shown,
}: {
  slug: string;
  map: DeliveryMap;
  shown: readonly MapCheckpoint[];
}) {
  const { nodes, edges, unconnected, width, height } = layoutDiagram(shown);
  const node = ({ id, x, y, checkpoint, blocker }: DiagramNode) => {
    const title = checkpoint?.title ?? blocker!.title;
    const note =
      checkpoint !== undefined
        ? levelLabel(checkpoint.level)
        : `${checkpointStatusLabel(blocker!.status)}, ${
            blocker!.initiativeId === map.initiative.id
              ? 'not in this view'
              : 'another initiative'
          }`;
    const waits = checkpoint?.blockers.map((each) => each.title) ?? [];
    const more = checkpoint?.moreBlockers ?? 0;

    return (
      <a
        key={id}
        className={`map-node ${checkpoint === undefined ? 'map-outside' : `map-${checkpoint.level}`}`}
        href={
          checkpoint === undefined
            ? checkpointByIdHref(slug, id)
            : ownHref(slug, map.initiative.id, checkpoint)
        }
        aria-label={markName(
          title,
          [note, ...(more === 0 ? [] : [`${more} more not drawn`])],
          waits.length === 0 ? [] : [`waits for ${waits.join(', ')}`],
        )}
      >
        {short(title) === title ? null : <title>{title}</title>}
        <svg x={x + 2} y={y + 2} width={nodeWidth} height={nodeHeight}>
          <rect
            x="1.5"
            y="1.5"
            width={nodeWidth - 3}
            height={nodeHeight - 3}
            rx="6"
          />
          <text className="map-title" x="12" y="26">
            {short(title)}
          </text>{' '}
          <text className="map-note" x="12" y="48">
            {note}
            {more === 0 ? '' : ` · ${more} more not drawn`}
          </text>
        </svg>
      </a>
    );
  };

  return (
    <>
      {unconnected === 0 ? null : (
        <p>
          Not drawn: {unconnected} that wait for nothing and that nothing shown
          waits for. The list has them.
        </p>
      )}
      {nodes.length === 0 ? null : (
        <>
          <p>
            Each arrow points to a checkpoint that waits for the one before.
          </p>
          {/* A box that scrolls must be reachable to be scrolled by keyboard. */}
          <div
            className="map-scroll"
            role="region"
            aria-label="Dependency diagram"
            // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
            tabIndex={0}
          >
            <svg
              className="map-picture"
              width={width + 4}
              height={height + 4}
              viewBox={`0 0 ${width + 4} ${height + 4}`}
            >
              <defs>
                <marker
                  id="map-arrow"
                  viewBox="0 0 8 8"
                  refX="8"
                  refY="4"
                  markerWidth="8"
                  markerHeight="8"
                  orient="auto"
                >
                  <path className="map-arrow" d="M0 0L8 4L0 8Z" />
                </marker>
              </defs>
              {edges.map(({ from, to }) => {
                const x1 = from.x + nodeWidth + 2;
                const y1 = from.y + nodeHeight / 2 + 2;
                const x2 = to.x + 2;
                const y2 = to.y + nodeHeight / 2 + 2;
                const bend = (x2 - x1) / 2;

                return (
                  <path
                    key={`${from.id}-${to.id}`}
                    className="map-edge"
                    d={`M${x1} ${y1}C${x1 + bend} ${y1} ${x2 - bend} ${y2} ${x2} ${y2}`}
                    markerEnd="url(#map-arrow)"
                  />
                );
              })}
              {nodes.map(node)}
            </svg>
          </div>
        </>
      )}
    </>
  );
}

export function MapTimeline({
  slug,
  map,
  shown,
}: {
  slug: string;
  map: DeliveryMap;
  shown: readonly MapCheckpoint[];
}) {
  const { rows, start, end, today, initiativeDue, width, height } =
    layoutTimeline(shown, map);
  const middle = timelineLabelWidth + timelineAxisWidth / 2;
  // A date near the right end is written to the left of its mark.
  const nearEnd = (x: number) => x > middle;
  const line = (x: number, className: string, label: string, y: number) => (
    <>
      <line className={className} x1={x} y1={y + 6} x2={x} y2={height} />
      <text
        className="map-note"
        x={x}
        y={y}
        textAnchor={nearEnd(x) ? 'end' : 'start'}
      >
        {label}
      </text>
    </>
  );

  return (
    <>
      <p>
        By due date, from {start} to {end}.
      </p>
      {/* A box that scrolls must be reachable to be scrolled by keyboard. */}
      <div
        className="map-scroll"
        role="region"
        aria-label="Timeline"
        // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
        tabIndex={0}
      >
        <svg
          className="map-picture"
          width={width}
          height={height}
          viewBox={`0 0 ${width} ${height}`}
        >
          {line(today, 'map-today', `Today ${map.asOf}`, 20)}
          {map.initiative.dueDate === null
            ? null
            : line(
                initiativeDue!,
                'map-deadline',
                `Initiative due ${map.initiative.dueDate}`,
                44,
              )}
          {rows.map(({ checkpoint, x, y }) => (
            <a
              key={checkpoint.id}
              className={`map-node map-${checkpoint.level}`}
              href={ownHref(slug, map.initiative.id, checkpoint)}
              aria-label={markName(checkpoint.title, [
                levelLabel(checkpoint.level),
                dueText(checkpoint.dueDate),
              ])}
            >
              {short(checkpoint.title) === checkpoint.title ? null : (
                <title>{checkpoint.title}</title>
              )}
              <line className="map-rule" x1="0" y1={y} x2={width} y2={y} />
              <svg x="0" y={y} width={timelineLabelWidth} height="44">
                <text className="map-title" x="4" y="20">
                  {short(checkpoint.title)}
                </text>{' '}
                <text className="map-note" x="4" y="38">
                  {levelLabel(checkpoint.level)}
                </text>
              </svg>{' '}
              {x === undefined ? (
                <text
                  className="map-note"
                  x={timelineLabelWidth + 16}
                  y={y + timelineRowHeight / 2 + 5}
                >
                  {dueText(null)}
                </text>
              ) : (
                <>
                  <rect
                    x={x - 7}
                    y={y + timelineRowHeight / 2 - 7}
                    width="14"
                    height="14"
                    rx="3"
                  />
                  <text
                    className="map-note"
                    x={nearEnd(x) ? x - 14 : x + 14}
                    y={y + timelineRowHeight / 2 + 5}
                    textAnchor={nearEnd(x) ? 'end' : 'start'}
                  >
                    {dueText(checkpoint.dueDate)}
                  </text>
                </>
              )}
            </a>
          ))}
        </svg>
      </div>
    </>
  );
}
