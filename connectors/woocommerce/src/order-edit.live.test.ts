// @vitest-environment node
// Proof store: stock WCPOS 2.0.7 (WP 7.1.5, WC 11.3.1, HPOS off), exclusive prices, taxes on the billing address, one
// US/NY 10% rate; seeded orders listed in WOO_D4W_SEED_FILE (ADR-100 condition 1). Each case writes its calls next to it.
import { randomUUID } from 'node:crypto';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { OrderCreateEnvelope, OrderEditAddress, OrderEditSnapshot, SyncContext } from '@tallyui/core';
import { woocommerceConnector } from './index';
import { createWooCommandTransport } from './commands/transport';
import pushCustomerNote from './__tests__/fixtures/order-edit-2.0.7/push-customer-note.json';
import pushCustomer from './__tests__/fixtures/order-edit-2.0.7/push-customer.json';
import pushCustomerGuest from './__tests__/fixtures/order-edit-2.0.7/push-customer-guest.json';
import pushBilling from './__tests__/fixtures/order-edit-2.0.7/push-billing.json';
import pushShipping from './__tests__/fixtures/order-edit-2.0.7/push-shipping.json';
import pushStatusPending from './__tests__/fixtures/order-edit-2.0.7/push-status-pending.json';
import pushStatusCancelled from './__tests__/fixtures/order-edit-2.0.7/push-status-cancelled.json';

const env = process.env;
const base = env.WOO_D4W_BASE_URL ?? '';
const v1 = base.replace(/\/wcpos\/v2\/?$/, '/wcpos/v1');
const wcV3 = base.replace(/\/wcpos\/v2\/?$/, '/wc/v3');
const edit = woocommerceConnector.orderEdit!;
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- loose reads of the live store's JSON answers; shapes are asserted per case.
type Row = Record<string, any>;
type Call = { method: string; path: string; requestBody: unknown; status: number; responseBody: unknown };
type Hook = (url: string, init: RequestInit, calls: Call[]) => Promise<RequestInit | void> | RequestInit | void;

const token = async (file = env.WOO_D4W_TOKEN_FILE!) => (await readFile(file, 'utf8')).trim();
const headers = async (file?: string) => woocommerceConnector.auth.getHeaders({ token: await token(file) });
const uuid = () => {
  const id = randomUUID();
  return `${id.slice(0, 14)}7${id.slice(15)}`;
};
const parse = (text: string) => {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
};

/** Wraps globalThis.fetch; `before` runs ahead of each forwarded call and may replace its init. Never records headers. */
function recorder(before?: Hook) {
  const calls: Call[] = [];
  const fetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = String(input);
    const next = (await before?.(url, init, calls)) ?? init;
    const response = await globalThis.fetch(url, next);
    const text = await response.clone().text();
    calls.push({ method: next.method ?? 'GET', path: url.replace(/^https?:\/\/[^/]+/, ''),
      requestBody: typeof next.body === 'string' ? parse(next.body) : undefined, status: response.status, responseBody: parse(text) });
    return response;
  }) as typeof globalThis.fetch;
  return { fetch, calls };
}
const pushes = (calls: Call[]) => calls.filter((call) => call.method === 'POST' && call.path.endsWith('/push/orders'));
const isPush = (url: string, init: RequestInit) => init.method === 'POST' && url.endsWith('/push/orders');

const outDir = () => dirname(env.WOO_D4W_SEED_FILE!);
async function save(name: string, data: unknown) {
  await writeFile(join(outDir(), `${name}.json`), `${JSON.stringify(data, null, 2)}\n`);
}
const seed = () => JSON.parse(readFileSync(env.WOO_D4W_SEED_FILE!, 'utf8')) as { orders: Record<string, number>; C1: { id: number; billing: Row; shipping: Row } };
const id = (name: string) => String(seed().orders[name]);
const context = async (fetch: typeof globalThis.fetch, file?: string): Promise<SyncContext> =>
  ({ connectorId: 'woocommerce', baseUrl: base, headers: await headers(file), fetch });

async function readV1(orderId: string): Promise<Row> {
  const response = await globalThis.fetch(`${v1}/orders/${orderId}`, { headers: await headers() });
  expect(response.status).toBe(200);
  return response.json();
}
async function readV2Row(orderId: string): Promise<Row> {
  const response = await globalThis.fetch(`${base}/orders?include=${orderId}&per_page=1`, { headers: await headers() });
  expect(response.status).toBe(200);
  const rows = (await response.json()) as Row[];
  return rows.find((row) => String(row.id) === orderId)!;
}
async function notes(orderId: string): Promise<string[]> {
  const response = await globalThis.fetch(`${wcV3}/orders/${orderId}/notes`, { headers: await headers() });
  expect(response.status).toBe(200);
  return ((await response.json()) as Row[]).map((note) => String(note.note));
}
const meta = (order: Row, key: string) => (order.meta_data as Row[]).filter((entry) => entry.key === key).map((entry) => entry.value);
const posUuid = (row: Row) => meta(row, '_woocommerce_pos_uuid')[0] as string;
const pick = (address: Row, keys: string[]) => Object.fromEntries(keys.map((key) => [key, address[key] ?? '']));
const BILLING_KEYS = ['first_name', 'last_name', 'company', 'address_1', 'address_2', 'city', 'state', 'postcode', 'country', 'phone', 'email'];
const SHIPPING_KEYS = BILLING_KEYS.filter((key) => key !== 'email');
/** A Woo address as an OrderEditAddress: non-empty strings only. */
const editAddress = (raw: Row, keys: string[]): OrderEditAddress => {
  const names: Record<string, keyof OrderEditAddress> = { first_name: 'firstName', last_name: 'lastName', company: 'company', address_1: 'address1',
    address_2: 'address2', city: 'city', state: 'state', postcode: 'postcode', country: 'country', phone: 'phone', email: 'email' };
  return Object.fromEntries(keys.filter((key) => typeof raw[key] === 'string' && raw[key]).map((key) => [names[key], raw[key]])) as OrderEditAddress;
};

// The `to` values of the unit golden fixtures (__tests__/fixtures/order-edit-2.0.7/push-*.json).
const NOTE = 'Ring the bell';
const BILLING: OrderEditAddress = { firstName: 'Live', lastName: 'Test', address1: '3 Test Lane', city: 'Testville', postcode: '2000', country: 'AU', email: 'live.test@example.com' };
const SHIPPING: OrderEditAddress = { firstName: 'Live', lastName: 'Test', address1: '3 Test Lane', city: 'Testville', state: 'NSW', postcode: '2000', country: 'AU' };
const golden: Record<string, unknown> = {};

// Seed mode: O3 and O3b through the connector's order.create transport with a full pos_cash payment (WC13 T1's path).
describe.skipIf(!env.WOO_D4W_SEED_O3_OUT || !env.WOO_D4W_BASE_URL || !env.WOO_D4W_TOKEN_FILE || !env.WOO_D4W_PRODUCT_ID)('seed O3 through order.create', () => {
  it('creates O3 and O3b, paid in full', { timeout: 120000 }, async () => {
    const transport = createWooCommandTransport({ baseUrl: base, getHeaders: () => headers() });
    const made: Record<string, string> = {};
    for (const name of ['O3', 'O3b']) {
      const createdAt = new Date().toISOString();
      const envelope: OrderCreateEnvelope = { id: uuid(), type: 'order.create', version: 12, createdAt, deviceId: 'till', attempt: 1,
        payload: { clientOrderId: uuid(), createdAt, currency: 'USD', pricesIncludeTax: false, subtotalMinor: 1000, taxMinor: 100, totalMinor: 1100,
          taxAddress: 'billing',
          customer: { billing: { firstName: 'Seed', lastName: name, address1: '1 Seed St', city: 'New York', state: 'NY', postcode: '10001', country: 'US' } },
          lines: [{ clientLineId: 'product', variantId: env.WOO_D4W_PRODUCT_ID!, quantity: 1, unitPriceMinor: 1000 }],
          payments: [{ clientPaymentId: uuid(), method: 'cash', methodId: 'pos_cash', amountMinor: 1100, tenderedMinor: 1100 }],
        } };
      const result = await transport.send([envelope]);
      expect(result).toMatchObject({ kind: 'results', results: [{ status: 'applied' }] });
      if (result.kind !== 'results') return;
      made[name] = (result.results[0] as { serverRefs: { orderId: string } }).serverRefs.orderId;
    }
    await writeFile(env.WOO_D4W_SEED_O3_OUT!, `${JSON.stringify(made, null, 2)}\n`);
  });
});

describe.skipIf(!env.WOO_D4W_BASE_URL || !env.WOO_D4W_TOKEN_FILE || !env.WOO_D4W_SEED_FILE)('live stock WooCommerce POS 2.0.7 orderEdit (ADR-100)', () => {
  const T = { timeout: 120000 };

  it('L1 customerNote on O1: saved; read-back customer_note equals to', T, async () => {
    const { fetch, calls } = recorder();
    const ctx = await context(fetch);
    const snap = (await edit.read(ctx, id('O1')))!;
    const result = await edit.update(ctx, id('O1'), { field: 'customerNote', from: snap.customerNote!, to: NOTE });
    await save('L1', calls);
    expect(result.status).toBe('saved');
    expect((await readV1(id('O1'))).customer_note).toBe(NOTE);
    golden['push-customer-note'] = pushes(calls)[0]?.requestBody;
  });

  it('L2 customer on O1: C1 with billing and shipping in one push; read-back customer_id, billing and shipping; one push recorded; the order notes include WCPOS\'s customer-change note', T, async () => {
    const { C1 } = seed();
    const { fetch, calls } = recorder();
    const ctx = await context(fetch);
    const before = await readV1(id('O1'));
    const snap = (await edit.read(ctx, id('O1')))!;
    const result = await edit.update(ctx, id('O1'), { field: 'customer', from: snap.customer!, to: { id: String(C1.id), label: 'Test Live' },
      billingAddress: { from: snap.billingAddress!, to: editAddress(C1.billing, BILLING_KEYS) },
      shippingAddress: { from: snap.shippingAddress!, to: editAddress(C1.shipping, SHIPPING_KEYS) } });
    const after = await readV1(id('O1'));
    const orderNotes = await notes(id('O1'));
    const change = orderNotes.filter((note) => /Customer changed from .* via WCPOS\./.test(note));
    await save('L2', { calls, totals: { before: [before.total, before.total_tax], after: [after.total, after.total_tax] }, customerChangeNotes: change });
    expect(result.status).toBe('saved');
    expect(pushes(calls)).toHaveLength(1);
    expect(after.customer_id).toBe(C1.id);
    expect(pick(after.billing, BILLING_KEYS)).toStrictEqual(pick(C1.billing, BILLING_KEYS));
    expect(pick(after.shipping, SHIPPING_KEYS)).toStrictEqual(pick(C1.shipping, SHIPPING_KEYS));
    expect(change).toHaveLength(1);
    golden['push-customer'] = pushes(calls)[0]?.requestBody;
  });

  it('L3 customer guest on O1: customer_id 0 saved; read-back customer_id 0', T, async () => {
    const { fetch, calls } = recorder();
    const ctx = await context(fetch);
    const snap = (await edit.read(ctx, id('O1')))!;
    expect(snap.customer?.id).toBe(String(seed().C1.id));
    const result = await edit.update(ctx, id('O1'), { field: 'customer', from: snap.customer!, to: { id: null, label: 'Guest' } });
    await save('L3', calls);
    expect(result.status).toBe('saved');
    expect((await readV1(id('O1'))).customer_id).toBe(0);
    golden['push-customer-guest'] = pushes(calls)[0]?.requestBody;
  });

  it('L4 billingAddress with email on O1 (editable): saved; read-back billing incl. email', T, async () => {
    const { fetch, calls } = recorder();
    const ctx = await context(fetch);
    const before = await readV1(id('O1'));
    const snap = (await edit.read(ctx, id('O1')))!;
    const result = await edit.update(ctx, id('O1'), { field: 'billingAddress', from: snap.billingAddress!, to: BILLING });
    const after = await readV1(id('O1'));
    await save('L4', { calls, totals: { before: [before.total, before.total_tax], after: [after.total, after.total_tax] } });
    expect(result.status).toBe('saved');
    expect(pick(after.billing, BILLING_KEYS)).toStrictEqual({ ...pick({}, BILLING_KEYS), first_name: 'Live', last_name: 'Test', address_1: '3 Test Lane',
      city: 'Testville', postcode: '2000', country: 'AU', email: 'live.test@example.com' });
    golden['push-billing'] = pushes(calls)[0]?.requestBody;
  });

  it('L5 shippingAddress on O1: saved; read-back shipping; no email key sent', T, async () => {
    const { fetch, calls } = recorder();
    const ctx = await context(fetch);
    const snap = (await edit.read(ctx, id('O1')))!;
    const result = await edit.update(ctx, id('O1'), { field: 'shippingAddress', from: snap.shippingAddress!, to: SHIPPING });
    await save('L5', calls);
    expect(result.status).toBe('saved');
    const sent = (pushes(calls)[0].requestBody as Row).payload.shipping as Row;
    expect(Object.keys(sent)).not.toContain('email');
    expect(pick((await readV1(id('O1'))).shipping, SHIPPING_KEYS)).toStrictEqual({ ...pick({}, SHIPPING_KEYS), first_name: 'Live', last_name: 'Test',
      address_1: '3 Test Lane', city: 'Testville', state: 'NSW', postcode: '2000', country: 'AU' });
    golden['push-shipping'] = pushes(calls)[0]?.requestBody;
  });

  it('L6 status on O2: pending -> on-hold, then on-hold -> pending: both saved; read-back status each time', T, async () => {
    const { fetch, calls } = recorder();
    const ctx = await context(fetch);
    const first = (await edit.read(ctx, id('O2')))!;
    expect(first.status?.value).toBe('pending');
    const held = await edit.update(ctx, id('O2'), { field: 'status', from: 'pending', to: 'on-hold' });
    const mid = (await readV1(id('O2'))).status;
    const back = await edit.update(ctx, id('O2'), { field: 'status', from: 'on-hold', to: 'pending' });
    const end = (await readV1(id('O2'))).status;
    await save('L6', calls);
    expect(held.status).toBe('saved');
    expect(mid).toBe('on-hold');
    expect(back.status).toBe('saved');
    expect(end).toBe('pending');
    golden['push-status-pending'] = pushes(calls)[1]?.requestBody;
  });

  it('L8 address on O4 (completed, locked): billing saved; read-back total and total_tax unchanged (frozen path)', T, async () => {
    const { fetch, calls } = recorder();
    const ctx = await context(fetch);
    const before = await readV1(id('O4'));
    const snap = (await edit.read(ctx, id('O4')))!;
    expect(snap.readOnly?.status?.value.value).toBe('completed');
    const result = await edit.update(ctx, id('O4'), { field: 'billingAddress', from: snap.billingAddress!, to: BILLING });
    const after = await readV1(id('O4'));
    await save('L8', { calls, totals: { before: [before.total, before.total_tax], after: [after.total, after.total_tax] } });
    expect(result.status).toBe('saved');
    expect(after.billing.country).toBe('AU');
    expect([after.total, after.total_tax]).toStrictEqual([before.total, before.total_tax]);
  });

  it('L9 condition 4 on O3: read options lack cancelled; update status -> cancelled is refused order_state; zero POSTs to push/orders recorded; read-back status still on-hold and _wcpos_payments unchanged', T, async () => {
    const { fetch, calls } = recorder();
    const ctx = await context(fetch);
    const before = await readV1(id('O3'));
    expect(JSON.stringify(meta(before, '_wcpos_payments'))).toMatch(/\\?"status\\?":\\?"captured\\?"/);
    const snap = (await edit.read(ctx, id('O3')))!;
    const result = await edit.update(ctx, id('O3'), { field: 'status', from: 'on-hold', to: 'cancelled' });
    const after = await readV1(id('O3'));
    await save('L9', { calls, snapshotStatus: snap.status });
    expect(snap.status?.value).toBe('on-hold');
    expect(snap.status?.options.map((option) => option.value)).not.toContain('cancelled');
    expect(result).toStrictEqual({ status: 'refused', code: 'order_state' });
    expect(pushes(calls)).toHaveLength(0);
    expect(after.status).toBe('on-hold');
    expect(meta(after, '_wcpos_payments')).toStrictEqual(meta(before, '_wcpos_payments'));
  });

  it('L10 condition 4 control on O3b: a raw push of {status:\'cancelled\'} (bypassing the connector) is ACCEPTED by stock 2.0.7', T, async () => {
    const row = await readV2Row(id('O3b'));
    expect(row.status).toBe('on-hold');
    expect(JSON.stringify(meta(row, '_wcpos_payments'))).toMatch(/captured/);
    const { fetch, calls } = recorder();
    await fetch(`${base}/push/orders`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...await headers() },
      body: JSON.stringify({ mutationId: randomUUID(), operation: 'update', collection: 'orders', recordId: posUuid(row), baseRevision: row._rxdb_revision, payload: { status: 'cancelled' } }) });
    const after = await readV1(id('O3b'));
    await save('L10', { calls, readBack: { status: after.status, _wcpos_payments: meta(after, '_wcpos_payments') } });
    expect(calls[0].status).toBe(200);
    expect(after.status).toBe('cancelled');
  });

  it('L11 non-pushable status on O5: read gives status readOnly; a raw push of {status:\'processing\'} on O1b answers 422 wcpos_status_not_pushable, and the connector maps that answer to order_state', T, async () => {
    const { fetch, calls } = recorder();
    const ctx = await context(fetch);
    const o5 = (await edit.read(ctx, id('O5')))!;
    expect(o5.status).toBeUndefined();
    expect(o5.readOnly?.status).toMatchObject({ value: { value: 'processing' }, reason: 'Not editable from processing' });
    const row = await readV2Row(id('O1b'));
    await fetch(`${base}/push/orders`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...await headers() },
      body: JSON.stringify({ mutationId: randomUUID(), operation: 'update', collection: 'orders', recordId: posUuid(row), baseRevision: row._rxdb_revision, payload: { status: 'processing' } }) });
    const raw = calls[calls.length - 1];
    // The connector path: a valid change (on-hold -> pending) whose push the recorder rewrites to `processing`.
    const rewriting = recorder((url, init) => {
      if (!isPush(url, init)) return;
      const body = JSON.parse(String(init.body));
      return { ...init, body: JSON.stringify({ ...body, payload: { status: 'processing' } }) };
    });
    const mapped = await edit.update(await context(rewriting.fetch), id('O1b'), { field: 'status', from: 'on-hold', to: 'pending' });
    const after = await readV1(id('O1b'));
    await save('L11', { calls, o5ReadOnly: o5.readOnly, rewritten: rewriting.calls, mapped, o1bStatusAfter: after.status });
    expect(raw.status).toBe(422);
    expect((raw.responseBody as Row).code).toBe('wcpos_status_not_pushable');
    expect(pushes(rewriting.calls)).toHaveLength(1);
    expect(pushes(rewriting.calls)[0].status).toBe(422);
    expect(mapped).toMatchObject({ status: 'refused', code: 'order_state' });
    expect(after.status).toBe('on-hold');
  });

  it('L12 pos-open on O6: status readOnly \'Open on a till\'', T, async () => {
    const { fetch, calls } = recorder();
    const snap = (await edit.read(await context(fetch), id('O6')))!;
    await save('L12', { calls, readOnly: snap.readOnly });
    expect(snap.status).toBeUndefined();
    expect(snap.readOnly?.status).toMatchObject({ value: { value: 'pos-open' }, reason: 'Open on a till' });
  });

  it('L13 409 narrowed, retried: update customerNote on a fresh on-hold order (O7) while shipping moves out of band', T, async () => {
    const plain = await context(globalThis.fetch);
    let outOfBand: unknown;
    const { fetch, calls } = recorder(async (url, init, seen) => {
      if (!isPush(url, init) || pushes(seen).length > 0 || outOfBand) return;
      const fresh = (await edit.read(plain, id('O7')))!;
      outOfBand = await edit.update(plain, id('O7'), { field: 'shippingAddress', from: fresh.shippingAddress!, to: SHIPPING });
    });
    const ctx = await context(fetch);
    const snap = (await edit.read(ctx, id('O7')))!;
    const result = await edit.update(ctx, id('O7'), { field: 'customerNote', from: snap.customerNote!, to: 'L13 till note' });
    const after = await readV1(id('O7'));
    await save('L13', { calls, outOfBand });
    expect(outOfBand).toMatchObject({ status: 'saved' });
    const sent = pushes(calls);
    expect(sent).toHaveLength(2);
    expect(sent[0].status).toBe(409);
    expect((sent[0].responseBody as Row).code).toBe('woo_rxdb_sync_conflict');
    const [first, second] = sent.map((call) => call.requestBody as Row);
    expect(second.baseRevision).toBe((sent[0].responseBody as Row).currentRevision);
    expect(second.mutationId).not.toBe(first.mutationId);
    expect(result.status).toBe('saved');
    expect(after.customer_note).toBe('L13 till note');
    expect(after.shipping.address_1).toBe('3 Test Lane');
  });

  it('L14 409 on the edited field: no retry (O7b)', T, async () => {
    const plain = await context(globalThis.fetch);
    let outOfBand: unknown;
    const { fetch, calls } = recorder(async (url, init, seen) => {
      if (!isPush(url, init) || pushes(seen).length > 0 || outOfBand) return;
      const fresh = (await edit.read(plain, id('O7b')))!;
      outOfBand = await edit.update(plain, id('O7b'), { field: 'customerNote', from: fresh.customerNote!, to: 'L14 out-of-band note' });
    });
    const ctx = await context(fetch);
    const snap = (await edit.read(ctx, id('O7b')))!;
    const result = await edit.update(ctx, id('O7b'), { field: 'customerNote', from: snap.customerNote!, to: 'L14 till note' });
    const after = await readV1(id('O7b'));
    await save('L14', { calls, outOfBand, result });
    expect(outOfBand).toMatchObject({ status: 'saved' });
    expect(pushes(calls)).toHaveLength(1);
    expect(pushes(calls)[0].status).toBe(409);
    expect(result.status).toBe('conflict');
    expect((result as { snapshot: OrderEditSnapshot }).snapshot.customerNote).toBe('L14 out-of-band note');
    expect(after.customer_note).toBe('L14 out-of-band note');
  });

  it('L15 409 on status -> cancelled with a capture landing (O10): refused order_state, one POST', T, async () => {
    const plain = await context(globalThis.fetch);
    let capture: Call | undefined;
    const { fetch, calls } = recorder(async (url, init, seen) => {
      if (!isPush(url, init) || pushes(seen).length > 0 || capture) return;
      const row = await readV2Row(id('O10'));
      const side = recorder();
      // The ledger `record` body of commands/money-body.ts, a partial cash capture (1.00 of 11.00), at the read revision.
      await side.fetch(`${base}/orders/${id('O10')}/payments`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...plain.headers },
        body: JSON.stringify({ payment: { id: uuid(), method_id: 'pos_cash', amount: '1.00', currency: 'USD', tendered: '1.00' }, revision: row._rxdb_revision }) });
      capture = side.calls[0];
    });
    const ctx = await context(fetch);
    const snap = (await edit.read(ctx, id('O10')))!;
    expect(snap.status?.options.map((option) => option.value)).toContain('cancelled');
    const result = await edit.update(ctx, id('O10'), { field: 'status', from: 'on-hold', to: 'cancelled' });
    const after = await readV1(id('O10'));
    await save('L15', { calls, capture, result, readBack: { status: after.status, _wcpos_payments: meta(after, '_wcpos_payments') } });
    expect(capture?.status).toBeGreaterThanOrEqual(200);
    expect(capture?.status).toBeLessThan(300);
    expect(pushes(calls)).toHaveLength(1);
    expect(pushes(calls)[0].status).toBe(409);
    expect(result).toStrictEqual({ status: 'refused', code: 'order_state' });
    expect(after.status).toBe('on-hold');
  });

  it('L19 in motion on O8: read options lack cancelled, unavailable cancelled has reason \'Payment in progress. Finish or cancel it first.\'; update status -> cancelled refused order_state; zero POSTs', T, async () => {
    const { fetch, calls } = recorder();
    const ctx = await context(fetch);
    const snap = (await edit.read(ctx, id('O8')))!;
    const result = await edit.update(ctx, id('O8'), { field: 'status', from: 'on-hold', to: 'cancelled' });
    await save('L19', { calls, snapshotStatus: snap.status, result });
    expect(snap.status?.options.map((option) => option.value)).not.toContain('cancelled');
    expect(snap.status?.unavailable).toContainEqual({ value: 'cancelled', label: 'Cancelled', reason: 'Payment in progress. Finish or cancel it first.' });
    expect(result).toStrictEqual({ status: 'refused', code: 'order_state' });
    expect(pushes(calls)).toHaveLength(0);
    expect((await readV1(id('O8'))).status).toBe('on-hold');
  });

  it('L20 completed sale on O9: read options are on-hold and cancelled only; unavailable pending has reason \'Reopen the sale on the till\'', T, async () => {
    const { fetch, calls } = recorder();
    const snap = (await edit.read(await context(fetch), id('O9')))!;
    await save('L20', { calls, snapshotStatus: snap.status });
    expect(snap.status?.options.map((option) => option.value)).toStrictEqual(['on-hold', 'cancelled']);
    expect(snap.status?.unavailable).toStrictEqual([{ value: 'pending', label: 'Pending payment', reason: 'Reopen the sale on the till' }]);
  });

  it('L16 bad billing email on O4 (locked): refused invalid', T, async () => {
    const { fetch, calls } = recorder();
    const ctx = await context(fetch);
    const snap = (await edit.read(ctx, id('O4')))!;
    const result = await edit.update(ctx, id('O4'), { field: 'billingAddress', from: snap.billingAddress!, to: { ...BILLING, email: 'not-an-email' } });
    await save('L16', { calls, result });
    expect(pushes(calls)).toHaveLength(1);
    expect(pushes(calls)[0].status).toBe(400);
    expect((pushes(calls)[0].responseBody as Row).code).toBe('rest_invalid_param');
    expect(result).toMatchObject({ status: 'refused', code: 'invalid' });
  });

  it('L17 not found: read of a non-existent order id returns null; update returns refused not_found', T, async () => {
    const { fetch, calls } = recorder();
    const ctx = await context(fetch);
    const missing = '987654';
    const snap = await edit.read(ctx, missing);
    const result = await edit.update(ctx, missing, { field: 'customerNote', from: '', to: 'x' });
    await save('L17', { calls, snap, result });
    expect(snap).toBeNull();
    expect(result).toStrictEqual({ status: 'refused', code: 'not_found' });
    expect(pushes(calls)).toHaveLength(0);
  });

  it('L18 forbidden: a subscriber (no edit_shop_orders) token on the push answers 403, mapped to forbidden', T, async () => {
    const subscriberFile = env.WOO_D4W_TOKEN_FILE!.replace(/\.token$/, '-subscriber.token');
    expect(existsSync(subscriberFile)).toBe(true);
    const subscriber = await headers(subscriberFile);
    // The subscriber's own read, recorded as evidence of what such a user can see.
    const own = recorder();
    const ownRead = await edit.read(await context(own.fetch, subscriberFile), id('O1b')).then((value) => ({ value }), (error: Error) => ({ error: error.message }));
    // The admin reads (the till's read is fine); the recorder sends the push with the subscriber's credentials.
    const { fetch, calls } = recorder((url, init) => (isPush(url, init) ? { ...init, headers: { ...(init.headers as Record<string, string>), ...subscriber } } : undefined));
    const ctx = await context(fetch);
    const snap = (await edit.read(ctx, id('O1b')))!;
    const result = await edit.update(ctx, id('O1b'), { field: 'customerNote', from: snap.customerNote!, to: 'L18 subscriber note' });
    await save('L18', { ownRead: { calls: own.calls, result: ownRead }, calls, result });
    expect(pushes(calls)).toHaveLength(1);
    expect(pushes(calls)[0].status).toBe(403);
    expect(result).toMatchObject({ status: 'refused', code: 'forbidden' });
    expect((await readV1(id('O1b'))).customer_note).toBe(snap.customerNote);
  });

  it('L7 status on O1: on-hold -> cancelled with no money: offered in read options; saved; read-back cancelled', T, async () => {
    const { fetch, calls } = recorder();
    const ctx = await context(fetch);
    const snap = (await edit.read(ctx, id('O1')))!;
    expect(snap.status?.value).toBe('on-hold');
    expect(snap.status?.options.map((option) => option.value)).toContain('cancelled');
    const result = await edit.update(ctx, id('O1'), { field: 'status', from: 'on-hold', to: 'cancelled' });
    await save('L7', { calls, snapshotStatus: snap.status });
    expect(result.status).toBe('saved');
    expect((await readV1(id('O1'))).status).toBe('cancelled');
    golden['push-status-cancelled'] = pushes(calls)[0]?.requestBody;
  });

  it('G1 each saved row\'s request body matches the unit golden fixture', T, async () => {
    const fixtures: Record<string, Row> = { 'push-customer-note': pushCustomerNote, 'push-customer': pushCustomer, 'push-customer-guest': pushCustomerGuest,
      'push-billing': pushBilling, 'push-shipping': pushShipping, 'push-status-pending': pushStatusPending, 'push-status-cancelled': pushStatusCancelled };
    await mkdir(join(outDir(), 'golden'), { recursive: true });
    const diffs: Record<string, unknown> = {};
    for (const [name, want] of Object.entries(fixtures)) {
      const got = golden[name] as Row | undefined;
      await save(`golden/${name}`, got ?? null);
      if (!got) {
        diffs[name] = 'not captured';
        continue;
      }
      // Placeholders: the ids and revision differ per call; C1's user id is the seed's, not the fixture's 8.
      const placed = { ...got, mutationId: want.mutationId, recordId: want.recordId, baseRevision: want.baseRevision,
        ...(name === 'push-customer' ? { payload: { ...got.payload, customer_id: want.payload.customer_id } } : {}) };
      if (JSON.stringify(placed) !== JSON.stringify(want)) diffs[name] = { got: placed, want };
    }
    await save('golden/diff', diffs);
    expect(diffs).toStrictEqual({});
  });
});
