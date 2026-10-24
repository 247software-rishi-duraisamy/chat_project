import mongoose from 'mongoose';
import { afterAll, beforeAll, beforeEach } from 'vitest';

// The Docker MongoDB from `npm run infra:up`.
const baseUri = process.env.TEST_MONGO_URI ?? 'mongodb://localhost:27018';

/**
 * Connects to the database `letschat_test_<name>` for the tests in this file and empties it before each test.
 * Each test file needs its own name, because Vitest runs the files in parallel.
 */
export function useTestDatabase(name: string): void {
  beforeAll(async () => {
    await mongoose.connect(`${baseUri}/letschat_test_${name}`, { serverSelectionTimeoutMS: 3000 });
    await mongoose.connection.dropDatabase();
    await mongoose.connection.syncIndexes();
  });

  afterAll(async () => {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });

  beforeEach(async () => {
    await Promise.all(Object.values(mongoose.connection.collections).map((c) => c.deleteMany({})));
  });
}
