import {
  DeleteBucketCommand,
  DeleteObjectsCommand,
  ListObjectsV2Command,
  S3Client,
} from '@aws-sdk/client-s3';
import { afterAll, beforeAll } from 'vitest';
import { createStorage, type StorageOptions } from '../../src/media/storage.js';

// The Docker SeaweedFS from `npm run infra:up`, with the local development keys.
const endpoint = process.env.TEST_S3_URL ?? 'http://localhost:8333';

/** Options for the bucket `letschat-test-<name>`. Each test file needs its own name. */
export function testStorageOptions(name: string): StorageOptions {
  return {
    endpoint,
    publicUrl: endpoint,
    region: 'us-east-1',
    bucket: `letschat-test-${name.replace(/_/g, '-')}`,
    accessKeyId: 'letschat-dev',
    secretAccessKey: 'letschat-dev-secret',
  };
}

/** Creates the test bucket before the tests of the file, and deletes it with all files at the end. */
export function useTestStorage(name: string) {
  const options = testStorageOptions(name);
  const storage = createStorage(options);
  const s3 = new S3Client({
    endpoint,
    region: options.region,
    forcePathStyle: true,
    credentials: { accessKeyId: options.accessKeyId, secretAccessKey: options.secretAccessKey },
  });

  beforeAll(() => storage.ensureBucket());

  afterAll(async () => {
    const listed = await s3.send(new ListObjectsV2Command({ Bucket: options.bucket }));
    const keys = (listed.Contents ?? []).map((o) => ({ Key: o.Key! }));
    if (keys.length > 0) {
      await s3.send(
        new DeleteObjectsCommand({ Bucket: options.bucket, Delete: { Objects: keys } }),
      );
    }
    await s3.send(new DeleteBucketCommand({ Bucket: options.bucket }));
    s3.destroy();
  });

  return storage;
}
