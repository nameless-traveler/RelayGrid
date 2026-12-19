/**
 * Who owns something, in words: "Owned by you" for the visitor, and the
 * owner's name only when the page was given names, which it gives owners and
 * operators alone. Anyone else learns nothing of another member's work.
 */
export function ownerText(
  ownerUserId: string | null,
  userId: string,
  ownerNames: Record<string, string> | undefined,
): string | null {
  if (ownerUserId === null) {
    return null;
  }

  if (ownerUserId === userId) {
    return 'Owned by you';
  }

  return ownerNames === undefined
    ? null
    : `Owner: ${ownerNames[ownerUserId] ?? 'Former member'}`;
}
