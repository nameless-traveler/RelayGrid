// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { WorkstreamDetails } from './workstream-details';

afterEach(cleanup);

const me = '3f6b2c1e-8f5a-4d52-9a0e-5d3f0b7c9a11';
const eve = '5a1c0e4d-2b7f-4f0e-8a58-0c3f9d2b6e77';

function show(ownerUserId: string | null) {
  return render(
    <WorkstreamDetails
      userId={me}
      workstream={
        { id: 'w1', initiativeId: 'i1', name: 'Customs', ownerUserId } as never
      }
    />,
  );
}

describe('WorkstreamDetails', () => {
  it('tells the visitor of their own ownership, as "You"', () => {
    show(me);

    expect(screen.getByText('Owner')).toBeTruthy();
    expect(screen.getByText('You')).toBeTruthy();
  });

  it.each([[eve], [null]])(
    'shows no owner for anyone else (%s), nor any id',
    (owner) => {
      const { container } = show(owner);

      expect(screen.queryByText('Owner')).toBeNull();
      expect(container.textContent).not.toContain(eve);
      expect(container.textContent).toContain('Nothing else is shared');
    },
  );
});
