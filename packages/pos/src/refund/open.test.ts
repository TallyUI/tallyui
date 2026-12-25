// @vitest-environment node
import { expect, it } from 'vitest';
import { createRxDatabase, fillWithDefaultSettings, normalizeMangoQuery, prepareQuery, type RxJsonSchema } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { addPosRefundCollection } from './open';
import { posRefundCollection, posRefundSchema, type PosRefund } from './pos-refund';

function versionZero(): RxJsonSchema<Omit<PosRefund, 'tax' | 'appliedSessionId' | 'lateAnswer'>> {
  return {
    title: 'POS refunds', version: 0, primaryKey: 'id', type: 'object', additionalProperties: false,
    properties: {
      id: { type: 'string', maxLength: 64 }, commandId: { type: 'string', maxLength: 64 },
      orderId: { type: 'string', maxLength: 64 }, sessionId: { type: 'string', maxLength: 64 },
      registerId: { type: 'string', maxLength: 64 },
      envelope: { type: 'object', additionalProperties: true },
      status: { type: 'string', enum: ['pending', 'applied', 'rejected', 'unsent'], maxLength: 10 },
      result: { type: 'object', additionalProperties: true }, duplicate: { type: 'boolean' },
      error: { type: 'object', properties: {
        code: { type: 'string' }, message: { type: 'string' }, data: { type: 'object', additionalProperties: true },
      }, required: ['code', 'message'], additionalProperties: false },
      createdAt: { type: 'string' }, updatedAt: { type: 'string' },
    },
    required: ['id', 'commandId', 'orderId', 'sessionId', 'registerId', 'envelope', 'status', 'createdAt', 'updatedAt'],
    indexes: [['sessionId']],
  };
}

// Version 1 as it shipped: version 0 plus the optional tax (ADR-097), before appliedSessionId (#1537).
function versionOne(): RxJsonSchema<Omit<PosRefund, 'appliedSessionId' | 'lateAnswer'>> {
  const zero = versionZero();
  return { ...zero, version: 1, properties: { ...zero.properties,
    tax: { type: 'object', additionalProperties: false, required: ['taxMinor'], properties: {
      taxMinor: { type: 'integer' },
      rates: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['ratePpm', 'netMinor', 'taxMinor'], properties: {
        code: { type: 'string' }, ratePpm: { type: 'integer' }, netMinor: { type: 'integer' }, taxMinor: { type: 'integer' },
      } } },
    } },
  } } as RxJsonSchema<Omit<PosRefund, 'appliedSessionId' | 'lateAnswer'>>;
}

function versionTwo(): RxJsonSchema<Omit<PosRefund, 'lateAnswer'>> {
  const one = versionOne();
  return { ...one, version: 2, properties: { ...one.properties, appliedSessionId: { type: 'string', maxLength: 64 } } };
}

// Each stored document of `pos_refunds` at one schema version, read from the raw storage.
async function rawDocuments(storage: ReturnType<typeof getRxStorageMemory>, name: string, schema: RxJsonSchema<PosRefund>) {
  const raw = await storage.createStorageInstance<PosRefund>({ databaseName: name, collectionName: 'pos_refunds',
    schema: fillWithDefaultSettings(schema), options: {}, multiInstance: false, devMode: false, databaseInstanceToken: 'check' });
  try {
    const query = normalizeMangoQuery(raw.schema, { selector: {}, sort: [{ id: 'asc' }] });
    const { documents } = await raw.query(prepareQuery(raw.schema, query));
    return documents.map(({ _rev, _meta, _attachments, _deleted, ...doc }) => doc);
  } finally { await raw.close(); }
}

const record: PosRefund = {
  id: '019d0e2e-0000-7000-8000-000000000002', commandId: '019d0e2e-0000-7000-8000-000000000001',
  orderId: 'order-1', sessionId: 'session-1', registerId: 'register-1',
  envelope: {
    id: '019d0e2e-0000-7000-8000-000000000001', type: 'order.refund', version: 1,
    createdAt: '2026-10-07T10:00:00.000Z', deviceId: 'till-1', attempt: 1,
    payload: {
      clientRefundId: '019d0e2e-0000-7000-8000-000000000002', orderId: 'order-1',
      lines: [{ orderLineId: 'line-1', quantity: 1, restock: true }],
      shippingMinor: 0, adjustmentMinor: 0, totalMinor: 1000,
      destination: 'cash', reason: 'Returned item', registerId: 'register-1', sessionId: 'session-1',
      createdAt: '2026-10-07T10:00:00.000Z',
    },
  },
  status: 'applied', duplicate: false,
  result: {
    totalMinor: 1000, byMethod: { cash: 1000 },
    refunds: [{ id: 'refund-1', paymentId: 'payment-1', totalMinor: 1000, state: 'Settled' }],
  },
  createdAt: '2026-10-07T10:00:00.000Z', updatedAt: '2026-10-07T10:00:01.000Z',
};

it('A2: a version 0 refund record migrates to version 3 with every field intact', async () => {
  const name = `refundopen${Math.random().toString(36).slice(2)}`;
  const storage = getRxStorageMemory();
  const old = await createRxDatabase({ name, storage, multiInstance: false });
  try {
    const { pos_refunds } = await old.addCollections({ pos_refunds: { schema: versionZero() } });
    await pos_refunds.insert(record);
  } finally { await old.close(); }

  const db = await createRxDatabase({ name, storage: wrappedValidateAjvStorage({ storage }), multiInstance: false });
  try {
    const refunds = await addPosRefundCollection(db);
    const migrated = (await refunds.findOne(record.id).exec())!.toJSON();
    expect(migrated).toStrictEqual(record);
    expect(migrated).not.toHaveProperty('tax');
    expect(posRefundSchema.version).toBe(3);
    // Only the current version's storage holds the record: version 0's is emptied, and no version 1 copy is left.
    for (const schema of [versionZero(), versionOne(), versionTwo(), posRefundSchema]) {
      expect(await rawDocuments(storage, name, schema as RxJsonSchema<PosRefund>)).toStrictEqual(schema.version === 3 ? [record] : []);
    }
  } finally { await db.close(); }
});

it('A5 #1537: version 1 records, with and without tax, migrate to version 3 with every field intact', async () => {
  const name = `refundv1${Math.random().toString(36).slice(2)}`;
  const storage = getRxStorageMemory();
  const taxed: PosRefund = { ...record, id: 'taxed', tax: { taxMinor: 91, rates: [{ code: 'GST', ratePpm: 100000, netMinor: 909, taxMinor: 91 }] } };
  const old = await createRxDatabase({ name, storage, multiInstance: false });
  try {
    const { pos_refunds } = await old.addCollections({ pos_refunds: { schema: versionOne() } });
    await pos_refunds.bulkInsert([record, taxed]);
  } finally { await old.close(); }

  const db = await createRxDatabase({ name, storage: wrappedValidateAjvStorage({ storage }), multiInstance: false });
  try {
    const refunds = await addPosRefundCollection(db);
    expect((await refunds.findOne(record.id).exec())!.toJSON()).toStrictEqual(record);
    expect((await refunds.findOne(taxed.id).exec())!.toJSON()).toStrictEqual(taxed);
    for (const id of [record.id, taxed.id]) expect((await refunds.findOne(id).exec())!.toJSON()).not.toHaveProperty('appliedSessionId');
    expect(await rawDocuments(storage, name, versionOne() as RxJsonSchema<PosRefund>)).toStrictEqual([]);
    expect(await rawDocuments(storage, name, posRefundSchema)).toStrictEqual([record, taxed]);
  } finally { await db.close(); }
});

it('A6 #1537: a v2 record with appliedSessionId round-trips', async () => {
  const db = await createRxDatabase({ name: `refundlate${Math.random().toString(36).slice(2)}`,
    storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }), multiInstance: false });
  try {
    const refunds = await addPosRefundCollection(db);
    const late: PosRefund = { ...record, id: 'late', appliedSessionId: 'session-2' };
    await refunds.insert(late);
    expect((await refunds.findOne(late.id).exec())!.toJSON()).toStrictEqual(late);
    expect(posRefundSchema.required).not.toContain('appliedSessionId');
    expect(posRefundSchema.indexes).toStrictEqual([['sessionId']]);
  } finally { await db.close(); }
});

it('A4: a v1 record with tax round-trips, and a tax with an unknown key is refused', async () => {
  const db = await createRxDatabase({ name: `refundtax${Math.random().toString(36).slice(2)}`,
    storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }), multiInstance: false });
  try {
    const refunds = await addPosRefundCollection(db);
    const taxed = { ...record, id: 'r2', tax: { taxMinor: 100, rates: [{ code: 'GST', ratePpm: 100000, netMinor: 1000, taxMinor: 100 }] } };
    await refunds.insert(taxed);
    expect((await refunds.findOne(taxed.id).exec())!.toJSON()).toStrictEqual(taxed);
    const malformed = { ...record, tax: { taxMinor: 1, extra: 1 } };
    await expect(refunds.insert(malformed)).rejects.toThrow();
  } finally { await db.close(); }
});

it('A3: posRefundCollection() fails at start, naming addPosRefundCollection', () => {
  expect(() => posRefundCollection()).toThrow(/addPosRefundCollection/);
});

it('A3b: refuses a multiInstance database', async () => {
  const db = await createRxDatabase({ name: `refundmulti${Math.random().toString(36).slice(2)}`,
    storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }), multiInstance: true });
  try {
    await expect(addPosRefundCollection(db)).rejects.toThrow('addPosRefundCollection: multiInstance databases are not supported (ADR-061)');
  } finally { await db.close(); }
});

it('S1 opens a version 2 refund at version 3 unchanged', async () => {
  const name = `refundv2${Math.random().toString(36).slice(2)}`;
  const storage = getRxStorageMemory();
  const stamped = { ...record, appliedSessionId: 'later', tax: { taxMinor: 91 } };
  const old = await createRxDatabase({ name, storage, multiInstance: false });
  try {
    const { pos_refunds } = await old.addCollections({ pos_refunds: { schema: versionTwo() } });
    await pos_refunds.insert(stamped);
  } finally { await old.close(); }
  const db = await createRxDatabase({ name, storage: wrappedValidateAjvStorage({ storage }), multiInstance: false });
  try {
    const refunds = await addPosRefundCollection(db);
    expect((await refunds.findOne(record.id).exec(true)).toJSON()).toStrictEqual(stamped);
    expect(await rawDocuments(storage, name, versionTwo() as RxJsonSchema<PosRefund>)).toStrictEqual([]);
    expect(await rawDocuments(storage, name, posRefundSchema)).toStrictEqual([stamped]);
  } finally { await db.close(); }
});
