import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

import { renderOpenApiDocument } from './openapi.js';

// `pnpm openapi:generate` writes the document; `pnpm openapi:check` (run by CI)
// fails when the committed file differs from what the schemas produce.
const documentPath = fileURLToPath(
  new URL('../openapi/v1.json', import.meta.url),
);
const command = process.argv[2];
const generated = renderOpenApiDocument();

if (command === 'generate') {
  await writeFile(documentPath, generated);
  console.log('Wrote packages/contracts/openapi/v1.json');
} else if (command === 'check') {
  const committed = await readFile(documentPath, 'utf8').catch(() => '');

  if (committed !== generated) {
    console.error(
      'packages/contracts/openapi/v1.json is out of date. Run `pnpm openapi:generate` and commit the result.',
    );
    process.exit(1);
  }

  console.log('packages/contracts/openapi/v1.json is up to date.');
} else {
  console.error('Usage: cli.js generate | check');
  process.exit(2);
}
