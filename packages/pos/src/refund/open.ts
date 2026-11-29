import type { RxCollection, RxDatabase } from 'rxdb';
import { createLogger } from '../logging';
import { openMigratedCollection } from '../rxdb/open-migrated-collection';
import { posRefundCreator, type PosRefund } from './pos-refund';

/** `addPosRefundCollection`'s logger: attach a sink to see dropped status writes during close. */
export const posRefundsLogger = createLogger('pos-refunds');

/** How long a close waits for the open; see `openMigratedCollection` for the cancellation mechanism. */
export const POS_REFUND_MIGRATION_CLOSE_WAIT_MS = 10_000;

/** The database is closing; no refund is lost. Reopen the database and call the opener again. */
export class PosRefundOpenClosedError extends Error {
  readonly code = 'POS_REFUND_OPEN_CLOSED';
  constructor(readonly databaseName: string) {
    super(`addPosRefundCollection: database ${databaseName} closed during the open; reopen it and open pos_refunds again`);
    this.name = 'PosRefundOpenClosedError';
  }
}

/**
 * Adds `pos_refunds` and resolves once no older refund is left to migrate.
 * On DM4 it rejects after migration stops and closes the collection.
 * A closing database rejects with `PosRefundOpenClosedError`; `closeWaitMs` is for tests only.
 * See `openMigratedCollection` for the migration and close mechanism.
 */
export function addPosRefundCollection(db: RxDatabase, closeWaitMs = POS_REFUND_MIGRATION_CLOSE_WAIT_MS): Promise<RxCollection<PosRefund>> {
  return openMigratedCollection<PosRefund>(db, { name: 'pos_refunds', creator: posRefundCreator,
    label: 'addPosRefundCollection', logger: posRefundsLogger, closedError: (name) => new PosRefundOpenClosedError(name) }, closeWaitMs);
}
