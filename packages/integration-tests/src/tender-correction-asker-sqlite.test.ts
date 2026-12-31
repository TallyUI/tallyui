// @vitest-environment node
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { createRxDatabase, type RxCollection } from 'rxdb';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import type { TenderCorrectionOutcome, TenderCorrectionRequest } from '@tallyui/core';
import { readFresh } from '@tallyui/core/rxdb';
import { createTenderCorrectionAsker } from '@tallyui/pos/outbox/tender-correction-asker';
import { addPosOrderCollection } from '@tallyui/pos/pos-order/open';
import { uuidv7 } from '@tallyui/pos/pos-order/uuidv7';
import type { PosOrder, PosOrderPayment } from '@tallyui/pos/pos-order/types';
import type { PosRefund } from '@tallyui/pos/refund/pos-refund';
import { loadSQLiteStorage, openNodeSQLite } from '@tallyui/storage-sqlite/node-sqlite.test-helper';
const getRxStorageSQLite = await loadSQLiteStorage();
if (!getRxStorageSQLite && process.env.CI) {
  it('requires rxdb-premium in CI', () => { throw new Error('rxdb-premium is missing in CI'); });
}
const at = '2026-12-31T09:00:00.000Z';
const cash = (amountMinor: number, over: Partial<PosOrderPayment> = {}): PosOrderPayment => ({ id: uuidv7(), method: 'cash', amountMinor, ...over });
const waiting = () => ({ commandId: uuidv7(), method: 'external' as const, methodId: 'pos_card', by: '7', at });
function sale(payments: PosOrderPayment[], over: Partial<PosOrder> = {}): PosOrder {
  const totalMinor = payments.reduce((sum, { amountMinor }) => sum + amountMinor, 0);
  return {
    id: uuidv7(), commandId: uuidv7(), createdAt: at, updatedAt: at, currency: 'EUR', pricesIncludeTax: false,
    lines: [{ id: uuidv7(), productId: 'product-1', name: 'Item', sku: 'SKU', quantity: 1,
      unitPriceMinor: totalMinor, discountMinor: 0, netMinor: totalMinor, taxLines: [] }],
    payments, customer: null, subtotalMinor: totalMinor, discountMinor: 0, taxMinor: 0, totalMinor, syncStatus: 'applied',
    serverRefs: { orderId: '115', totalMinor }, taxRounding: { granularity: 'per_order', mode: 'half_away_from_zero' }, ...over,
  };
}

// The look chooses its sales by a field inside a list. The other tests run on memory storage; a till stores on SQLite.
(getRxStorageSQLite ? it : it.skip)('TCW22 a look finds the waiting change of a split sale on SQLite, asks for that one only, and stores the yes', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'tender-correction-asker-'));
  try {
    const handle = openNodeSQLite(join(directory, 'orders.sqlite'));
    try {
      const db = await createRxDatabase({ name: 'tender_correction_asker', multiInstance: false,
        storage: wrappedValidateAjvStorage({ storage: getRxStorageSQLite!(handle.database) }) });
      try {
        const orders = await addPosOrderCollection(db);
        const split = sale([cash(500), cash(700, { correction: waiting() })]);
        const unsent = sale([cash(300, { correction: waiting() })], { syncStatus: 'pending', serverRefs: undefined });
        await orders.bulkInsert([sale([cash(200)]), split, unsent, sale([cash(100), cash(400)])]
          .map(({ serverRefs, ...order }) => ({ ...order, ...(serverRefs && { serverRefs }) })));
        const correct = vi.fn(async (request: TenderCorrectionRequest): Promise<TenderCorrectionOutcome> =>
          ({ kind: 'done', paymentId: 'store-1', methodId: request.methodId }));
        const asker = createTenderCorrectionAsker({ orders, now: () => Date.parse(at),
          deps: () => ({ orders, refunds: undefined as unknown as RxCollection<PosRefund>, correct, till: () => undefined }) });
        const paymentsOf = async (id: string) => (await readFresh(orders, { selector: {} })).find((row) => row.id === id)!.payments;
        try {
          asker.start();
          await vi.waitFor(async () => expect((await paymentsOf(split.id))[1].correctedFrom).toHaveLength(1), { timeout: 4000 });
        } finally {
          asker.stop();
        }
        expect(correct.mock.calls.map(([{ commandId, only }]) => ({ commandId, only })))
          .toEqual([{ commandId: split.payments[1].correction!.commandId, only: 'read' }]);
        const [first, second] = await paymentsOf(split.id);
        expect(first).toEqual(split.payments[0]);
        expect(second).toMatchObject({ method: 'external', methodId: 'pos_card', amountMinor: 700 });
        expect(second.correction).toBeUndefined();
        expect((await paymentsOf(unsent.id))[0]).toEqual(unsent.payments[0]);
      } finally { await db.close(); }
    } finally { handle.raw.close(); }
  } finally { await rm(directory, { recursive: true, force: true }); }
});
