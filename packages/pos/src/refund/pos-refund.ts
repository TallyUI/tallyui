import type { CommandError, OrderRefundEnvelope, OrderRefundResult, OrderRefundWire } from '@tallyui/core';
import { addRxPlugin, type RxCollection, type RxCollectionCreator, type RxJsonSchema } from 'rxdb';
import { RxDBMigrationSchemaPlugin } from 'rxdb/plugins/migration-schema';
import type { PosRefundTax } from './refund-tax';

export type PosRefundStatus = 'pending' | 'applied' | 'rejected' | 'unsent';
export interface PosRefund {
  id: string; commandId: string; orderId: string; sessionId: string; registerId: string;
  /** The ISO envelope every reader uses, plus the connector's wire payload when there is one (sent, never read). */
  envelope: OrderRefundEnvelope & { wire?: OrderRefundWire };
  status: PosRefundStatus;
  result?: OrderRefundResult;
  duplicate?: boolean;
  error?: CommandError;
  tax?: PosRefundTax;
  /** The session that was open when the applied answer landed, when it is not `sessionId` (#1537); the refund's money counts there. Absent otherwise. */
  appliedSessionId?: string;
  createdAt: string; updatedAt: string;
}
export type PosRefundCollection = RxCollection<PosRefund>;

/** Local-only, never replicated (ADR-080 amendment 1). */
export const posRefundSchema: RxJsonSchema<PosRefund> = {
  title: 'POS refunds', version: 2, primaryKey: 'id', type: 'object', additionalProperties: false,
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
    tax: { type: 'object', additionalProperties: false, required: ['taxMinor'], properties: {
      taxMinor: { type: 'integer' },
      rates: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['ratePpm', 'netMinor', 'taxMinor'], properties: {
        code: { type: 'string' }, ratePpm: { type: 'integer' }, netMinor: { type: 'integer' }, taxMinor: { type: 'integer' },
      } } },
    } },
    appliedSessionId: { type: 'string', maxLength: 64 },
    createdAt: { type: 'string' }, updatedAt: { type: 'string' },
  },
  required: ['id', 'commandId', 'orderId', 'sessionId', 'registerId', 'envelope', 'status', 'createdAt', 'updatedAt'],
  indexes: [['sessionId']],
};

/** Internal: used by addPosRefundCollection and tests. v0→v1 and v1→v2 are identity: v1 only adds the optional tax (ADR-097),
 * v2 only the optional appliedSessionId (#1537). */
export function posRefundCreator(): RxCollectionCreator<PosRefund> {
  addRxPlugin(RxDBMigrationSchemaPlugin);
  return { schema: posRefundSchema, migrationStrategies: { 1: (doc) => doc, 2: (doc) => doc } };
}

/** @deprecated Use `addPosRefundCollection` to open pos_refunds. Kept so old callers compile but fail at start. */
export function posRefundCollection(): never {
  throw new Error('posRefundCollection() is gone: open pos_refunds with await addPosRefundCollection(db). Adding it with addCollections would run RxDB\'s own migration of an older schema version (ADR-097).');
}
