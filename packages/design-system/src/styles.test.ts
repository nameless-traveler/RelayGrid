import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

const css = readFileSync(new URL('./styles.css', import.meta.url), 'utf8');

type Theme = Record<string, string>;

/** Custom properties declared in a `:root { … }` block, without the prefix. */
function readTokens(block: string): Theme {
  return Object.fromEntries(
    [...block.matchAll(/--rg-([a-z0-9-]+):\s*([^;]+);/g)].map((match) => [
      match[1] ?? '',
      (match[2] ?? '').trim(),
    ]),
  );
}

const rootBlocks = [...css.matchAll(/:root\s*\{([^}]*)\}/g)].map(
  (match) => match[1] ?? '',
);
if (rootBlocks.length !== 2) {
  throw new Error('styles.css needs one light and one dark :root block');
}
const light = readTokens(rootBlocks[0] ?? '');
const themes: Array<[string, Theme]> = [
  ['light', light],
  ['dark', { ...light, ...readTokens(rootBlocks[1] ?? '') }],
];

function luminance(hex: string): number {
  if (!/^#[0-9a-f]{6}$/i.test(hex)) {
    throw new Error(`"${hex}" is not a six-digit hex color`);
  }
  const [red = 0, green = 0, blue = 0] = [1, 3, 5].map((start) => {
    const channel = parseInt(hex.slice(start, start + 2), 16) / 255;
    return channel <= 0.03928
      ? channel / 12.92
      : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

function contrast(foreground: string, background: string): number {
  const [lighter = 0, darker = 0] = [
    luminance(foreground),
    luminance(background),
  ].sort((a, b) => b - a);
  return (lighter + 0.05) / (darker + 0.05);
}

// WCAG 2.2 AA: 4.5:1 for text, 3:1 for the parts of the interface that carry meaning.
const pairs: Array<[string, string, number]> = [
  ['text', 'bg', 4.5],
  ['text-muted', 'bg', 4.5],
  ['accent', 'bg', 4.5],
  ['on-accent', 'accent', 4.5],
  ['danger', 'bg', 4.5],
  ['border', 'bg', 3],
  ['focus', 'bg', 3],
];

describe.each(themes)('%s theme contrast', (_name, theme) => {
  it.each(pairs)(
    '%s on %s is at least %d:1',
    (foreground, background, minimum) => {
      const ratio = contrast(
        theme[`color-${foreground}`] ?? '',
        theme[`color-${background}`] ?? '',
      );

      expect(ratio).toBeGreaterThanOrEqual(minimum);
    },
  );
});

describe.each(themes)('%s theme sizes', (_name, theme) => {
  it('keeps touch targets at least 24 CSS pixels', () => {
    expect(parseFloat(theme['target-min'] ?? '0') * 16).toBeGreaterThanOrEqual(
      24,
    );
  });

  it('draws a focus ring at least 2 CSS pixels thick', () => {
    expect(parseFloat(theme['focus-width'] ?? '0')).toBeGreaterThanOrEqual(2);
  });
});

describe('component styles', () => {
  it('sizes buttons and inputs from the touch-target token', () => {
    expect(css).toMatch(
      /\.rg-button \{[^}]*min-height: var\(--rg-target-min\)/,
    );
    expect(css).toMatch(/\.rg-input \{[^}]*min-height: var\(--rg-target-min\)/);
  });

  it('draws the focus ring on every control and never removes the outline', () => {
    for (const control of ['.rg-button', '.rg-link', '.rg-input']) {
      expect(css).toContain(`${control}:focus-visible`);
    }
    expect(css).toMatch(
      /:focus-visible \{[^}]*outline: var\(--rg-focus-width\) solid var\(--rg-color-focus\)/,
    );
    expect(css).not.toMatch(/outline:\s*(none|0)\b/);
  });
});

it('has no motion, or respects prefers-reduced-motion if some is added', () => {
  if (/\b(transition|animation)\b/.test(css)) {
    expect(css).toContain('prefers-reduced-motion');
  }
});
