import {
  errorBodySchema,
  type InvitationRole,
  type MemberDetailsResponse,
} from '@relaygrid/contracts';

type Work = MemberDetailsResponse['unfinishedWork'];

const kinds: readonly [keyof Work, string][] = [
  ['initiatives', 'initiative'],
  ['workstreams', 'workstream'],
  ['checkpoints', 'checkpoint'],
  ['readinessChecks', 'readiness check'],
  ['decisions', 'decision'],
];

const counted = (count: number, one: string) =>
  `${count} ${one}${count === 1 ? '' : 's'}`;

/** "1 initiative, 2 checkpoints and 1 decision". */
function listed(parts: readonly string[]): string {
  return parts.length < 2
    ? parts.join('')
    : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)!}`;
}

/** What removing a member, or leaving, does; said before it is confirmed. */
export function removalText(work: Work, self: boolean): string {
  const items = kinds
    .filter(([key]) => work[key] > 0)
    .map(([key, one]) => counted(work[key], one));
  const their = self ? 'your' : 'their';
  const sent = work.invitations;

  return [
    items.length === 0
      ? `${self ? 'You have' : 'They have'} no unfinished work.`
      : `${self ? 'Leaving takes you' : 'Removing them takes them'} off ${their} unfinished work: ${listed(items)}.`,
    `Finished work keeps ${their} name.`,
    ...(sent === 0
      ? []
      : [
          `${counted(sent, 'waiting invitation')} ${self ? 'you' : 'they'} sent ${sent === 1 ? 'is' : 'are'} withdrawn.`,
        ]),
    `${self ? 'You lose' : 'They lose'} access at once.`,
  ].join(' ');
}

/** What a chosen role would change beyond the role itself, or nothing. */
export function roleHint(
  current: InvitationRole,
  chosen: InvitationRole,
  invitations: number,
  self: boolean,
): string | undefined {
  if (chosen === current) return undefined;

  const hints = [
    ...(chosen === 'viewer'
      ? [
          self
            ? 'As a viewer you keep your work, but cannot record results or add files.'
            : 'A viewer keeps the work assigned to them, but cannot record results or add files.',
        ]
      : []),
    ...(invitations > 0 && chosen !== 'owner'
      ? ['Waiting invitations that the new role could not send are withdrawn.']
      : []),
  ];

  return hints.length === 0 ? undefined : hints.join(' ');
}

export const notSaved = 'We could not save that. Try again.';

/** The words for a refused change or removal, by its status and code. */
export async function memberProblem(response: Response): Promise<string> {
  const body = errorBodySchema.safeParse(
    await response.json().catch(() => undefined),
  );

  if (body.success && body.data.error.code === 'last_owner') {
    return 'An organization needs at least one owner. Make someone else an owner first.';
  }

  if (response.status === 403) return 'Your role does not allow that.';
  if (response.status === 404) return 'They are no longer a member.';

  return notSaved;
}
