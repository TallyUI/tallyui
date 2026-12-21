// @vitest-environment node
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, it } from 'vitest';
import { addOrderPayJournalCollectionTests } from '@tallyui/pos/order-pay/journal-collection.test-helper';
import { loadSQLiteStorage, openNodeSQLite } from '@tallyui/storage-sqlite/node-sqlite.test-helper';

const getRxStorageSQLite = await loadSQLiteStorage();
if (!getRxStorageSQLite && process.env.CI) {
  it('requires rxdb-premium in CI', () => { throw new Error('rxdb-premium is missing in CI'); });
}

(getRxStorageSQLite ? describe : describe.skip)('order pay journal on SQLite storage', () => {
  let directory: string;
  let handle: ReturnType<typeof openNodeSQLite>;
  afterEach(() => {
    handle?.raw.close();
    rmSync(directory, { recursive: true, force: true });
  });
  addOrderPayJournalCollectionTests(previous => {
    if (previous) handle.raw.close();
    else directory = mkdtempSync(join(tmpdir(), 'order-pay-journal-'));
    handle = openNodeSQLite(join(directory, 'journal.sqlite'));
    return getRxStorageSQLite!(handle.database);
  });
});
