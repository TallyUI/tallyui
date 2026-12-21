// @vitest-environment node
import { expect, it, vi } from 'vitest';
import { createRxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { createWooCommerceConnector } from '@tallyui/connector-woocommerce';
import {
  addOrderPayJournalCollection, addPosOrderCollection, createOrderBuilder, createOrderOutbox, createOrderPayPush,
  createOrderPayStore, createPushedSettler, finalizeOrder, uuidv7, type OrderOutboxOptions, type OrderPayLink,
} from '@tallyui/pos';

const baseUrl = 'https://shop.example/wp-json/wcpos/v2';
type Payment = { id: string; method_id: string; amount: string; currency: string; status: string };
type StoreOrder = {
  id: number; revision: number; status: string; date_paid: string | null; total: string; currency: string;
  payments: Payment[]; attempts: Record<string, { fate: string }>;
};

function shop(recordId: string, payOnRecord: boolean) {
  const orders = new Map<string, StoreOrder>();
  const create = (uuid: string) => {
    const order: StoreOrder = { id: 203 + orders.size, revision: 1, status: 'pending', date_paid: null,
      currency: 'EUR', total: '30.00', payments: [], attempts: {} };
    orders.set(uuid, order);
    return order;
  };
  const order = create(recordId);
  const pageId = uuidv7();
  const pagePays = (status: 'completed' | 'processing') => {
    order.payments.push({ id: pageId, method_id: 'stripe', currency: 'EUR', status: 'captured', amount: '30.00' });
    order.status = status;
    order.date_paid = '2026-12-21T10:00:00';
    if (order.attempts[pageId]) {
      order.attempts[pageId].fate = 'paid';
      order.revision++;
    }
    order.revision++;
  };
  const document = ({ payments, attempts, revision: _revision, ...fields }: StoreOrder) => ({
    ...fields, date_paid_gmt: fields.date_paid, meta_data: [
      { key: '_wcpos_payments', value: { schema: 1, payments } },
      { key: '_wcpos_gateway_attempts', value: { attempts } },
    ],
  });
  const fetch = vi.fn<typeof globalThis.fetch>(async (url, init) => {
    if (init?.method === 'GET' && url === `${baseUrl}/site`) return Response.json({ wcpos_version: '2.0.11' });
    if (init?.method === 'POST') {
      const body = JSON.parse(String(init.body));
      if (url === `${baseUrl}/push/orders`) {
        if (body.baseRevision === 'none') {
          const found = orders.get(body.recordId);
          return found ? Response.json({ code: 'woo_rxdb_sync_conflict', current: document(found), currentRevision: String(found.revision) }, { status: 409 })
            : Response.json({ code: 'woo_rxdb_sync_record_not_found' }, { status: 404 });
        }
        if (body.operation === 'create') {
          const created = create(body.recordId);
          return Response.json({ document: document(created), currentRevision: String(created.revision) }, { status: 201 });
        }
      }
      const target = [...orders.values()].find(item => url === `${baseUrl}/orders/${item.id}/payments`);
      if (target) {
        if (payOnRecord) {
          payOnRecord = false;
          pagePays('completed');
        }
        if (body.revision !== String(target.revision)) {
          return Response.json({ code: 'wcpos_revision_stale', data: { currentRevision: String(target.revision) } }, { status: 409 });
        }
        const due = target.payments.reduce((balance, row) => row.status === 'captured' ? balance - Number(row.amount) : balance, Number(target.total));
        const amount = Number(body.payment.amount);
        const payment = { ...body.payment, status: due === 0 || amount > due ? 'failed' : 'captured' };
        target.payments.push(payment);
        target.revision++;
        if (due === 0) return Response.json({ code: 'wcpos_order_already_paid' }, { status: 409 });
        if (amount > due) return Response.json({ code: 'wcpos_amount_exceeds_balance' }, { status: 400 });
        if (amount === due) {
          target.status = 'completed';
          target.date_paid = '2026-12-21T10:00:00';
        }
        return Response.json({ payment, revision: String(target.revision) }, { status: 201 });
      }
    }
    throw new Error(`Unexpected request: ${init?.method} ${url}`);
  });
  const send = vi.fn<OrderOutboxOptions['transport']['send']>(async batch => {
    for (const command of batch) if (command.type === 'order.create') create(command.payload.clientOrderId);
    return { kind: 'results', results: batch.map(({ id }) => ({ id, status: 'applied' })) };
  });
  const posts = () => fetch.mock.calls.filter(([url]) => String(url).endsWith('/payments'));
  return { orders, order, pageId, pagePays, fetch, send, posts };
}

it.each([
  ['T1 a page payment between the check and the settle leaves one order and says it was paid twice (completed)', 'completed'],
  ['T1 a page payment between the check and the settle leaves one order and says it was paid twice (processing)', 'processing'],
  ["T2 a page payment between the settle's read and its record", 'during'],
  ['T3 a gateway payment under way holds the sale until it is known (paid)', 'paid'],
  ['T3 a gateway payment under way holds the sale until it is known (cancelled)', 'cancelled'],
  ['T4 a tender waits while a gateway payment is under way', 'sent'],
  ['T5 an order completed by hand is not called paid twice', 'manual'],
])('%s', async (_title, timing) => {
  const db = await createRxDatabase({ name: `twice${uuidv7().replaceAll('-', '')}`, multiInstance: false,
    storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }) });
  try {
    const collection = await addPosOrderCollection(db);
    const journal = createOrderPayStore(await addOrderPayJournalCollection(db));
    const cart = createOrderBuilder({ currency: 'EUR', taxContext: { pricesIncludeTax: false, getTaxRatePpm: () => 0 } });
    cart.addLine({ productId: 'shirt', name: 'Shirt', unitPrice: { amount: 3000, currency: 'EUR' } });
    const sale = cart.getSnapshot();
    const recordId = uuidv7();
    const link: OrderPayLink = { state: 'pushed', recordId, pushId: uuidv7(), at: new Date().toISOString(),
      currency: 'EUR', storeOrderId: '203', displayId: '203', totalMinor: 3000 };
    await journal.linkWriter.put(sale.id, { ...link, state: 'pushing' });
    await journal.linkWriter.put(sale.id, link);
    const { orders, order, pageId, pagePays, fetch, send, posts } = shop(recordId, timing === 'during');
    const wooConnector = createWooCommerceConnector();
    const context = { connectorId: wooConnector.id, baseUrl, headers: {}, fetch };
    const deps = { ...journal, context, settle: wooConnector.settleRefusedOrder! };
    const orderPay = createPushedSettler(deps);
    const till = createOrderPayPush({ ...deps, orderPay: wooConnector.orderPay!, outboxRoute: orderPay, deviceId: 'till', now: () => new Date().toISOString() });
    const outbox = createOrderOutbox({ collection, orderPay, transport: { send }, deviceId: 'till', random: () => 0.5 });
    try {
      if (timing === 'sent') {
        order.attempts[pageId] = { fate: 'sent' };
        order.revision++;
      }
      const check = await till.checkTender({ sale, online: true });
      expect(fetch.mock.calls.map(([url]) => url)).toEqual([`${baseUrl}/site`, `${baseUrl}/push/orders`]);
      if (timing === 'sent') {
        expect(check.kind).toBe('refused');
        expect(posts()).toHaveLength(0);
        expect([...orders.values()].map(item => item.id)).toEqual([203]);
        expect(send).not.toHaveBeenCalled();
        return;
      }
      expect(check).toEqual({ kind: 'clear' });
      if (timing === 'completed' || timing === 'processing') pagePays(timing);
      if (timing === 'paid' || timing === 'cancelled') {
        order.attempts[pageId] = { fate: 'sent' };
        order.revision++;
      }
      if (timing === 'manual') {
        order.status = 'completed';
        order.date_paid = '2026-12-21T10:00:00';
        order.revision++;
      }
      cart.addPayment({ method: 'cash', amountMinor: 3000 });
      const finalized = finalizeOrder(cart.getSnapshot(), { recordId });
      await collection.insert(finalized);
      const read = async () => (await collection.findOne(recordId).exec())?.toJSON();
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
      await outbox.flush();
      if (timing === 'during' || timing === 'paid' || timing === 'cancelled') {
        expect((await read())?.syncStatus).toBe('pending');
        expect(posts()).toHaveLength(timing === 'during' ? 2 : 0);
        if (timing === 'during') expect(posts().map(([, init]) => JSON.parse(String(init?.body)).revision)).toEqual(['1', '2']);
        if (timing === 'paid') pagePays('completed');
        if (timing === 'cancelled') {
          order.attempts[pageId].fate = 'cancelled';
          order.revision++;
        }
        await vi.advanceTimersByTimeAsync(1000);
      }
      const ours = { id: finalized.payments[0].id, amount: '30.00', method_id: 'pos_cash' };
      if (timing === 'cancelled') {
        expect((await read())?.syncStatus).toBe('applied');
        expect(order.payments).toMatchObject([{ ...ours, status: 'captured' }]);
      } else if (timing === 'manual') {
        expect(await read()).toMatchObject({ syncStatus: 'rejected',
          error: { code: 'store_order_changed', message: expect.not.stringContaining('paid twice') } });
        expect(order.payments).toEqual([]);
      } else {
        expect(await read()).toMatchObject({ syncStatus: 'rejected',
          error: { code: 'store_order_paid', message: expect.stringContaining('The customer has paid twice') } });
        const page = { id: pageId, amount: '30.00', status: 'captured' };
        expect(order.payments).toMatchObject(timing === 'during' ? [page, { ...ours, status: 'failed' }] : [page]);
      }
      expect(posts()).toHaveLength(timing === 'during' ? 2 : timing === 'cancelled' ? 1 : 0);
      expect(await journal.links.get(sale.id)).toBeUndefined();
      expect([...orders.values()].map(item => item.id)).toEqual([203]);
      expect(send).not.toHaveBeenCalled();
    } finally { outbox.stop(); }
  } finally { vi.useRealTimers(); await db.remove(); }
});
