// @vitest-environment node
// What a WCPOS store counts for a payment taken in another session than its sale's (#3664, ADR-107), through this connector's own requests.
// Measured behaviour, not a contract the plugin promises: a version joins WOO_PAYMENT_SESSION_VERSIONS only when this passes on it, with
// the rows it writes to WOO_PS_ROWS_FILE in scripts/payment-session.measured.json.
//
//   WOO_PS_ORIGIN=http://localhost:PORT WOO_PS_TOKEN_FILE=<manager token> WOO_PS_PRODUCT_ID=<untaxed 12.00 product>
//
// Makes orders, sessions and closures, so only a local proof store is accepted, with one register and no open work on it.
// One register holds one open session, so the two halves of case 3 are two sales. Two registers open at once are not measured here.
import { randomUUID } from 'node:crypto';
import { appendFile, readFile } from 'node:fs/promises';
import { beforeAll, describe, expect, it } from 'vitest';
import type { OrderCreateEnvelope } from '@tallyui/core';
import { woocommerceConnector } from '../index';
import { createWooCommandTransport } from './transport';

const env = process.env;
const origin = env.WOO_PS_ORIGIN ?? '';
const uuid = () => {
  const id = randomUUID();
  return `${id.slice(0, 14)}7${id.slice(15)}`;
};
const now = () => new Date().toISOString();
const cents = (value: unknown) => Math.round(Number(value ?? 0) * 100);
const decimal = (minor: number) => (minor / 100).toFixed(2);

describe.skipIf(!/^http:\/\/localhost:\d+$/.test(origin) || !env.WOO_PS_TOKEN_FILE || !env.WOO_PS_PRODUCT_ID)('live WCPOS payment of another session', { timeout: 120000 }, () => {
  let headers: Record<string, string> = {}, version = '', registerId = '';
  const baseUrl = `${origin}/wp-json/wcpos/v2`;
  /** A store answer; each test states the fields it reads. */
  type Json = ReturnType<typeof JSON.parse>;
  const call = async (path: string, body?: object): Promise<Json> => {
    const answer = await fetch(`${baseUrl}/${path}`, { method: body ? 'POST' : 'GET', signal: AbortSignal.timeout(20000),
      headers: { ...headers, 'X-WCPOS': '1', 'X-WCPOS-Protocol': '3', 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
    const json = await answer.json() as Json;
    if (!answer.ok) throw new Error(`${path.split('/')[0]}: ${answer.status} ${json?.code}`);
    return json;
  };
  const register = async () => {
    const listed = await call('registers');
    const rows = Array.isArray(listed) ? listed : listed.registers ?? listed.items ?? listed.data ?? [];
    return rows.find((row: Json) => row.id === registerId) ?? rows[0];
  };
  const open = async () => {
    const id = uuid();
    await call('sessions', { id, register_id: registerId, opened_at: now(), counted_float: '100.00' });
    return id;
  };
  const counting = (session: string) => call(`sessions/${session}/status`, { status: 'counting', at: now() });
  /** Sends the closing report with the till's figures and returns the store's, and how far its running total rose. */
  const report = async (session: string, tillCash: number, tillSales: number, counted = false) => {
    if (!counted) await counting(session);
    const row = await register();
    const running = cents(row.perpetual_sales_total ?? row.counters?.perpetual_sales_total);
    const body = await call('closures', { id: uuid(), session_id: session, number: Number(row.last_closure_number ?? row.counters?.last_closure_number ?? 0) + 1,
      opened_at: now(), closed_at: now(), business_day: now().slice(0, 10), software_version: 'tallyui proof', breakdowns: {}, till_expected: { cash: decimal(tillCash) },
      counted: { cash: decimal(tillCash) }, period_sales_total: decimal(tillSales), period_refunds_total: '0.00', perpetual_sales_total: decimal(running + tillSales),
      perpetual_refunds_total: '0.00', unsynced_total: '0.00', unsynced_count: 0 });
    return { expectedCash: decimal(cents(body.expected?.cash)), sales: decimal(cents(body.period_sales_total)), rise: decimal(cents(body.perpetual_sales_total) - running) };
  };
  /** A finished 12.00 sale: 5.00, then 7.00. */
  const sale = (session: string | undefined, first?: string): OrderCreateEnvelope => {
    const createdAt = now();
    return { id: uuid(), type: 'order.create', version: 14, createdAt, deviceId: 'till', attempt: 1, payload: { clientOrderId: uuid(), createdAt, currency: 'USD', pricesIncludeTax: false,
      subtotalMinor: 1200, taxMinor: 0, totalMinor: 1200, ...(session ? { sessionId: session } : {}),
      lines: [{ clientLineId: uuid(), variantId: env.WOO_PS_PRODUCT_ID!, unitPriceMinor: 1200, quantity: 1 }],
      payments: [{ clientPaymentId: uuid(), method: 'cash', methodId: 'pos_cash', amountMinor: 500, ...(first ? { sessionId: first } : {}) },
        { clientPaymentId: uuid(), method: 'cash', methodId: 'pos_cash', amountMinor: 700 }] } };
  };
  const send = async (envelope: OrderCreateEnvelope) => {
    const transport = createWooCommandTransport({ baseUrl, getHeaders: () => headers });
    expect(await transport.send([envelope])).toMatchObject({ kind: 'results', results: [{ status: 'applied' }] });
  };
  const row = async (name: string, till: object, store: object) => {
    if (env.WOO_PS_ROWS_FILE) await appendFile(env.WOO_PS_ROWS_FILE, `${JSON.stringify({ version, measured: now().slice(0, 10), case: name, till, store })}\n`);
    expect(store).toEqual(till);
  };
  const figures = ({ expectedCash, sales }: { expectedCash: string; sales: string }) => ({ expectedCash, sales });
  const five = { expectedCash: '105.00', sales: '5.00' }, seven = { expectedCash: '107.00', sales: '7.00' };

  beforeAll(async () => {
    headers = await woocommerceConnector.auth.getHeaders({ token: (await readFile(env.WOO_PS_TOKEN_FILE!, 'utf8')).trim() });
    version = String((await call('site')).wcpos_version);
    const first = await register();
    registerId = first.id;
    if (['open', 'counting'].includes(first.session?.status)) await report(first.session.id, 10000, 0, first.session.status === 'counting');
  });

  it('LPS1: case 2, finished without a session while S1 is open: S1 has the 5.00', async () => {
    const s1 = await open();
    await send(sale(undefined, s1));
    const store = await report(s1, 10500, 500);
    await row('2', { s1: five }, { s1: figures(store) });
    expect(store.rise).toBe('5.00');
  });

  for (const race of [false, true]) it(`LPS2: ${race ? 'the race, S1 is being counted' : 'case 3, S1 is open'} when the sale of S2 arrives: each session has its own payment`, async () => {
    const done = await open();
    await report(done, 10000, 0);
    const s1 = await open();
    if (race) await counting(s1);
    await send(sale(done, s1));
    const first = await report(s1, 10500, 500, race);
    const s2 = await open();
    await send(sale(s2, done));
    const second = await report(s2, 10700, 700);
    await row(race ? 'race' : '3', { s1: five, s2: seven }, { s1: figures(first), s2: figures(second) });
  });

  it('LPS3: the answer to the first attempt is lost, S1 reports, the sale comes again in the form without S1: accepted, counted once', async () => {
    const done = await open();
    await report(done, 10000, 0);
    const s1 = await open();
    const envelope = sale(done, s1);
    await send(envelope);
    const first = await report(s1, 10500, 500);
    expect(figures(first)).toEqual(five);
    const { sessionId: _first, ...payment } = envelope.payload.payments[0]!;
    await send({ ...envelope, attempt: 2, payload: { ...envelope.payload, payments: [payment, envelope.payload.payments[1]!] } });
    const after = await open();
    expect(await report(after, 10000, 0)).toEqual({ expectedCash: '100.00', sales: '0.00', rise: '0.00' });
  });

  it('LPS4: S1 reported first, so the sale goes in the form without S1: the store has all 12.00 in S2, the sum is whole', async () => {
    const s1 = await open();
    const first = await report(s1, 10500, 500);
    const s2 = await open();
    await send(sale(s2));
    const second = await report(s2, 10700, 700);
    expect([first, second]).toEqual([{ expectedCash: '100.00', sales: '0.00', rise: '0.00' }, { expectedCash: '112.00', sales: '12.00', rise: '12.00' }]);
  });
});
