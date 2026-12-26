// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRxDatabase, fillWithDefaultSettings, normalizeMangoQuery, prepareQuery, type RxDatabase, type RxJsonSchema } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { addPrinterProfileCollection as addFromEntry, PrinterProfileOpenClosedError, printerProfileSchema as schemaFromEntry } from '../index';
import { uuidv7 } from '../pos-order';
import {
  addPrinterProfileCollection, printerProfileCollection, printerProfileSchema, PRINTER_PROFILES_COLLECTION,
  type PrinterProfile, type PrinterProfileCollection,
} from './printer-profiles';

describe('printer profiles', () => {
  let db: RxDatabase;
  let collection: PrinterProfileCollection;

  beforeEach(async () => {
    db = await createRxDatabase({ name: `printers${uuidv7().replaceAll('-', '')}`,
      storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }), multiInstance: false });
    collection = await addPrinterProfileCollection(db);
  });

  afterEach(async () => {
    await db.remove();
  });

  it('adds the collection as printer_profiles at schema version 1', () => {
    expect(db.collections[PRINTER_PROFILES_COLLECTION]).toBe(collection);
    expect(PRINTER_PROFILES_COLLECTION).toBe('printer_profiles');
    expect(collection.schema.version).toBe(1);
  });

  it('creates, reads, updates and deletes a profile', async () => {
    const counter: PrinterProfile = { id: uuidv7(), name: 'Front counter', connectionType: 'network', vendor: 'epson',
      address: '192.168.1.40', port: 9100, language: 'esc-pos', columns: 48, autoCut: true, drawerConnector: 'pin2' };
    await collection.insert(counter);
    await collection.insert({ id: 'system', name: 'Print dialog', connectionType: 'system', isBuiltIn: true, isDefault: true });
    expect((await collection.findOne(counter.id).exec())?.toJSON()).toEqual(counter);
    expect(await collection.find({ selector: { connectionType: 'system' } }).exec()).toHaveLength(1);

    await (await collection.findOne(counter.id).exec())!.incrementalPatch({ name: 'Bar', autoOpenDrawer: true });
    expect((await collection.findOne(counter.id).exec())?.toJSON()).toMatchObject({ name: 'Bar', autoOpenDrawer: true });

    await (await collection.findOne(counter.id).exec())!.remove();
    expect(await collection.findOne(counter.id).exec()).toBeNull();
    expect((await collection.find().exec()).map((doc) => doc.id)).toEqual(['system']);
  });

  it('rejects an unknown property, an unknown connection type and a missing name', async () => {
    await expect(collection.insert({ id: 'a', name: 'A', connectionType: 'usb', extra: 1 } as never)).rejects.toThrow();
    await expect(collection.insert({ id: 'b', name: 'B', connectionType: 'cloud' } as never)).rejects.toThrow();
    await expect(collection.insert({ id: 'c', connectionType: 'usb' } as never)).rejects.toThrow();
    expect(await collection.find().exec()).toHaveLength(0);
  });

  it('S4: rejects a non-boolean receiptAsImage', async () => {
    await expect(collection.insert({ id: 'a', name: 'A', connectionType: 'usb', receiptAsImage: 'yes' } as never)).rejects.toThrow();
    expect(await collection.find().exec()).toHaveLength(0);
  });

  it('is exported from the package entry', () => {
    expect(schemaFromEntry).toBe(printerProfileSchema);
    expect(addFromEntry).toBe(addPrinterProfileCollection);
  });
});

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

const profiles: PrinterProfile[] = [
  { id: 'counter', name: 'Front counter', connectionType: 'network', vendor: 'epson', address: '192.168.1.40', port: 9100,
    language: 'esc-pos', columns: 48, codePage: 'cp858', autoCut: true, autoOpenDrawer: true, drawerConnector: 'pin5',
    isDefault: true, isBuiltIn: false },
  { id: 'kitchen', name: 'Kitchen', connectionType: 'usb' },
  { id: 'system', name: 'Print Dialog', connectionType: 'system', isBuiltIn: true, isDefault: false },
];

describe('printer profile migration', () => {
  let db: RxDatabase;
  let name: string;
  const storage = getRxStorageMemory();
  const open = () => createRxDatabase({ name, storage: wrappedValidateAjvStorage({ storage }), multiInstance: false });

  async function seed(remove?: string) {
    name = `printers${uuidv7().replaceAll('-', '')}`;
    const old = await createRxDatabase({ name, storage, multiInstance: false });
    try {
      const { printer_profiles } = await old.addCollections({ printer_profiles: { schema: versionZero } });
      expect((await printer_profiles.bulkInsert(profiles)).error).toEqual([]);
      if (remove) await (await printer_profiles.findOne(remove).exec(true)).remove();
    } finally { await old.close(); }
    db = await open();
  }

  async function rawDocuments(schema: RxJsonSchema<PrinterProfile>) {
    const raw = await storage.createStorageInstance<PrinterProfile>({ databaseName: name, collectionName: 'printer_profiles',
      schema: fillWithDefaultSettings(schema), options: {}, multiInstance: false, devMode: false, databaseInstanceToken: 'check' });
    try {
      const query = normalizeMangoQuery(raw.schema, { selector: {}, sort: [{ id: 'asc' }] });
      const { documents } = await raw.query(prepareQuery(raw.schema, query));
      return documents.map(({ _rev, _meta, _attachments, _deleted, ...doc }) => doc);
    } finally { await raw.close(); }
  }

  afterEach(async () => { await db.close(); });

  it('S1: moves all three version 0 profiles intact without adding receiptAsImage', async () => {
    await seed();
    const collection = await addPrinterProfileCollection(db);
    const rows = (await collection.find().exec()).map((doc) => doc.toJSON());
    expect(rows).toStrictEqual(profiles);
    for (const row of rows) expect(row).not.toHaveProperty('receiptAsImage');
    expect(await rawDocuments(versionZero as RxJsonSchema<PrinterProfile>)).toStrictEqual([]);
    expect(await rawDocuments(printerProfileSchema)).toStrictEqual(profiles);
  });

  it('S2: a removed version 0 profile stays removed', async () => {
    await seed('kitchen');
    const collection = await addPrinterProfileCollection(db);
    expect((await collection.find().exec()).map((doc) => doc.toJSON())).toStrictEqual([profiles[0], profiles[2]]);
  });

  it('S3: keeps true across a reopen and accepts an explicit false', async () => {
    await seed();
    const first = await addPrinterProfileCollection(db);
    await (await first.findOne('counter').exec(true)).incrementalPatch({ receiptAsImage: true });
    await db.close();
    db = await open();
    const second = await addPrinterProfileCollection(db);
    const counter = await second.findOne('counter').exec(true);
    expect(counter.receiptAsImage).toBe(true);
    await counter.incrementalPatch({ receiptAsImage: false });
    expect((await second.findOne('counter').exec(true)).receiptAsImage).toBe(false);
  });

  it('S5: reopening version 1 keeps the profiles without migrating again', async () => {
    await seed();
    const first = await addPrinterProfileCollection(db);
    const revisions = (await first.find().exec()).map((doc) => doc.revision);
    await db.close();
    db = await open();
    const second = await addPrinterProfileCollection(db);
    expect(await second.migrationNeeded()).toBe(false);
    const rows = await second.find().exec();
    expect(rows.map((doc) => doc.toJSON())).toStrictEqual(profiles);
    expect(rows.map((doc) => doc.revision)).toEqual(revisions);
  });

  it('S6: refuses an open once close begins and leaves the older profiles intact', async () => {
    await seed();
    const closing = db.close();
    const error = await addPrinterProfileCollection(db).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(PrinterProfileOpenClosedError);
    expect(error).toMatchObject({ code: 'PRINTER_PROFILE_OPEN_CLOSED' });
    await closing;
    expect(await rawDocuments(versionZero as RxJsonSchema<PrinterProfile>)).toStrictEqual(profiles);
  });

  it('S8: a close that begins during the open waits until the open has settled', async () => {
    await seed();
    const settled: string[] = [];
    // Holds the open in the middle, where it clears the last run's checkpoint.
    const create = db.storage.createStorageInstance.bind(db.storage);
    const held = vi.fn();
    vi.spyOn(db.storage, 'createStorageInstance').mockImplementation(async (params) => {
      if (params.collectionName.startsWith('rx-migration-state-meta')) {
        held();
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      return create(params);
    });
    const opening = addPrinterProfileCollection(db).then(() => 'opened', (e: unknown) => {
      expect(e).toBeInstanceOf(PrinterProfileOpenClosedError);
      return 'closed';
    }).then(() => { settled.push('open'); });
    await vi.waitFor(() => expect(held).toHaveBeenCalled(), { interval: 1 });
    const closing = db.close().then(() => { settled.push('close'); });
    await Promise.all([opening, closing]);
    expect(settled).toEqual(['open', 'close']);
    db = await open();
    const rows = await (await addPrinterProfileCollection(db)).find().exec();
    expect(rows.map((doc) => doc.toJSON())).toStrictEqual(profiles);
  });

  it('S9: refuses a multiInstance database and leaves the older profiles intact', async () => {
    await seed();
    await db.close();
    const shared = await createRxDatabase({ name, storage: wrappedValidateAjvStorage({ storage }), multiInstance: true });
    try {
      await expect(addPrinterProfileCollection(shared)).rejects
        .toThrow('addPrinterProfileCollection: multiInstance databases are not supported (ADR-061)');
    } finally { await shared.close(); }
    expect(await rawDocuments(versionZero as RxJsonSchema<PrinterProfile>)).toStrictEqual(profiles);
  });

  it('S7: adding printerProfileCollection directly migrates version 0 profiles', async () => {
    await seed();
    const { printer_profiles } = await db.addCollections({ printer_profiles: printerProfileCollection() });
    expect((await printer_profiles.find().exec()).map((doc) => doc.toJSON())).toStrictEqual(profiles);
  });
});
