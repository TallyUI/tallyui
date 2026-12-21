import { describe, expect, it, vi } from 'vitest';
import type { SettlePayment, SyncContext } from '@tallyui/core';
import { wooSettleRefusedOrder } from './settle';

const baseUrl = 'https://shop.example/wp-json/wcpos/v2';
const uuid = (n: number) => `019965af-0000-7000-8000-00000000000${n}`;
const payment: SettlePayment = { id: uuid(1), method: 'external', amountMinor: 300, methodId: 'bacs' };
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const read = (status: string, ids: string[] = []) => json(409, { code: 'woo_rxdb_sync_conflict', currentRevision: 'r1',
  current: { id: 16, currency: 'EUR', status, total: '3.00', meta_data: [{ key: '_wcpos_payments', value: { schema: 1,
    payments: ids.map(id => ({ id, currency: 'EUR', amount: status === 'completed' ? '3.00' : '1.00', status: 'captured' })) } }] } });
const success = () => [json(201, { revision: 'r2' }), read('completed', [payment.id])];
const done = { outcome: { kind: 'done', status: 'completed' }, recorded: [payment.id] };

function shop(...replies: Response[]) {
  const calls: Array<{ path: string; method?: string; body: ReturnType<typeof JSON.parse> }> = [];
  const fetch = vi.fn<typeof globalThis.fetch>(async (url, init) => {
    calls.push({ path: String(url).slice(baseUrl.length + 1), method: init?.method, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    const reply = replies.shift();
    if (!reply) throw new Error('no reply queued');
    return reply;
  });
  const context: SyncContext = { connectorId: 'woocommerce', baseUrl, headers: {}, fetch };
  return { calls, pay: (payments: SettlePayment[] = [payment]) => wooSettleRefusedOrder.pay!(context, {
    storeOrderId: '16', clientOrderId: uuid(2), attemptId: uuid(3), currency: 'EUR', payments,
  }) };
}

describe('wooSettleRefusedOrder.pay method id', () => {
  it('records a listed manual method under its own id', async () => {
    const { pay, calls } = shop(read('pending'), json(200, { methods: [{ id: 'bacs', capture: { mode: 'manual' } }] }), ...success());
    expect(await pay()).toStrictEqual(done);
    expect(calls.map(call => call.path)).toEqual(['push/orders', 'payment-methods', 'orders/16/payments', 'push/orders']);
    expect(calls[1].method).toBe('GET');
    expect(calls[2].body).toStrictEqual({ revision: 'r1', payment: { id: payment.id, method_id: 'bacs', amount: '3.00', currency: 'EUR' } });
  });

  it('records an unlisted method as pos_card or pos_cash, including on a route 404', async () => {
    for (const [method, expected, reply] of [
      ['external', 'pos_card', json(200, { methods: [{ id: 'cheque', capture: { mode: 'manual' } }] })],
      ['cash', 'pos_cash', json(404, { code: 'rest_no_route' })],
    ] as const) {
      const { pay, calls } = shop(read('pending'), reply, ...success());
      expect(await pay([{ ...payment, method }])).toStrictEqual(done);
      expect(calls[2].body.payment.method_id).toBe(expected);
    }
  });

  it('retries before any record if the methods are unknown and keeps the ids already recorded', async () => {
    const first = { id: uuid(4), method: 'cash' as const, amountMinor: 100 };
    const next = { ...first, id: uuid(5) };
    for (const reply of [json(503, {}), json(200, { methods: null })]) {
      const { pay, calls } = shop(read('pos-partial', [first.id]), reply);
      expect(await pay([first, next, { ...payment, amountMinor: 100 }])).toStrictEqual({
        outcome: { kind: 'retry', reason: 'payment_methods_unknown' }, recorded: [first.id],
      });
      expect(calls.map(call => call.path)).toEqual(['push/orders', 'payment-methods']);
    }
  });

  it('skips the methods read without a methodId or with a built-in id', async () => {
    for (const methodId of [undefined, 'pos_card', 'pos_cash']) {
      const { pay, calls } = shop(read('pending'), ...success());
      expect(await pay([{ ...payment, methodId, method: methodId === 'pos_cash' ? 'cash' : 'external' }])).toStrictEqual(done);
      expect(calls.map(call => call.path)).toEqual(['push/orders', 'orders/16/payments', 'push/orders']);
      expect(calls[1].body.payment.method_id).toBe(methodId ?? 'pos_card');
    }
  });
});
