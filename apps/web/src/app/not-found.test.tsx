// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import NotFound, { metadata } from './not-found';

afterEach(cleanup);

describe('NotFound', () => {
  it('says so in one heading and leads back to the home page, with no inline style', () => {
    const { container } = render(<NotFound />);

    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(
      'Page not found',
    );
    expect(
      screen
        .getByRole('link', { name: 'Go to the home page' })
        .getAttribute('href'),
    ).toBe('/');
    expect(container.querySelector('[style], style')).toBeNull();
    expect(metadata.title).toBe('Page not found');
  });
});
