// @vitest-environment node
// `pos_orders` 35 to 40 killed at every commit, on the production storage; the pattern is printer-profiles-crash-sqlite.test.ts.
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createRxDatabase, type RxDatabase } from 'rxdb';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { addPosOrderCollection } from '@tallyui/pos/pos-order/open';
import { versionThirtyFive } from '@tallyui/pos/pos-order/open.test-helper';
import { posOrderCollection } from '@tallyui/pos/pos-order/schema';
import type { PosOrder } from '@tallyui/pos/pos-order/types';
import { DEFAULT_TAX_ROUNDING } from '@tallyui/pos/tax/exact';
import { loadSQLiteStorage, openNodeSQLite } from '@tallyui/storage-sqlite/node-sqlite.test-helper';

const getRxStorageSQLite = await loadSQLiteStorage();
if (!getRxStorageSQLite && process.env.CI) {
  it('requires rxdb-premium in CI', () => { throw new Error('rxdb-premium is missing in CI'); });
}
const TOTAL = 450, at = '2026-12-26T10:00:00.000Z';
const live = Array.from({ length: TOTAL }, (_, i): PosOrder => ({
  id: `order-${String(i).padStart(3, '0')}`, commandId: `command-${i}`, createdAt: at, updatedAt: at, currency: 'EUR', pricesIncludeTax: false,
  lines: [], payments: [{ id: `payment-${i}`, method: 'cash', amountMinor: 100 }], subtotalMinor: 100, taxMinor: 0, totalMinor: 100, discountMinor: 0,
  customer: i % 2 ? { id: '9', name: 'Matt', taxIds: [{ type: 'eu_vat', value: `DE${i}` }] } : null,
  syncStatus: (['pending', 'applied', 'rejected'] as const)[i % 3], taxRounding: DEFAULT_TAX_ROUNDING,
}));

type SQLite = ReturnType<typeof openNodeSQLite>['database'];
async function withDatabase(file: string, run: (db: RxDatabase, database: SQLite) => Promise<void>) {
  const { database, raw } = openNodeSQLite(file);
  try {
    const db = await createRxDatabase({ name: 'orders', multiInstance: false, storage: wrappedValidateAjvStorage({ storage: getRxStorageSQLite!(database) }) });
    try { await run(db, database); } finally { await db.close(); }
  } finally { raw.close(); }
}

/** Migrates `file` to 40, copying the database before and after every commit: what a kill there leaves on disk. */
async function record(dir: string, file: string) {
  const copies: string[] = [];
  let previous: { main: Buffer; wal?: Buffer } | undefined;
  function capture() {
    const main = readFileSync(file), wal = existsSync(`${file}-wal`) ? readFileSync(`${file}-wal`) : undefined;
    if (previous?.main.equals(main) && (wal ? previous.wal?.equals(wal) : !previous.wal)) return;
    const copy = join(mkdtempSync(join(dir, 'copy-')), 'orders.sqlite');
    writeFileSync(copy, main);
    if (wal) writeFileSync(`${copy}-wal`, wal);
    copies.push(copy);
    previous = { main, wal };
  }
  await withDatabase(file, async (db, database) => {
    const run = database.runSync;
    let inTransaction = false;
    database.runSync = (sql, params) => {
      if (sql === 'COMMIT;') capture();
      const result = run(sql, params);
      if (sql === 'BEGIN;') inTransaction = true;
      if (sql === 'COMMIT;' || sql === 'ROLLBACK;') inTransaction = false;
      if (!inTransaction) capture();
      return result;
    };
    try { await addPosOrderCollection(db); } finally { database.runSync = run; }
  });
  return copies;
}

/** Live rows in the version 35 and version 40 tables. */
function counts(file: string) {
  const raw = new DatabaseSync(file, { readOnly: true });
  try {
    const [old, moved] = [35, 40].map((version) => {
      const table = raw.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?").get(`pos_orders-${version}`);
      return table ? Number(raw.prepare(`SELECT count(*) AS n FROM "pos_orders-${version}" WHERE deleted = 0`).get()!.n) : 0;
    });
    return { file, old, moved };
  } finally { raw.close(); }
}

async function checkCopies(files: string[]) {
  expect(files.length).toBeGreaterThan(1);
  for (const file of files) {
    await withDatabase(file, async (db) => {
      const orders = await addPosOrderCollection(db);
      expect(orders.schema.version).toBe(40);
      expect(await orders.migrationNeeded()).toBe(false);
      expect((await orders.find({ sort: [{ id: 'asc' }] }).exec()).map((doc) => doc.toJSON())).toStrictEqual(live);
    });
    expect(counts(file)).toMatchObject({ old: 0, moved: TOTAL });
  }
}

(getRxStorageSQLite ? describe : describe.skip)('TI-M2 pos_orders 35 to 40 after a kill on SQLite', () => {
  let dir: string, copies: ReturnType<typeof counts>[];
  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'pos-orders-v36-'));
    const file = join(dir, 'seed.sqlite');
    const { 36: _thirtySix, 37: _thirtySeven, 38: _thirtyEight, 39: _thirtyNine, 40: _current, ...migrationStrategies } = posOrderCollection().migrationStrategies;
    await withDatabase(file, async (db) => {
      const { pos_orders } = await db.addCollections({ pos_orders: { schema: versionThirtyFive(), migrationStrategies } });
      expect((await pos_orders.bulkInsert([...live, { ...live[0], id: 'removed' }])).error).toEqual([]);
      await (await pos_orders.findOne('removed').exec(true)).remove();
    });
    copies = (await record(dir, file)).map(counts);
  }, 60_000);
  afterAll(() => { rmSync(dir, { recursive: true, force: true }); });

  const partial = ({ moved }: { moved: number }) => moved > 0 && moved < TOTAL;
  it('recovers every order from a second kill during the recovery of a partial copy', async () => {
    const first = copies.find(partial)!, again = join(mkdtempSync(join(dir, 'again-')), 'orders.sqlite');
    copyFileSync(first.file, again);
    if (existsSync(`${first.file}-wal`)) copyFileSync(`${first.file}-wal`, `${again}-wal`);
    await checkCopies(await record(dir, again));
  }, 60_000);

  it('recovers every order from a kill at each commit, a partly moved batch included', async () => {
    expect(copies.some(partial)).toBe(true);
    expect(copies.some(({ old, moved }) => old > 0 && moved === TOTAL)).toBe(true);
    await checkCopies(copies.map(({ file }) => file));
  }, 60_000);
});
