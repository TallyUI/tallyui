import { inspect } from 'node:util';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConnectorUnauthorizedError, type OrderPayRefusal, type SyncContext } from '@tallyui/core';
import { woocommerceConnector } from './index';
import pending from './__tests__/fixtures/order-pay-hand-built/order-pending.json';
import gateways from './__tests__/fixtures/payment-methods-2.0/payment-methods.json';

const KEY = 'wc_order_TESTKEYs3cr3t';
const origin = 'https://shop.example';
const baseUrl = `${origin}/wp-json/wcpos/v2`;
const href = pending.links.payment[0].href;
const orderId = '1240';
const bacs = {
  id: 'bacs', title: 'Direct bank transfer', kind: 'bank_transfer',
  capture: { mode: 'webview', provider: null, hardware: null, modes: [] },
  capabilities: {
    amount: { partial: false }, change: false, refunds: { via: 'none', partial: false }, tips: 'none', offline: 'none', void: false,
  },
  defaults: { rounding: null, openDrawer: false },
};
const cod = {
  schema: 1, id: 'cod', title: 'Cash on delivery', kind: 'cash',
  capture: { mode: 'manual', provider: null, hardware: null, modes: [] },
  capabilities: {
    amount: { partial: false }, change: false, refunds: { via: 'none', partial: false }, tips: 'none', offline: 'none', void: false,
  },
  defaults: { rounding: null, open_drawer: false },
};

const spyOnConsole = () => (['log', 'info', 'warn', 'error', 'debug'] as const).map((name) =>
  vi.spyOn(console, name).mockImplementation(() => {}));
let spies: ReturnType<typeof spyOnConsole>;
beforeEach(() => { spies = spyOnConsole(); });
afterEach(() => {
  try {
    for (const spy of spies) {
      for (const args of spy.mock.calls) {
        expect(inspect(args, { depth: null, customInspect: false, maxStringLength: null, maxArrayLength: null })).not.toContain(KEY);
      }
    }
  } finally {
    vi.restoreAllMocks();
  }
});

type Row = Record<string, unknown>;
type Reply = () => Response | Error;
interface Store { order?: Row; base?: string; site?: Reply; orders?: Reply; methods?: Reply }

function shop({ order = {}, base = baseUrl, site, orders, methods }: Store = {}) {
  const calls: string[] = [];
  const signal = new AbortController().signal;
  const headers = { Authorization: 'Bearer t' };
  const fetch = vi.fn<typeof globalThis.fetch>(async (url, init) => {
    const request = String(url);
    calls.push(request);
    expect(init).toMatchObject({ method: 'GET', headers, signal });
    const reply = request === `${base}/site` ? (site ? site() : Response.json({ wcpos_version: '2.0.7' }))
      : request.startsWith(`${base}/orders?`) ? (orders ? orders() : Response.json([{ ...pending, ...order }]))
        : request === `${base}/payment-methods` ? (methods ? methods() : Response.json(gateways))
          : request === `${base}/stores` ? Response.json([{ currency: 'AUD' }])
            : new Error('unexpected request');
    if (reply instanceof Error) throw reply;
    return reply;
  });
  const context: SyncContext = { connectorId: 'woocommerce', baseUrl: base, headers, signal, fetch };
  return {
    calls,
    read: (id = orderId) => woocommerceConnector.orderPay!.read(context, id),
    expectNoMethods: () => expect(calls).not.toContain(`${base}/payment-methods`),
  };
}

async function refused(options: Store, reason: OrderPayRefusal, orderStatus = 'pending') {
  const store = shop(options);
  const reading = await store.read();
  expect(reading).toStrictEqual({ status: 'refused', orderId, reason, orderStatus });
  if (reason !== 'no_methods') store.expectNoMethods();
  return reading;
}

async function rejected(options: Store) {
  const store = shop(options);
  const error = await store.read().catch((cause: unknown) => cause);
  store.expectNoMethods();
  expect(error).toBeInstanceOf(Error);
  return error as Error;
}

const linksTo = (value: unknown) => ({ links: { payment: [{ href: value }] } });
const atOrigin = (value: string) => linksTo(href.replace(origin, value));
const ledger = (payments: unknown) => ({ key: '_wcpos_payments', value: { schema: 1, payments } });
const attempts = (value: unknown) => ({ key: '_wcpos_gateway_attempts', value: { attempts: value } });
const http = (status: number) => () => new Response(KEY, { status });
const unreachable = () => new TypeError('offline');
const unreadable: [string, Store, string][] = [
  ['orders HTTP 500', { orders: http(500) }, 'HTTP 500'],
  ['orders non-JSON', { orders: http(200) }, 'unreadable answer'],
  ['orders non-array', { orders: () => Response.json(pending) }, 'unreadable answer'],
  ['site HTTP 500', { site: http(500) }, 'HTTP 500'],
  ['site non-JSON', { site: http(200) }, 'unreadable answer'],
  ['site non-object', { site: () => Response.json([pending]) }, 'unreadable answer'],
  ['unreadable total', { order: { total: KEY } }, 'unreadable answer'],
  ['non-string total', { order: { total: 25 } }, 'unreadable answer'],
  ['missing currency', { order: { currency: undefined } }, 'unreadable answer'],
];

describe('WooCommerce order pay', () => {
  it.each(['pending', 'pos-open', 'failed'])('reads a %s POS order as payable with its webview methods', async (status) => {
    const store = shop({ order: { status } });
    const reading = await store.read();
    expect(reading).toMatchObject({ status: 'payable', orderId, page: { origin }, totalMinor: 2500, currency: 'AUD', methods: [bacs] });
    expect(store.calls).toEqual([
      `${baseUrl}/site`, `${baseUrl}/orders?include=1240&per_page=1`, `${baseUrl}/payment-methods`, `${baseUrl}/stores`,
    ]);
  });

  it.each<[string, Row]>([
    ['processing', { status: 'processing' }], ['completed', { status: 'completed' }],
    ['date_paid', { date_paid: '2026-12-01T10:00:00' }], ['date_paid_gmt', { date_paid_gmt: '2026-12-01T10:00:00' }],
    ['absent date_paid', { date_paid: undefined }], ['absent date_paid_gmt', { date_paid_gmt: undefined }],
  ])('refuses a paid order: %s', async (_label, order) => {
    await refused({ order }, 'paid', String(order.status ?? 'pending'));
  });

  it.each(['cancelled', 'refunded', 'on-hold', 'checkout-draft', 'unknown', 'wc-cancelled'])(
    'refuses an order the store would not take payment for: %s', async (status) => {
      await refused({ order: { status } }, 'not_payable', status.replace(/^wc-/, ''));
    });

  it('reads guest and customer orders alike', async () => {
    for (const customer_id of [0, 7]) {
      const store = shop({ order: { customer_id, status: 'wc-pending', currency: 'aud', date_paid: '', date_paid_gmt: '' } });
      expect(await store.read()).toMatchObject({ status: 'payable', currency: 'AUD' });
    }
  });

  it.each<[string, Row]>([
    ['no links', { links: undefined }], ['empty array', { links: { payment: [] } }],
    ['non-string href', linksTo(123)], ['empty href', linksTo('')], ['unparsable href', linksTo(KEY)],
  ])('refuses an order without a pay link: %s', async (_label, order) => {
    await refused({ order }, 'no_link');
  });

  it.each([
    'https://other.example', 'https://shop.example:444', 'https://pay.shop.example', 'https://www.www.shop.example',
    'https://user:pass@shop.example', 'https://user@shop.example', 'https://:pass@shop.example',
  ])('refuses a pay link off the store\'s origin: %s', async (other) => {
    await refused({ order: atOrigin(other) }, 'foreign_link');
  });

  it.each(['store-b', 'store-ab'])('refuses a pay link under another store path: %s', async (other) => {
    await refused({ base: `${origin}/store-a/wp-json/wcpos/v2`, order: atOrigin(`${origin}/${other}`) }, 'foreign_link');
  });

  it('allows a pay link under the store path', async () => {
    const store = shop({ base: `${origin}/store-a/wp-json/wcpos/v2`, order: atOrigin(`${origin}/store-a`) });
    expect(await store.read()).toMatchObject({ status: 'payable' });
  });

  it('refuses a pay link outside a store path that starts with wp-json', async () => {
    await refused({ base: `${origin}/wp-json-shop/wp-json/wcpos/v2`, order: atOrigin(`${origin}/other`) }, 'foreign_link');
  });

  it('allows a pay link under a store path that starts with wp-json', async () => {
    const store = shop({ base: `${origin}/wp-json-shop/wp-json/wcpos/v2`, order: atOrigin(`${origin}/wp-json-shop`) });
    expect(await store.read()).toMatchObject({ status: 'payable' });
  });

  it('treats one leading www. as the same store', async () => {
    const www = 'https://www.shop.example';
    expect(await shop({ order: atOrigin(www) }).read()).toMatchObject({ status: 'payable', page: { origin: www } });
    const order = { ...linksTo(''), _links: pending.links };
    expect(await shop({ order, base: baseUrl.replace(origin, www) }).read()).toMatchObject({ status: 'payable', page: { origin } });
  });

  it('refuses a pay link over plain http', async () => {
    await refused({ order: atOrigin('http://shop.example') }, 'insecure_link');
  });

  it('allows plain http only on a loopback store', async () => {
    for (const local of ['http://localhost', 'http://127.0.0.1', 'http://[::1]']) {
      const store = shop({ order: atOrigin(local), base: baseUrl.replace(origin, local) });
      expect(await store.read()).toMatchObject({ status: 'payable', page: { origin: local } });
    }
    await refused({ order: atOrigin('http://localhost'), base: baseUrl.replace(origin, 'https://localhost') }, 'foreign_link');
    expect(await shop({ base: baseUrl.replace('https:', 'http:') }).read()).toMatchObject({ status: 'payable' });
  });

  it('refuses an order the store does not have', async () => {
    for (const rows of [[], [{ ...pending, id: 1241 }]]) {
      const store = shop({ orders: () => Response.json(rows) });
      expect(await store.read()).toStrictEqual({ status: 'refused', orderId, reason: 'not_found' });
      store.expectNoMethods();
    }
  });

  it('refuses a malformed order id without a request', async () => {
    const store = shop();
    for (const id of ['', '0', '01', '-1', '1.2', 'abc', '1240&include=1', ' 1240']) {
      expect(await store.read(id)).toStrictEqual({ status: 'refused', orderId: id, reason: 'not_found' });
    }
    expect(store.calls).toEqual([]);
  });

  it.each([401, 403])('rejects 401 and 403 as ConnectorUnauthorizedError', async (status) => {
    const error = await rejected({ orders: http(status) });
    expect(error).toBeInstanceOf(ConnectorUnauthorizedError);
    expect(error).toHaveProperty('status', status);
  });

  it('rejects a refused /site read', async () => {
    const error = await rejected({ site: http(401) });
    expect(error).toBeInstanceOf(ConnectorUnauthorizedError);
    expect(error).toHaveProperty('status', 401);
  });

  it('rejects with a network error when the store is unreachable', async () => {
    for (const options of [{ orders: unreachable }, { site: unreachable }]) {
      expect(await rejected(options)).toMatchObject({ name: 'NoResponseError', code: 'network', message: 'No response from the store' });
    }
  });

  it.each(unreadable)('rejects an unreadable answer: %s', async (_label, options, message) => {
    expect((await rejected(options)).message).toBe(`connector-woocommerce: order pay read failed (${message})`);
  });

  it.each(['2.0.6', '2.0.7-beta.1', '1.10.20', undefined, 207])('refuses a store below WCPOS 2.0.7: %s', async (wcpos_version) => {
    const store = shop({ site: () => Response.json({ wcpos_version }) });
    expect(await store.read()).toStrictEqual({ status: 'refused', orderId, reason: 'unsupported' });
    store.expectNoMethods();
  });

  it.each(['manual', 'device', 'server', '404'])('refuses when no enabled method is a webview gateway: %s', async (mode) => {
    const methods = gateways.methods.map((method) => method.id === 'bacs'
      ? { ...method, capture: { ...method.capture, mode } }
      : { ...method, pos_enabled: method.pos_enabled && method.capture.mode === mode });
    await refused({ methods: mode === '404' ? http(404) : () => Response.json({ ...gateways, methods }) }, 'no_methods');
  });

  it('never offers pos_cash or pos_card', async () => {
    const methods = gateways.methods.map((method) => ['pos_cash', 'pos_card'].includes(method.id)
      ? { ...method, capture: { ...method.capture, mode: 'webview' } } : method);
    const store = shop({ methods: () => Response.json({ ...gateways, methods }) });
    expect(await store.read()).toMatchObject({ status: 'payable', methods: [bacs] });
    await refused({ methods: () => Response.json({ ...gateways, methods: methods.filter((method) => method.id !== 'bacs') }) }, 'no_methods');
  });

  it("names an enabled cod as the page's drawer method", async () => {
    const methods = [...gateways.methods, { ...cod, pos_enabled: true }];
    const store = shop({ methods: () => Response.json({ ...gateways, methods }) });
    const reading = await store.read();
    if (reading.status !== 'payable') throw new Error('expected a payable order');
    expect(reading.drawerMethodIds).toEqual(['cod']);
    expect(reading.methods).toEqual([bacs]);
  });

  it('never names pos_cash as a drawer method', async () => {
    const reading = await shop().read();
    if (reading.status !== 'payable') throw new Error('expected a payable order');
    expect(reading.drawerMethodIds).toEqual([]);
  });

  it('leaves a cod that is not enabled out of the drawer methods', async () => {
    const methods = [...gateways.methods, { ...cod, pos_enabled: false }];
    const store = shop({ methods: () => Response.json({ ...gateways, methods }) });
    const reading = await store.read();
    if (reading.status !== 'payable') throw new Error('expected a payable order');
    expect(reading.drawerMethodIds).toEqual([]);
  });

  it('refuses an order that holds a till payment', async () => {
    await refused({ order: { meta_data: [ledger([{ status: 'captured' }])] } }, 'till_payment');
  });

  it('refuses a pos-partial order even with an empty ledger', async () => {
    await refused({ order: { status: 'pos-partial', meta_data: [ledger([])] } }, 'till_payment', 'pos-partial');
  });

  it('matches a paid attempt to a captured ledger row regardless of id case', async () => {
    const meta_data = [attempts({ aTT1: { fate: 'paid', awaiting: null } }), ledger([{ id: 'Att1', status: 'captured' }])];
    await refused({ order: { meta_data } }, 'till_payment');
  });

  it.each([{}, '{}', ''])('allows empty gateway attempts stored as %j', async (value) => {
    const meta_data = [{ key: '_wcpos_gateway_attempts', value }];
    expect(await shop({ order: { meta_data } }).read()).toMatchObject({ status: 'payable' });
  });

  it.each(['settled', 'cancelled', 'superseded'])('allows a %s attempt with nothing awaiting', async (fate) => {
    const meta_data = [attempts({ attempt1: { fate, awaiting: null } }), ledger([])];
    expect(await shop({ order: { meta_data } }).read()).toMatchObject({ status: 'payable' });
  });

  it.each<[string, unknown[], string?]>([
    ['pending', [ledger([{ status: 'pending' }])]],
    ['authorized', [ledger([{ status: 'authorized' }])]],
    ['sent', [attempts({ attempt1: { fate: 'sent', awaiting: null } })]],
    ['sent and awaiting', [attempts({ attempt1: { fate: 'sent', awaiting: {} } })]],
    ['paid with an empty ledger', [attempts({ attempt1: { fate: 'paid', awaiting: null } }), ledger([])]],
    ['paid without a matching row', [attempts({ attempt1: { fate: 'paid', awaiting: null } }), ledger([{ id: 'other', status: 'captured' }])]],
    ['settled and awaiting', [attempts({ attempt1: { fate: 'settled', awaiting: {} } })]],
    ['cancelled and awaiting', [attempts({ attempt1: { fate: 'cancelled', awaiting: {} } })]],
    ['superseded and awaiting', [attempts({ attempt1: { fate: 'superseded', awaiting: {} } })]],
    ['sent in JSON', [{ key: '_wcpos_gateway_attempts', value: JSON.stringify({ attempts: { attempt1: { fate: 'sent', awaiting: null } } }) }]],
    ['pos-partial with pending payment', [ledger([{ status: 'pending' }])], 'pos-partial'],
    ['captured and pending', [ledger([{ status: 'captured' }, { status: 'pending' }])]],
  ])('refuses an order with a payment in motion: %s', async (_label, meta_data, status = 'pending') => {
    await refused({ order: { meta_data, status } }, 'payment_in_motion', status);
  });

  it.each<[string, unknown[]]>([
    ['malformed ledger', [ledger(null)]],
    ['duplicate ledgers', [ledger([]), ledger([])]],
    ['unknown status', [ledger([{ status: 'refunded' }])]],
    ['pending and unknown', [ledger([{ status: 'pending' }, { status: 'unknown' }])]],
    ['malformed payment', [ledger([null])]],
    ['missing status', [ledger([{}])]],
    ['non-string status', [ledger([{ status: 1 }])]],
    ['unreadable attempts', [ledger([{ status: 'authorized' }]), attempts([])]],
    ['unknown attempt fate', [attempts({ attempt1: { fate: 'pending', awaiting: null } })]],
    ['malformed attempts JSON', [{ key: '_wcpos_gateway_attempts', value: '{' }]],
    ['legacy attempt map', [{ key: '_wcpos_gateway_attempts', value: { a1: 'sent' } }]],
    ['legacy attempt map in JSON', [{ key: '_wcpos_gateway_attempts', value: '{"a1":"sent"}' }]],
  ])('refuses an order whose ledger it cannot read: %s', async (_label, meta_data) => {
    await refused({ order: { meta_data } }, 'ledger_unreadable');
  });

  it('reads failed and voided ledger rows as no money', async () => {
    const store = shop({ order: { meta_data: [ledger([{ status: 'failed' }, { status: 'voided' }])] } });
    expect(await store.read()).toMatchObject({ status: 'payable', totalMinor: 2500 });
  });

  it('refuses an order with nothing due', async () => {
    await refused({ order: { total: '0.00' } }, 'nothing_due');
  });

  it('refuses an order the POS did not create', async () => {
    const order = { created_via: 'checkout' };
    await refused({ order }, 'not_pos_order');
    await refused({ order: { ...order, meta_data: [{ key: '_pos', value: 1 }] } }, 'not_pos_order');
    const store = shop({ order: { ...order, meta_data: [{ key: '_pos', value: '1' }] } });
    expect(await store.read()).toMatchObject({ status: 'payable' });
  });

  it('never puts the order key in an error', async () => {
    for (const options of [
      { orders: http(401) }, { orders: http(403) }, { site: http(401) }, { site: http(403) },
      { orders: unreachable }, { site: unreachable }, ...unreadable.map(([, options]) => options),
    ]) {
      const error = await rejected(options);
      expect(error.message).not.toContain(KEY);
      expect(String(error)).not.toContain(KEY);
      expect(JSON.stringify(error)).not.toContain(KEY);
    }
  });

  it('logs nothing on a payable read', async () => {
    expect(await shop().read()).toMatchObject({ status: 'payable' });
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
  });

  it('keeps the order key out of every serialised form of the reading', async () => {
    const reading = await shop().read();
    if (reading.status !== 'payable') throw new Error('expected a payable order');
    const { page } = reading;
    expect(Object.isFrozen(page)).toBe(true);
    expect(Object.keys(page)).toEqual(['origin']);
    expect(page).toHaveProperty('toJSON', expect.any(Function));
    for (const name of ['href', 'url', 'key']) expect(page).not.toHaveProperty(name);
    expect(String(page)).toBe(`[order pay page ${origin}]`);
    expect(String(page)).not.toContain(KEY);
    expect(inspect(page)).toBe(String(page));
    expect(inspect(reading, { depth: 10 })).not.toContain(KEY);
    const json = JSON.stringify(reading);
    expect(json).not.toContain(KEY);
    expect(JSON.parse(json)).toStrictEqual({
      status: 'payable', orderId, page: { origin }, totalMinor: 2500, currency: 'AUD', methods: [bacs], drawerMethodIds: [],
    });
    function checkValues(value: unknown) {
      if (typeof value === 'string') expect(value).not.toContain(KEY);
      if (typeof value !== 'object' || value === null) return;
      for (const key of Reflect.ownKeys(value)) {
        if (Object.prototype.propertyIsEnumerable.call(value, key)) checkValues(Reflect.get(value, key));
      }
    }
    checkValues(reading);
  });

  it('a refused reading carries no link', async () => {
    for (const [other, reason] of [['https://other.example', 'foreign_link'], ['http://shop.example', 'insecure_link']] as const) {
      const reading = await refused({ order: atOrigin(other) }, reason);
      expect(Reflect.ownKeys(reading).sort()).toEqual(['orderId', 'orderStatus', 'reason', 'status']);
      expect(inspect(reading, { showHidden: true, depth: null })).not.toContain(KEY);
    }
  });

  it('withToken adds the cashier token to the link only', async () => {
    const reading = await shop({ order: linksTo(`${href}&token=legacy&wcpos_jwt=old&wcpos_jwt=older`) }).read();
    if (reading.status !== 'payable') throw new Error('expected a payable order');
    const before = JSON.stringify(reading);
    const url = new URL(reading.page.withToken('jwt-1'));
    expect(url.origin).toBe(origin);
    expect(url.pathname).toBe('/wcpos-checkout/order-pay/1240/');
    expect(url.searchParams.get('pay_for_order')).toBe('1');
    expect(url.searchParams.get('key')).toBe(KEY);
    expect(url.searchParams.has('token')).toBe(false);
    expect(url.searchParams.getAll('wcpos_jwt')).toEqual(['jwt-1']);
    expect(JSON.stringify(reading)).toBe(before);
    expect(inspect(reading, { depth: 10 })).not.toContain('jwt-1');
  });

  it('withToken refuses an empty token', async () => {
    const reading = await shop().read();
    if (reading.status !== 'payable') throw new Error('expected a payable order');
    for (const token of ['', null, undefined, 1]) {
      const call = () => reading.page.withToken(token as string);
      expect(call).toThrow(TypeError);
      expect(call).toThrow(/^order pay: token must be a non-empty string$/);
    }
  });
});
