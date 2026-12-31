// The same migration contract runs on memory and SQLite, reading every version beneath RxDB.
import { expect, it } from 'vitest';
import {
  addRxPlugin, createRxDatabase, fillWithDefaultSettings, getPrimaryKeyOfInternalDocument, getSingleDocument,
  INTERNAL_CONTEXT_MIGRATION_STATUS, normalizeMangoQuery, prepareQuery, type RxCollection, type RxJsonSchema, type RxStorage,
} from 'rxdb';
import { RxDBLocalDocumentsPlugin } from 'rxdb/plugins/local-documents';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { addRegisterSessionCollection, RegisterSessionOpenClosedError } from './open';
import { bindRegister, ensureRegister, mintUuid, nextSaleCounter, readRegister } from './register-document';
import { registerSessionSchema, type RegisterSession } from './schemas';
import { closeSession, startCounting } from './session-store';

addRxPlugin(RxDBLocalDocumentsPlugin);

type VersionThreeSession = Omit<RegisterSession, 'opening_clock'>;
type VersionTwoSession = Omit<VersionThreeSession, 'opening_counted_minor' | 'opening_held_minor' | 'opening_held_order_ids' | 'closed_without'>;
type VersionZeroSession = Omit<VersionTwoSession, 'status' | 'server_session_id' | 'count_note'> & { status: 'open' | 'counting' | 'closed' };
type VersionOneSession = Omit<VersionTwoSession, 'count_note'>;

/** The shipped version-0 schema, independent of the current schema. */
function versionZero(): RxJsonSchema<VersionZeroSession> {
  return {
    title: 'Register sessions', version: 0, primaryKey: 'id', type: 'object', additionalProperties: false,
    properties: {
      id: { type: 'string', maxLength: 36 }, register_id: { type: 'string', maxLength: 36 }, store_key: { type: ['string', 'null'] },
      status: { type: 'string', enum: ['open', 'counting', 'closed'], maxLength: 8 },
      business_day: { type: 'string', maxLength: 10 },
      opened_at_gmt: { type: 'string' }, opened_by: { type: ['string', 'null'] },
      expected_float_minor: { type: ['integer', 'null'] }, counted_float_minor: { type: 'integer' }, opening_variance_minor: { type: ['integer', 'null'] },
      counting_started_at_gmt: { type: ['string', 'null'] }, closed_at_gmt: { type: ['string', 'null'] }, closed_by: { type: ['string', 'null'] },
      approval_required: { type: 'boolean', default: false }, approved_by: { type: ['string', 'null'] },
      counted: { type: ['object', 'null'], additionalProperties: { type: 'integer' } },
      closure_id: { type: ['string', 'null'] },
      pending_status: { type: ['string', 'null'], default: null },
      server_status: { type: ['string', 'null'], default: null },
      status_at: { type: ['string', 'null'], default: null },
      approver_token: { type: ['string', 'null'], default: null },
      server_expected: { type: ['object', 'null'], additionalProperties: { type: 'integer' }, default: null },
      server_sales_count: { type: ['integer', 'null'], default: null },
    },
    required: ['id', 'register_id', 'status', 'opened_at_gmt', 'counted_float_minor'],
    indexes: [['register_id', 'status']],
  };
}

/** The shipped version-1 schema (ADR-078), a literal copy that does not follow the current schema. */
function versionOne(): RxJsonSchema<VersionOneSession> {
  return {
    title: 'Register sessions', version: 1, primaryKey: 'id', type: 'object', additionalProperties: false,
    properties: {
      id: { type: 'string', maxLength: 36 }, register_id: { type: 'string', maxLength: 36 }, store_key: { type: ['string', 'null'] },
      status: { type: 'string', maxLength: 20 },
      server_session_id: { type: ['string', 'null'], default: null },
      business_day: { type: 'string', maxLength: 10 },
      opened_at_gmt: { type: 'string' }, opened_by: { type: ['string', 'null'] },
      expected_float_minor: { type: ['integer', 'null'] }, counted_float_minor: { type: 'integer' }, opening_variance_minor: { type: ['integer', 'null'] },
      counting_started_at_gmt: { type: ['string', 'null'] }, closed_at_gmt: { type: ['string', 'null'] }, closed_by: { type: ['string', 'null'] },
      approval_required: { type: 'boolean', default: false }, approved_by: { type: ['string', 'null'] },
      counted: { type: ['object', 'null'], additionalProperties: { type: 'integer' } },
      closure_id: { type: ['string', 'null'] },
      pending_status: { type: ['string', 'null'], default: null },
      server_status: { type: ['string', 'null'], default: null },
      status_at: { type: ['string', 'null'], default: null },
      approver_token: { type: ['string', 'null'], default: null },
      server_expected: { type: ['object', 'null'], additionalProperties: { type: 'integer' }, default: null },
      server_sales_count: { type: ['integer', 'null'], default: null },
    },
    required: ['id', 'register_id', 'status', 'opened_at_gmt', 'counted_float_minor'],
    indexes: [['register_id', 'status']],
  };
}

function versionTwo(): RxJsonSchema<VersionTwoSession> {
  return {
    title: 'Register sessions', version: 2, primaryKey: 'id', type: 'object', additionalProperties: false,
    properties: {
      id: { type: 'string', maxLength: 36 }, register_id: { type: 'string', maxLength: 36 }, store_key: { type: ['string', 'null'] },
      status: { type: 'string', maxLength: 20 },
      server_session_id: { type: ['string', 'null'], default: null },
      business_day: { type: 'string', maxLength: 10 },
      opened_at_gmt: { type: 'string' }, opened_by: { type: ['string', 'null'] },
      expected_float_minor: { type: ['integer', 'null'] }, counted_float_minor: { type: 'integer' }, opening_variance_minor: { type: ['integer', 'null'] },
      counting_started_at_gmt: { type: ['string', 'null'] }, closed_at_gmt: { type: ['string', 'null'] }, closed_by: { type: ['string', 'null'] },
      approval_required: { type: 'boolean', default: false }, approved_by: { type: ['string', 'null'] },
      counted: { type: ['object', 'null'], additionalProperties: { type: 'integer' } },
      closure_id: { type: ['string', 'null'] },
      pending_status: { type: ['string', 'null'], default: null },
      server_status: { type: ['string', 'null'], default: null },
      status_at: { type: ['string', 'null'], default: null },
      approver_token: { type: ['string', 'null'], default: null },
      server_expected: { type: ['object', 'null'], additionalProperties: { type: 'integer' }, default: null },
      server_sales_count: { type: ['integer', 'null'], default: null },
      count_note: { type: ['string', 'null'], default: null },
    },
    required: ['id', 'register_id', 'status', 'opened_at_gmt', 'counted_float_minor'],
    indexes: [['register_id', 'status']],
  };
}
/** The shipped version-3 schema (6.62.0), a literal copy that does not follow the current schema. */
function versionThree(): RxJsonSchema<VersionThreeSession> {
  return {
    title: 'Register sessions', version: 3, primaryKey: 'id', type: 'object', additionalProperties: false,
    properties: {
      id: { type: 'string', maxLength: 36 }, register_id: { type: 'string', maxLength: 36 }, store_key: { type: ['string', 'null'] },
      status: { type: 'string', maxLength: 20 },
      server_session_id: { type: ['string', 'null'], default: null },
      business_day: { type: 'string', maxLength: 10 },
      opened_at_gmt: { type: 'string' }, opened_by: { type: ['string', 'null'] },
      expected_float_minor: { type: ['integer', 'null'] }, counted_float_minor: { type: 'integer' }, opening_variance_minor: { type: ['integer', 'null'] },
      opening_counted_minor: { type: ['integer', 'null'], default: null }, opening_held_minor: { type: ['integer', 'null'], default: null },
      opening_held_order_ids: { type: ['array', 'null'], items: { type: 'string' }, default: null },
      closed_without: { type: ['array', 'null'], default: null, items: {
        type: 'object', additionalProperties: false,
        properties: { sale_id: { type: 'string' }, store_order_id: { type: ['string', 'null'] }, amount_minor: { type: 'integer' }, cash_minor: { type: 'integer' }, currency: { type: 'string' } },
        required: ['sale_id', 'store_order_id', 'amount_minor', 'cash_minor', 'currency'],
      } },
      counting_started_at_gmt: { type: ['string', 'null'] }, closed_at_gmt: { type: ['string', 'null'] }, closed_by: { type: ['string', 'null'] },
      approval_required: { type: 'boolean', default: false }, approved_by: { type: ['string', 'null'] },
      counted: { type: ['object', 'null'], additionalProperties: { type: 'integer' } },
      closure_id: { type: ['string', 'null'] },
      pending_status: { type: ['string', 'null'], default: null },
      server_status: { type: ['string', 'null'], default: null },
      status_at: { type: ['string', 'null'], default: null },
      approver_token: { type: ['string', 'null'], default: null },
      server_expected: { type: ['object', 'null'], additionalProperties: { type: 'integer' }, default: null },
      server_sales_count: { type: ['integer', 'null'], default: null },
      count_note: { type: ['string', 'null'], default: null },
    },
    required: ['id', 'register_id', 'status', 'opened_at_gmt', 'counted_float_minor'],
    indexes: [['register_id', 'status']],
  };
}

const olderCollection = () => ({ schema: versionZero(), localDocuments: true });
const versionOneCollection = () => ({ schema: versionOne(), localDocuments: true, migrationStrategies: { 1: (doc: object) => doc } });
const versionTwoCollection = () => ({ schema: versionTwo(), localDocuments: true, migrationStrategies: { 1: (doc: object) => doc, 2: (doc: object) => doc } });
/** What version 3 added to a row that had none of it. */
const V3 = { opening_counted_minor: null, opening_held_minor: null, opening_held_order_ids: null, closed_without: null };
const versionThreeCollection = () => ({ schema: versionThree(), localDocuments: true, migrationStrategies: {
  1: (doc: object) => doc, 2: (doc: object) => doc, 3: (doc: object) => doc } });
const STATUS_ID = getPrimaryKeyOfInternalDocument('register_sessions-v-4', INTERNAL_CONTEXT_MIGRATION_STATUS);

/** The older app is unvalidated; the upgraded app validates over the same storage. */
function store(storage: RxStorage<any, any>) {
  const name = `registeropen${mintUuid().replaceAll('-', '')}`;
  const validating = wrappedValidateAjvStorage({ storage });
  const open = (validated = true) => createRxDatabase({ name, storage: validated ? validating : storage, multiInstance: false });
  const olderApp = async (step: (sessions: RxCollection<VersionZeroSession>) => Promise<unknown>) => {
    const db = await open(false);
    try {
      await step((await db.addCollections({ register_sessions: olderCollection() })).register_sessions);
    } finally { await db.close(); }
  };
  const versionOneApp = async (step: (sessions: RxCollection<VersionOneSession>) => Promise<unknown>) => {
    const db = await open(false);
    try {
      await step((await db.addCollections({ register_sessions: versionOneCollection() })).register_sessions);
    } finally { await db.close(); }
  };
  const versionTwoApp = async (step: (sessions: RxCollection<VersionTwoSession>) => Promise<unknown>) => {
    const db = await open(false);
    try {
      await step((await db.addCollections({ register_sessions: versionTwoCollection() })).register_sessions);
    } finally { await db.close(); }
  };
  const versionThreeApp = async (step: (sessions: RxCollection<VersionThreeSession>) => Promise<unknown>) => {
    const db = await open(false);
    try {
      await step((await db.addCollections({ register_sessions: versionThreeCollection() })).register_sessions);
    } finally { await db.close(); }
  };
  /** Strip storage metadata and sort by id, including when the old version has been removed. */
  const stored = async () => {
    const [v0, v1, v2, v3, v4] = await Promise.all([versionZero(), versionOne(), versionTwo(), versionThree(), registerSessionSchema].map(async (schema: RxJsonSchema<any>) => {
      const raw = await storage.createStorageInstance<any>({ databaseName: name, collectionName: 'register_sessions',
        schema: fillWithDefaultSettings(schema), options: {}, multiInstance: false, devMode: false, databaseInstanceToken: 'check' });
      try {
        const query = normalizeMangoQuery(raw.schema, { selector: {}, sort: [{ id: 'asc' }] });
        const { documents } = await raw.query(prepareQuery(raw.schema, query));
        return documents.map(({ _rev, _meta, _attachments, _deleted, ...doc }) => doc);
      } finally { await raw.close(); }
    }));
    return { v0, v1, v2, v3, v4 };
  };
  return { open, olderApp, versionOneApp, versionTwoApp, versionThreeApp, stored };
}

const openSession: VersionZeroSession = {
  id: 'session-3', register_id: 'register-1', status: 'open', opened_at_gmt: '2026-10-06T09:00:00Z', counted_float_minor: 10000,
};
const counting: VersionZeroSession = {
  ...openSession, id: 'session-2', status: 'counting', opened_by: 'cashier-2', expected_float_minor: 10000,
  counting_started_at_gmt: '2026-10-06T10:00:00Z', counted: { cash: 15000 },
};
const closed: VersionZeroSession = {
  ...openSession, id: 'session-1', status: 'closed', store_key: 'store-1', business_day: '2026-10-06', opened_by: 'cashier-1',
  expected_float_minor: 9000, opening_variance_minor: 1000, counting_started_at_gmt: '2026-10-06T10:00:00Z',
  closed_at_gmt: '2026-10-06T10:05:00Z', closed_by: 'cashier-1', approval_required: true, approved_by: 'manager-1',
  counted: { cash: 18000, card: 25000 }, closure_id: 'closure-1', pending_status: 'closed', server_status: 'counting',
  status_at: '2026-10-06T10:05:00Z', approver_token: 'approval-1', server_expected: { cash: 18100, card: 25000 }, server_sales_count: 7,
};

/** A version-0 row as version 4 stores it. */
const migrated = (row: object) => ({ ...row, server_session_id: null, count_note: null, ...V3, opening_clock: null });
const conflict: VersionOneSession = { ...counting, id: 'session-4', status: 'conflict', server_session_id: 'store-session-4' };

export function addRegisterSessionCollectionTests(makeStorage: () => RxStorage<any, any>) {
  it('migrates every version-0 session byte for byte and keeps the register document', async () => {
    const { open, olderApp, stored } = store(makeStorage());
    let register: unknown;
    await olderApp(async (sessions) => {
      expect((await sessions.bulkInsert([closed, counting, openSession])).error).toEqual([]);
      await ensureRegister(sessions, 'web');
      await bindRegister(sessions, 'store-1', { id: openSession.register_id, name: 'Till 1' });
      await nextSaleCounter(sessions, 'store-1');
      register = await readRegister(sessions);
    });
    const { v0: storedRows } = await stored();
    const db = await open();
    try {
      const sessions = await addRegisterSessionCollection(db);
      expect(sessions.schema.version).toBe(4);
      for (const row of storedRows) expect((await sessions.findOne(row.id).exec())?.toJSON()).toStrictEqual(migrated(row));
      expect(await readRegister(sessions)).toStrictEqual(register);
      expect(await stored()).toStrictEqual({ v0: [], v1: [], v2: [], v3: [], v4: storedRows.map(migrated) });
    } finally { await db.close(); }
  });

  it('a genuinely invalid session rejects with DM4 after the migration has stopped, and the fixed one migrates on the next open', async () => {
    const { open, olderApp, stored } = store(makeStorage());
    await olderApp(async (sessions) => {
      // The older app's storage accepts a non-integer amount without validation.
      const bad = { ...counting, counted_float_minor: 1.5 };
      expect((await sessions.bulkInsert([openSession, bad])).error).toEqual([]);
    });
    const db = await open();
    try {
      await expect(addRegisterSessionCollection(db)).rejects.toMatchObject({ code: 'DM4' });
      expect((await getSingleDocument(db.internalStore, STATUS_ID))?.data).toMatchObject({ status: 'ERROR' });
      expect(db.collections.register_sessions).toBeUndefined();
    } finally { await db.close(); }
    await olderApp(async (sessions) => {
      await (await sessions.findOne(counting.id).exec())!.incrementalPatch({ counted_float_minor: 10000 });
    });
    const { v0: storedRows } = await stored();
    const reopened = await open();
    try {
      const sessions = await addRegisterSessionCollection(reopened);
      for (const row of storedRows) expect((await sessions.findOne(row.id).exec())?.toJSON()).toStrictEqual(migrated(row));
      expect(await stored()).toStrictEqual({ v0: [], v1: [], v2: [], v3: [], v4: storedRows.map(migrated) });
    } finally { await reopened.close(); }
  });

  it('an open on a database whose close has begun rejects with the coded error and keeps every session', async () => {
    const { open, olderApp, stored } = store(makeStorage());
    await olderApp(async (sessions) => {
      expect((await sessions.bulkInsert([closed, counting, openSession])).error).toEqual([]);
    });
    const { v0: storedRows } = await stored();
    const db = await open();
    const closing = db.close();
    try {
      const error = await addRegisterSessionCollection(db).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(RegisterSessionOpenClosedError);
      expect(error).toMatchObject({ code: 'REGISTER_SESSION_OPEN_CLOSED' });
    } finally { await closing; }
    expect(db.collections.register_sessions).toBeUndefined();
    const reopened = await open();
    try {
      const sessions = await addRegisterSessionCollection(reopened);
      for (const row of storedRows) expect((await sessions.findOne(row.id).exec())?.toJSON()).toStrictEqual(migrated(row));
      expect(await stored()).toStrictEqual({ v0: [], v1: [], v2: [], v3: [], v4: storedRows.map(migrated) });
    } finally { await reopened.close(); }
  });

  it('migrates every version-1 session byte for byte and keeps the register document', async () => {
    const { open, versionOneApp, stored } = store(makeStorage());
    let register: unknown;
    await versionOneApp(async (sessions) => {
      const rows: VersionOneSession[] = [{ ...closed, server_session_id: 'store-session-1' }, counting, openSession, conflict];
      expect((await sessions.bulkInsert(rows)).error).toEqual([]);
      await ensureRegister(sessions, 'web');
      await bindRegister(sessions, 'store-1', { id: openSession.register_id, name: 'Till 1' });
      await nextSaleCounter(sessions, 'store-1');
      register = await readRegister(sessions);
    });
    const { v1: storedRows } = await stored();
    expect(storedRows.map((row) => row.server_session_id)).toStrictEqual(['store-session-1', null, null, 'store-session-4']);
    const db = await open();
    try {
      const sessions = await addRegisterSessionCollection(db);
      expect(sessions.schema.version).toBe(4);
      for (const row of storedRows) expect((await sessions.findOne(row.id).exec())?.toJSON()).toStrictEqual({ ...row, count_note: null, ...V3, opening_clock: null });
      expect(await readRegister(sessions)).toStrictEqual(register);
      expect(await stored()).toStrictEqual({ v0: [], v1: [], v2: [], v3: [], v4: storedRows.map((row) => ({ ...row, count_note: null, ...V3, opening_clock: null })) });
    } finally { await db.close(); }
  });

  it('an open from version 1 on a database whose close has begun rejects with the coded error and keeps every session', async () => {
    const { open, versionOneApp, stored } = store(makeStorage());
    await versionOneApp(async (sessions) => {
      expect((await sessions.bulkInsert([closed, counting, openSession, conflict])).error).toEqual([]);
    });
    const { v1: storedRows } = await stored();
    const db = await open();
    const closing = db.close();
    try {
      const error = await addRegisterSessionCollection(db).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(RegisterSessionOpenClosedError);
      expect(error).toMatchObject({ code: 'REGISTER_SESSION_OPEN_CLOSED' });
    } finally { await closing; }
    expect(db.collections.register_sessions).toBeUndefined();
    const reopened = await open();
    try {
      const sessions = await addRegisterSessionCollection(reopened);
      for (const row of storedRows) expect((await sessions.findOne(row.id).exec())?.toJSON()).toStrictEqual({ ...row, count_note: null, ...V3, opening_clock: null });
      expect(await stored()).toStrictEqual({ v0: [], v1: [], v2: [], v3: [], v4: storedRows.map((row) => ({ ...row, count_note: null, ...V3, opening_clock: null })) });
    } finally { await reopened.close(); }
  });

  it('migrates every version-2 session byte for byte and keeps the register document', async () => {
    const { open, versionTwoApp, stored } = store(makeStorage());
    let register: unknown;
    await versionTwoApp(async (sessions) => {
      const rows: VersionTwoSession[] = [{ ...closed, count_note: 'checked', server_session_id: 'store-session-1' }, counting, openSession, conflict];
      expect((await sessions.bulkInsert(rows)).error).toEqual([]);
      await ensureRegister(sessions, 'web');
      await bindRegister(sessions, 'store-1', { id: openSession.register_id, name: 'Till 1' });
      await nextSaleCounter(sessions, 'store-1');
      register = await readRegister(sessions);
    });
    const { v2: storedRows } = await stored();
    expect(storedRows.map((row) => row.count_note)).toStrictEqual(['checked', null, null, null]);
    expect(storedRows.map((row) => row.server_session_id)).toStrictEqual(['store-session-1', null, null, 'store-session-4']);
    const db = await open();
    try {
      const sessions = await addRegisterSessionCollection(db);
      expect(sessions.schema.version).toBe(4);
      for (const row of storedRows) expect((await sessions.findOne(row.id).exec())?.toJSON()).toStrictEqual({ ...row, ...V3, opening_clock: null });
      expect(await readRegister(sessions)).toStrictEqual(register);
      expect(await stored()).toStrictEqual({ v0: [], v1: [], v2: [], v3: [], v4: storedRows.map((row) => ({ ...row, ...V3, opening_clock: null })) });
    } finally { await db.close(); }
  });

  it('an open from version 2 on a database whose close has begun rejects with the coded error and keeps every session', async () => {
    const { open, versionTwoApp, stored } = store(makeStorage());
    await versionTwoApp(async (sessions) => {
      expect((await sessions.bulkInsert([closed, counting, openSession, conflict])).error).toEqual([]);
    });
    const { v2: storedRows } = await stored();
    const db = await open();
    const closing = db.close();
    try {
      const error = await addRegisterSessionCollection(db).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(RegisterSessionOpenClosedError);
      expect(error).toMatchObject({ code: 'REGISTER_SESSION_OPEN_CLOSED' });
    } finally { await closing; }
    expect(db.collections.register_sessions).toBeUndefined();
    const reopened = await open();
    try {
      const sessions = await addRegisterSessionCollection(reopened);
      for (const row of storedRows) expect((await sessions.findOne(row.id).exec())?.toJSON()).toStrictEqual({ ...row, ...V3, opening_clock: null });
      expect(await stored()).toStrictEqual({ v0: [], v1: [], v2: [], v3: [], v4: storedRows.map((row) => ({ ...row, ...V3, opening_clock: null })) });
    } finally { await reopened.close(); }
  });

  it('CKM1 migrates every version-3 session byte for byte, open and closed, and keeps the register document', async () => {
    const { open, versionThreeApp, stored } = store(makeStorage());
    let register: unknown;
    await versionThreeApp(async (sessions) => {
      const rows: VersionThreeSession[] = [
        { ...closed, ...V3, count_note: 'checked', server_session_id: 'store-session-1',
          closed_without: [{ sale_id: 'sale-1', store_order_id: null, amount_minor: 1200, cash_minor: 1200, currency: 'EUR' }] },
        { ...counting, ...V3 },
        { ...openSession, ...V3, opening_counted_minor: 10600, opening_held_minor: 600, opening_held_order_ids: ['sale-2'] },
        { ...conflict, ...V3 },
      ];
      expect((await sessions.bulkInsert(rows)).error).toEqual([]);
      await ensureRegister(sessions, 'web');
      await bindRegister(sessions, 'store-1', { id: openSession.register_id, name: 'Till 1' });
      await nextSaleCounter(sessions, 'store-1');
      register = await readRegister(sessions);
    });
    const { v3: storedRows } = await stored();
    expect(storedRows.map((row) => row.status)).toStrictEqual(['closed', 'counting', 'open', 'conflict']);
    expect(storedRows[2]).toMatchObject({ opening_counted_minor: 10600, opening_held_minor: 600, opening_held_order_ids: ['sale-2'] });
    const db = await open();
    try {
      const sessions = await addRegisterSessionCollection(db);
      expect(sessions.schema.version).toBe(4);
      for (const row of storedRows) expect((await sessions.findOne(row.id).exec())?.toJSON()).toStrictEqual({ ...row, opening_clock: null });
      expect(await readRegister(sessions)).toStrictEqual(register);
      expect(await stored()).toStrictEqual({ v0: [], v1: [], v2: [], v3: [], v4: storedRows.map((row) => ({ ...row, opening_clock: null })) });
    } finally { await db.close(); }
  });

  it('CKM2 a session opened on version 3 is counted and closed after the upgrade as before', async () => {
    const { open, versionThreeApp } = store(makeStorage());
    await versionThreeApp(async (sessions) => {
      expect((await sessions.bulkInsert([{ ...openSession, ...V3 }])).error).toEqual([]);
    });
    const db = await open();
    try {
      const sessions = await addRegisterSessionCollection(db);
      await startCounting(sessions, openSession.id);
      await closeSession(sessions, openSession.id, { counted: { cash: 10000 }, closedBy: 'cashier-1' });
      expect((await sessions.findOne(openSession.id).exec())?.toJSON()).toMatchObject({
        status: 'closed', opened_at_gmt: openSession.opened_at_gmt, counted: { cash: 10000 }, closed_by: 'cashier-1', opening_clock: null,
      });
    } finally { await db.close(); }
  });

  it("opens a new database without migrating, and stores a status outside today's set, a superseded session and a resumed session's server_session_id", async () => {
    const db = await store(makeStorage()).open();
    try {
      const sessions = await addRegisterSessionCollection(db);
      expect(await getSingleDocument(db.internalStore, STATUS_ID)).toBeUndefined();
      await sessions.insert({ ...openSession, id: 'conflict-1', status: 'conflict' });
      await sessions.insert({ ...openSession, id: 'superseded-1', status: 'superseded' });
      for (const id of ['conflict-1', 'superseded-1']) expect((await sessions.findOne(id).exec())?.server_session_id).toBeNull();
      const resumed = await sessions.insert({ ...openSession, id: 'resumed-1', status: 'open', server_session_id: 'store-session-1' });
      const found = await sessions.find({ selector: { register_id: openSession.register_id, server_session_id: 'store-session-1' } }).exec();
      expect(found.map((doc) => doc.toJSON())).toStrictEqual([resumed.toJSON()]);
      expect(found[0].server_session_id).toBe('store-session-1');
      await sessions.insert({ ...openSession, id: 'abandoned-1', status: 'abandoned-by-till' } as unknown as RegisterSession);
      expect((await sessions.findOne('abandoned-1').exec())?.status).toBe('abandoned-by-till');
      await expect(addRegisterSessionCollection(db)).rejects.toMatchObject({ code: 'DB3' });
    } finally { await db.close(); }
  });
}
