import { readFile } from 'node:fs/promises';

import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

interface ComposeService {
  environment?: Record<string, string>;
  image: string;
  ports?: string[];
}

interface ComposeFile {
  services: Record<string, ComposeService>;
}

describe('local Docker Compose stack', () => {
  it('defines the required development services and ports', async () => {
    const source = await readFile(
      new URL('./docker-compose.yml', import.meta.url),
      'utf8',
    );
    const compose = parse(source) as ComposeFile;

    expect(Object.keys(compose.services).sort()).toEqual([
      'mailpit',
      'rustfs',
      'postgres',
      'redis',
    ]);
    expect(compose.services.postgres.image).toContain('postgres:');
    expect(compose.services.redis.image).toContain('redis:');
    expect(compose.services.mailpit.ports).toContain('1025:1025');
    expect(compose.services.mailpit.ports).toContain('8025:8025');
    expect(compose.services.rustfs.ports).toContain('9000:9000');
    expect(compose.services.rustfs.ports).toContain('9001:9001');
  });
});
