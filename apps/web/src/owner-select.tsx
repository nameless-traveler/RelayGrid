'use client';

import { SelectField } from '@relaygrid/design-system';
import type { RefObject } from 'react';

export interface OwnerChoice {
  userId: string;
  label: string;
}

/**
 * The owner of something, chosen from the organization's members, whom the page
 * read for an owner or operator (the only roles a form is shown to). An owner
 * who is no longer a member is still the owner until it is changed, so the
 * choices include them as "Former member (not active)" rather than silently
 * choosing "No owner". `stored` is the owner saved now (empty for none).
 */
export function OwnerSelect({
  value,
  stored,
  members,
  error,
  selectRef,
  onChange,
}: {
  value: string;
  stored: string;
  members: readonly OwnerChoice[];
  error: string | undefined;
  selectRef: RefObject<HTMLSelectElement | null>;
  onChange: (value: string) => void;
}) {
  const choices =
    stored === '' || members.some((member) => member.userId === stored)
      ? members
      : [...members, { userId: stored, label: 'Former member (not active)' }];

  return (
    <SelectField
      label="Owner"
      name="ownerUserId"
      ref={selectRef}
      value={value}
      onChange={(event) => onChange(event.target.value)}
      error={error}
    >
      <option value="">No owner</option>
      {choices.map((member) => (
        <option key={member.userId} value={member.userId}>
          {member.label}
        </option>
      ))}
    </SelectField>
  );
}
