import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { EnvironmentValidationError, parseEnvironment } from './environment.js';

const schema = z.object({
  API_TOKEN: z.string().min(12),
  PORT: z.coerce.number().int().min(1).default(4000),
});

describe('parseEnvironment', () => {
  it('parses values and applies schema defaults', () => {
    expect(parseEnvironment(schema, { API_TOKEN: 'safe-test-token' })).toEqual({
      API_TOKEN: 'safe-test-token',
      PORT: 4000,
    });
  });

  it('reports invalid variable names without exposing their values', () => {
    const secretValue = 'short';

    expect(() =>
      parseEnvironment(schema, {
        API_TOKEN: secretValue,
        PORT: 'not-a-number',
      }),
    ).toThrow(EnvironmentValidationError);

    try {
      parseEnvironment(schema, {
        API_TOKEN: secretValue,
        PORT: 'not-a-number',
      });
    } catch (error) {
      expect(error).toBeInstanceOf(EnvironmentValidationError);
      expect((error as Error).message).toContain('API_TOKEN');
      expect((error as Error).message).toContain('PORT');
      expect((error as Error).message).not.toContain(secretValue);
    }
  });

  it('uses a safe generic name for root-level schema errors', () => {
    expect(() => parseEnvironment(z.string(), {})).toThrow('- environment:');
  });
});
