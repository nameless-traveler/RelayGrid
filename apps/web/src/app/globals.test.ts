import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

const css = readFileSync(new URL('./globals.css', import.meta.url), 'utf8');

describe('globals.css', () => {
  it('lets an organization name or an email address of one long word wrap in a narrow window', () => {
    expect(css).toMatch(
      /main,\s*\.app-header p\s*\{[^}]*overflow-wrap:\s*anywhere;/,
    );
  });
});
