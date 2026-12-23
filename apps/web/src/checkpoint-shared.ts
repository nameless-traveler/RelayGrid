import type {
  CheckpointCommand,
  checkpointStatuses,
  dependencyDirections,
} from '@relaygrid/contracts';

import { workstreamHref } from './initiative-shared';

/** What the checkpoint pages and forms share; nothing here touches the API or the session. */
export type CheckpointStatus = (typeof checkpointStatuses)[number];

/** How a dependency looks from one checkpoint. */
export type DependencyDirection = (typeof dependencyDirections)[number];

const statusLabels: Record<CheckpointStatus, string> = {
  not_started: 'Not started',
  in_progress: 'In progress',
  completed: 'Completed',
  cancelled: 'Cancelled',
};

export function checkpointStatusLabel(status: CheckpointStatus): string {
  return statusLabels[status];
}

/** The commands that change something from each status, in the order shown. */
const commands: Record<CheckpointStatus, readonly CheckpointCommand[]> = {
  not_started: ['start', 'complete', 'cancel'],
  in_progress: ['complete', 'cancel'],
  completed: ['reopen'],
  cancelled: ['reopen'],
};

export function commandsFor(
  status: CheckpointStatus,
): readonly CheckpointCommand[] {
  return commands[status];
}

const commandLabels: Record<CheckpointCommand, string> = {
  start: 'Start',
  complete: 'Complete',
  reopen: 'Reopen',
  cancel: 'Cancel checkpoint',
};

export function commandLabel(command: CheckpointCommand): string {
  return commandLabels[command];
}

export function newCheckpointHref(
  slug: string,
  initiativeId: string,
  workstreamId: string,
): string {
  return `${workstreamHref(slug, initiativeId, workstreamId)}/checkpoints/new`;
}

/** The page of one checkpoint, or of a later page of its dependencies (`?after=`). */
export function checkpointHref(
  slug: string,
  initiativeId: string,
  workstreamId: string,
  checkpointId: string,
  cursor?: string,
): string {
  const base = `${workstreamHref(slug, initiativeId, workstreamId)}/checkpoints/${encodeURIComponent(checkpointId)}`;

  return cursor === undefined
    ? base
    : `${base}?after=${encodeURIComponent(cursor)}`;
}

/** A workstream's page, or a later page of its checkpoints (`?after=`). */
export function checkpointsHref(
  slug: string,
  initiativeId: string,
  workstreamId: string,
  cursor?: string,
): string {
  const base = workstreamHref(slug, initiativeId, workstreamId);

  return cursor === undefined
    ? base
    : `${base}?after=${encodeURIComponent(cursor)}`;
}
