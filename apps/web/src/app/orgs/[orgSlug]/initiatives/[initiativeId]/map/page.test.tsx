import { describe, expect, it, vi } from 'vitest';

vi.mock('../../../../../../delivery-map', () => ({
  fetchDeliveryMap: () =>
    Promise.resolve({ initiative: { name: 'Warehouse cutover' } }),
}));

import { generateMetadata } from './page';

const titleOf = async (search: Record<string, string>) =>
  (
    await generateMetadata({
      params: Promise.resolve({ orgSlug: 'acme', initiativeId: 'i1' }),
      searchParams: Promise.resolve(search),
    })
  ).title;

describe('the delivery map’s title', () => {
  it.each([
    [{}, 'Delivery map · Warehouse cutover'],
    [{ view: 'diagram' }, 'Delivery map (diagram) · Warehouse cutover'],
    [{ view: 'timeline' }, 'Delivery map (timeline) · Warehouse cutover'],
    [{ view: 'nonsense' }, 'Delivery map · Warehouse cutover'],
  ])('says which view %j is', async (search, title) => {
    expect(await titleOf(search)).toBe(title);
  });
});
