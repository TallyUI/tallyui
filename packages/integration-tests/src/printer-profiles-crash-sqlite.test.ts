// @vitest-environment node
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createRxDatabase, type RxDatabase, type RxJsonSchema } from 'rxdb';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { addPrinterProfileCollection, type PrinterProfile, type PrinterProfileCollection } from '@tallyui/pos/print/printer-profiles';
import { loadSQLiteStorage, openNodeSQLite } from '@tallyui/storage-sqlite/node-sqlite.test-helper';

const getRxStorageSQLite = await loadSQLiteStorage();
if (!getRxStorageSQLite && process.env.CI) {
  it('requires rxdb-premium in CI', () => { throw new Error('rxdb-premium is missing in CI'); });
}

const versionZero: RxJsonSchema<Omit<PrinterProfile, 'receiptAsImage'>> = {
  title: 'Printer profiles', version: 0, primaryKey: 'id', type: 'object', additionalProperties: false,
  properties: {
    id: { type: 'string', maxLength: 36 },
    name: { type: 'string' },
    connectionType: { type: 'string', enum: ['system', 'network', 'bluetooth', 'usb'] },
    vendor: { type: 'string', enum: ['epson', 'star', 'generic'] },
    address: { type: 'string' },
    port: { type: 'integer' },
    language: { type: 'string', enum: ['esc-pos', 'star-prnt', 'star-line'] },
    columns: { type: 'integer' },
    codePage: { type: 'string' },
    autoCut: { type: 'boolean' },
    autoOpenDrawer: { type: 'boolean' },
    drawerConnector: { type: 'string', enum: ['pin2', 'pin5'] },
    isDefault: { type: 'boolean' },
    isBuiltIn: { type: 'boolean' },
  },
  required: ['id', 'name', 'connectionType'],
};

function liveProfiles(total: number): PrinterProfile[] {
  const profiles: PrinterProfile[] = [
    { id: 'counter', name: 'Front counter', connectionType: 'network', vendor: 'epson', address: '192.168.1.40', port: 9100,
      language: 'esc-pos', columns: 48, codePage: 'cp858', autoCut: true, autoOpenDrawer: true, drawerConnector: 'pin5',
      isDefault: true, isBuiltIn: false },
    { id: 'kitchen', name: 'Kitchen', connectionType: 'usb' },
    { id: 'system', name: 'Print Dialog', connectionType: 'system', isBuiltIn: true, isDefault: false },
  ];
  for (let i = 0; i < total - 4; i++) {
    profiles.push({ id: `till-${String(i).padStart(3, '0')}`, name: `Till ${i}`, connectionType: 'bluetooth' });
  }
  return profiles;
}

type SQLite = ReturnType<typeof openNodeSQLite>['database'];

async function withDatabase<T>(file: string, run: (db: RxDatabase, database: SQLite) => Promise<T>) {
  const { database, raw } = openNodeSQLite(file);
  try {
    const db = await createRxDatabase({ name: 'printers', multiInstance: false,
      storage: wrappedValidateAjvStorage({ storage: getRxStorageSQLite!(database) }) });
    try { return await run(db, database); }
    finally { await db.close(); }
  } finally { raw.close(); }
}

async function seed(dir: string, live: PrinterProfile[]) {
  const file = join(dir, 'seed.sqlite');
  await withDatabase(file, async (db) => {
    const { printer_profiles } = await db.addCollections({ printer_profiles: { schema: versionZero } });
    const deleted: PrinterProfile = { id: 'removed', name: 'Old printer', connectionType: 'usb' };
    const result = await printer_profiles.bulkInsert([...live, deleted]);
    expect(result.error).toEqual([]);
    await (await printer_profiles.findOne(deleted.id).exec(true)).remove();
  });
  return file;
}

function copyPath(dir: string) {
  return join(mkdtempSync(join(dir, 'copy-')), 'printers.sqlite');
}

async function record(dir: string, file: string) {
  const copies: string[] = [];
  let previous: { main: Buffer; wal?: Buffer } | undefined;
  function capture() {
    const main = readFileSync(file);
    const wal = existsSync(file + '-wal') ? readFileSync(file + '-wal') : undefined;
    if (previous?.main.equals(main) && (wal ? previous.wal?.equals(wal) : !previous.wal)) return;
    const copy = copyPath(dir);
    writeFileSync(copy, main);
    if (wal) writeFileSync(copy + '-wal', wal);
    copies.push(copy);
    previous = { main, wal };
  }

  await withDatabase(file, async (db, database) => {
    // RxDB's openSqliteTransaction and finishSqliteTransaction send these through sqliteBasics.run.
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
    try { await addPrinterProfileCollection(db); }
    finally { database.runSync = run; }
  });
  return copies;
}

function liveCounts(file: string) {
  const raw = new DatabaseSync(file, { readOnly: true });
  try {
    const tables = raw.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name GLOB 'printer_profiles-[01]'").all();
    const count = (version: number) => {
      const table = tables.find(({ name }) => name === `printer_profiles-${version}`);
      return table ? Number(raw.prepare(`SELECT count(*) AS n FROM "${table.name}" WHERE deleted = 0`).get()!.n) : 0;
    };
    return { file, old: count(0), moved: count(1) };
  } finally { raw.close(); }
}

async function check(collection: PrinterProfileCollection, expected: PrinterProfile[]) {
  expect(await collection.migrationNeeded()).toBe(false);
  const docs = await collection.find({ sort: [{ id: 'asc' }] }).exec();
  expect(docs.map((doc) => doc.id)).toEqual(expected.map((profile) => profile.id));
  for (const [i, doc] of docs.entries()) {
    const row = doc.toJSON();
    expect(row).toStrictEqual(expected[i]);
    if (!expected[i].receiptAsImage) expect(row).not.toHaveProperty('receiptAsImage');
  }
  return docs;
}

async function checkCopies(copies: string[], expected: PrinterProfile[]) {
  expect(copies.length).toBeGreaterThan(1);
  for (const file of copies) {
    await withDatabase(file, async (db) => check(await addPrinterProfileCollection(db), expected));
  }
  console.info(`Checked ${copies.length} crash copies`);
}

const tempDir = () => mkdtempSync(join(tmpdir(), 'printer-profiles-'));

(getRxStorageSQLite ? describe : describe.skip)('printer profile migration after a kill on SQLite', () => {
  let dir: string;
  beforeEach(() => { dir = tempDir(); });
  afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

  it('K1: reopens every copy with three live printers and one deleted', async () => {
    const live = liveProfiles(4);
    await checkCopies(await record(dir, await seed(dir, live)), live);
  }, 30_000);

  describe('450 printers, one deleted', () => {
    const live = liveProfiles(450);
    let recording: string;
    let copies: ReturnType<typeof liveCounts>[];

    beforeAll(async () => {
      recording = tempDir();
      copies = (await record(recording, await seed(recording, live))).map(liveCounts);
    }, 30_000);
    afterAll(() => { rmSync(recording, { recursive: true, force: true }); });

    // Leave the shared recording untouched when a test recovers a copy.
    function workingCopy(file: string) {
      const copy = copyPath(dir);
      copyFileSync(file, copy);
      if (existsSync(file + '-wal')) copyFileSync(file + '-wal', copy + '-wal');
      return copy;
    }

    function firstPartial() {
      const partial = copies.find(({ moved }) => moved > 0 && moved < live.length);
      expect(partial).toBeDefined();
      return workingCopy(partial!.file);
    }

    it('K2: reopens every copy across more than two batches', async () => {
      await checkCopies(copies.map(({ file }) => workingCopy(file)), live);
    }, 60_000);

    it('K3: captures a partial batch migration and all live profiles before version 0 disappears', () => {
      expect(copies.some(({ moved }) => moved > 0 && moved < live.length)).toBe(true);
      expect(copies.some(({ moved, old }) => moved === live.length && old > 0)).toBe(true);
    }, 10_000);

    it('K4: reopens every copy after a second kill during recovery', async () => {
      await checkCopies(await record(dir, firstPartial()), live);
    }, 60_000);

    it('K5: keeps receiptAsImage and all revisions on the next open after recovery', async () => {
      const file = firstPartial();
      const revisions = await withDatabase(file, async (db) => {
        const collection = await addPrinterProfileCollection(db);
        const docs = await check(collection, live);
        await docs[0].incrementalPatch({ receiptAsImage: true });
        return (await collection.find({ sort: [{ id: 'asc' }] }).exec()).map((doc) => doc.revision);
      });
      await withDatabase(file, async (db) => {
        const docs = await check(await addPrinterProfileCollection(db), [{ ...live[0], receiptAsImage: true }, ...live.slice(1)]);
        expect(docs.map((doc) => doc.revision)).toEqual(revisions);
      });
    }, 30_000);

    it('K6: leaves no live version 0 printer after recovery', async () => {
      const file = firstPartial();
      await withDatabase(file, async (db) => check(await addPrinterProfileCollection(db), live));
      expect(liveCounts(file).old).toBe(0);
    }, 30_000);
  });
});
