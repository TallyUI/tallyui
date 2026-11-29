// @vitest-environment node
import { expect, it } from 'vitest';
import { createRxDatabase, fillWithDefaultSettings, normalizeMangoQuery, prepareQuery, type RxJsonSchema } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { addPosRefundCollection } from './open';
import { posRefundCollection, posRefundSchema, type PosRefund } from './pos-refund';

function versionZero(): RxJsonSchema<Omit<PosRefund, 'tax'>> {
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

it('A2: a version 0 refund record migrates to version 1 with every field intact', async () => {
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
    for (const schema of [versionZero(), posRefundSchema]) {
      const raw = await storage.createStorageInstance<PosRefund>({ databaseName: name, collectionName: 'pos_refunds',
        schema: fillWithDefaultSettings(schema), options: {}, multiInstance: false, devMode: false, databaseInstanceToken: 'check' });
      try {
        const query = normalizeMangoQuery(raw.schema, { selector: {}, sort: [{ id: 'asc' }] });
        const { documents } = await raw.query(prepareQuery(raw.schema, query));
        expect(documents.map(({ _rev, _meta, _attachments, _deleted, ...doc }) => doc)).toStrictEqual(schema.version === 0 ? [] : [record]);
      } finally { await raw.close(); }
    }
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
