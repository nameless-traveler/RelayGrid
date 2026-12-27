import { loadApiConfiguration } from '../environment.js';

import { createS3Storage } from './storage.js';

// `pnpm storage:setup`: the bucket is made once, like the database migrations.
async function main(): Promise<void> {
  const configuration = loadApiConfiguration(process.env);
  const storage = createS3Storage({
    endpoint: configuration.S3_ENDPOINT,
    region: configuration.S3_REGION,
    bucket: configuration.S3_BUCKET,
    accessKeyId: configuration.S3_ACCESS_KEY_ID,
    secretAccessKey: configuration.S3_SECRET_ACCESS_KEY,
  });

  await storage.createBucket(new URL(configuration.WEB_BASE_URL).origin);
  storage.close();
  console.log(`Bucket ${configuration.S3_BUCKET} is ready.`);
}

void main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
