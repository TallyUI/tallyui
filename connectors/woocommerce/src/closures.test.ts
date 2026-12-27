import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConnectorUnauthorizedError, type StoreClosure, type SyncContext } from '@tallyui/core';
import { wooClosures } from './closures';
import { createWooCommerceConnector, woocommerceConnector } from './index';

const baseUrl = 'https://closures.test/wp-json/wcpos/v2';
const context: SyncContext = {
  connectorId: 'woocommerce', baseUrl, headers: { Authorization: 'Bearer closures-token', 'X-WCPOS': '1' },
};
const closureId = '7a1c0f3e-1111-4c3d-9e2f-0000000000c1';
const registerId = '0b6f8e2a-1111-4c3d-9e2f-000000000001';
const correctionId = '5d2e9b10-2222-4c3d-9e2f-0000000000f1';

type Sent = { method: string; path: string; body?: unknown };
let sent: Sent[];
let store: Record<string, unknown>;
let routes: Record<string, () => Response>;
const fetchMock = vi.fn<typeof fetch>();
let base = baseUrl;
const ctx = () => ({ ...context, baseUrl: base, fetch: fetchMock });
/** The reads of a register's reports for its running totals (#3335) and their answer, apart from `sent` and `routes`. */
let pages: string[];
let reportPage: (query: URLSearchParams) => Response;

const fullRow = () => ({
  id: closureId, register_id: registerId, session_id: '9c3d4e5f-3333-4c3d-9e2f-000000000051', store_id: 2, number: 12,
  printed_number: 12, opened_at_gmt: '2026-11-20 08:00:00', business_day: '2026-11-20', closed_at_gmt: '2026-11-20 17:05:30',
  opened_by: 3, closed_by: 3, approved_by: null, reason: 'end_of_day',
  expected: { cash: '150.0000', card: '-2.5000' }, till_expected: { cash: '150.0000', card: '-2.5000' },
  counted: { cash: '149.0000', card: '0.0000' }, variance: { cash: '-1.0000', card: '2.5000' },
  period_sales_total: '300.0000', period_refunds_total: '12.5000', perpetual_sales_total: '9000.0000', perpetual_refunds_total: '400.0000',
  unsynced_count: 1, unsynced_total: '4.2500', printed_at_gmt: null, breakdowns: {}, findings: [], print_count: 1,
  last_printed_at_gmt: '2026-11-20 17:06:00', corrections_count: 1,
});
const fullClosure: StoreClosure = {
  id: closureId, number: 12, registerId, sessionId: '9c3d4e5f-3333-4c3d-9e2f-000000000051', storeId: '2', reason: 'end_of_day',
  businessDay: '2026-11-20', openedAt: '2026-11-20T08:00:00Z', closedAt: '2026-11-20T17:05:30Z', printCount: 1,
  closedBy: { id: '3' },
  lastPrintedAt: '2026-11-20T17:06:00Z',
  expected: { cash: 15000, card: -250 }, tillExpected: { cash: 15000, card: -250 }, counted: { cash: 14900, card: 0 },
  variance: { cash: -100, card: 250 },
  periodSalesTotalMinor: 30000, periodRefundsTotalMinor: 1250, perpetualSalesTotalMinor: 900000, perpetualRefundsTotalMinor: 40000,
  unsyncedCount: 1, unsyncedTotalMinor: 425, correctionsCount: 1,
};
// The keys visible() removes for a cashier without view_woocommerce_pos_reports (Closures_Controller.php:109-121).
const blind = (row: Record<string, unknown>) => {
  for (const key of ['expected', 'till_expected', 'variance', 'period_sales_total', 'period_refunds_total', 'perpetual_sales_total',
    'perpetual_refunds_total', 'breakdowns', 'findings']) delete row[key];
  return row;
};
const refusal = (status: number, code: string) => () => Response.json({ code, message: 'The closure request could not be completed.', data: { status } }, { status });

beforeEach(() => {
  sent = [];
  pages = [];
  base = baseUrl;
  store = { id: 2, currency: 'usd' };
  routes = {};
  // Reports 1 to 12, all in the till's currency.
  reportPage = () => Response.json(Array.from({ length: 12 }, (_, index) => ({ number: 12 - index, breakdowns: { currency: store.currency } })));
  fetchMock.mockReset().mockImplementation(async (input, init) => {
    const url = new URL(String(input));
    const path = `${url.pathname.slice(new URL(baseUrl).pathname.length + 1)}${url.search}`;
    const method = init?.method ?? 'GET';
    if (url.search.includes('_fields=number,breakdowns.currency')) {
      pages.push(path);
      return reportPage(url.searchParams);
    }
    sent.push({ method, path, ...(typeof init?.body === 'string' ? { body: JSON.parse(init.body) } : {}) });
    if (path === 'stores') return routes['GET stores'] ? routes['GET stores']() : Response.json([store]);
    const answer = routes[`${method} ${url.pathname.slice(new URL(baseUrl).pathname.length + 1)}`];
    if (!answer) throw new Error(`Unexpected request: ${method} ${url}`);
    return answer();
  });
});

afterEach(() => { vi.restoreAllMocks(); });

const closureRequests = () => sent.filter((request) => request.path !== 'stores');

describe('wooClosures', () => {
  it('C0: both connector forms carry wooClosures', () => {
    expect(createWooCommerceConnector().closures).toBe(wooClosures);
    expect(woocommerceConnector.closures).toBe(wooClosures);
  });

  describe('C1 list', () => {
    it('maps a USD row with every field exactly', async () => {
      routes['GET closures'] = () => Response.json([fullRow()]);
      const page = await wooClosures.list(ctx());
      expect(page).toEqual({ items: [fullClosure], hasMore: false });
      expect(page.items[0]).not.toHaveProperty('printedAt');
      expect(sent).toEqual([{ method: 'GET', path: 'closures?per_page=50' }, { method: 'GET', path: 'stores' }]);
    });

    it('P1: reads printed_at_gmt as a UTC instant', async () => {
      routes['GET closures'] = () => Response.json([{ ...fullRow(), printed_at_gmt: '2026-11-20 17:06:00' }]);
      expect((await wooClosures.list(ctx())).items[0].printedAt).toBe('2026-11-20T17:06:00Z');
    });

    it('sends the given filters and per_page', async () => {
      routes['GET closures'] = () => Response.json([]);
      await wooClosures.list(ctx(), { registerId, after: '2026-11-01', before: '2026-11-20', page: 3, perPage: 20 });
      const query = new URLSearchParams(closureRequests()[0].path.split('?')[1]);
      expect(Object.fromEntries(query)).toEqual({ register_id: registerId, after: '2026-11-01', before: '2026-11-20', page: '3', per_page: '20' });
      expect(fetchMock.mock.calls[0][1]).toEqual({ method: 'GET', headers: context.headers, signal: undefined });
    });

    it('sends per_page=50 by default and caps it at 100', async () => {
      routes['GET closures'] = () => Response.json([]);
      await wooClosures.list(ctx());
      await wooClosures.list(ctx(), { perPage: 500 });
      expect(closureRequests().map((request) => request.path)).toEqual(['closures?per_page=50', 'closures?per_page=100']);
    });

    it('has more only when the page came back full', async () => {
      routes['GET closures'] = () => Response.json([fullRow(), fullRow()]);
      expect((await wooClosures.list(ctx(), { perPage: 2 })).hasMore).toBe(true);
      routes['GET closures'] = () => Response.json([fullRow()]);
      expect((await wooClosures.list(ctx(), { perPage: 2 })).hasMore).toBe(false);
    });

    it('reads amounts with the store currency digits (JPY has none)', async () => {
      store.currency = 'jpy';
      routes['GET closures'] = () => Response.json([{ ...fullRow(), expected: { cash: '1500.0000' } }]);
      expect((await wooClosures.list(ctx())).items[0].expected).toEqual({ cash: 1500 });
    });

    it('returns an empty page when the store has no closures route (404)', async () => {
      routes['GET closures'] = refusal(404, 'rest_no_route');
      expect(await wooClosures.list(ctx())).toEqual({ items: [], hasMore: false });
    });

    it('R1: a 404 needs no stores answer', async () => {
      routes['GET closures'] = refusal(404, 'rest_no_route');
      routes['GET stores'] = () => new Response(null, { status: 500 });
      expect(await wooClosures.list(ctx())).toEqual({ items: [], hasMore: false });
      expect(sent).toEqual([{ method: 'GET', path: 'closures?per_page=50' }]);
    });
  });

  describe('C2 blind', () => {
    it('leaves the withheld figures absent, never 0', async () => {
      routes['GET closures'] = () => Response.json([blind(fullRow())]);
      const [closure] = (await wooClosures.list(ctx())).items;
      for (const field of ['expected', 'tillExpected', 'variance', 'periodSalesTotalMinor', 'periodRefundsTotalMinor',
        'perpetualSalesTotalMinor', 'perpetualRefundsTotalMinor']) expect(field in closure, field).toBe(false);
      expect(closure.counted).toEqual({ cash: 14900, card: 0 });
    });

    it('has no counted for a store_switch row without one', async () => {
      const row: Record<string, unknown> = { ...blind(fullRow()), reason: 'store_switch' };
      delete row.counted;
      routes['GET closures'] = () => Response.json([row]);
      const [closure] = (await wooClosures.list(ctx())).items;
      expect('counted' in closure).toBe(false);
      expect(closure.reason).toBe('store_switch');
    });
  });

  describe('C3 get', () => {
    const corrections = [
      { id: 41, type: 'late_sale', actor: { id: 3, name: 'Pat' }, approver: null, reason: '', created_at: '2026-11-20T18:00:00Z',
        figures: { expected_delta: { cash: '12.5000' }, sales_delta: '12.5000', refunds_delta: '0.0000' } },
      { id: 42, type: 'late_refund', actor: { id: 3, name: 'Pat' }, approver: null, reason: '', created_at: '2026-11-20T18:10:00Z',
        figures: { expected_delta: { cash: '0.0000' }, refunds_delta: '0.0000' } },
      { id: 43, type: 'late_movement', actor: { id: 3, name: 'Pat' }, approver: null, reason: 'Float top-up', created_at: '2026-11-20T18:20:00Z',
        figures: { cash_delta: '-2.5000' } },
      { id: 44, type: 'recount', actor: { id: 3, name: 'Pat' }, approver: { id: 7, name: 'Sam' }, reason: 'Found a note',
        created_at: '2026-11-20T18:30:00Z', figures: { counted: { cash: '150.0000', card: '0.0000' }, variance: { cash: '0.0000', card: '2.5000' } } },
    ];

    it('maps the closure with its four corrections', async () => {
      routes[`GET closures/${closureId}`] = () => Response.json({ ...fullRow(), corrections_count: undefined, corrections });
      const closure = await wooClosures.get(ctx(), closureId);
      expect(closure?.corrections).toEqual([
        { id: 41, type: 'late_sale', actor: { id: '3', name: 'Pat' }, approver: null, reason: '', created_at: '2026-11-20T18:00:00Z',
          figures: { expected_delta: { cash: 1250 }, sales_delta: 1250, refunds_delta: 0 } },
        { id: 42, type: 'late_refund', actor: { id: '3', name: 'Pat' }, approver: null, reason: '', created_at: '2026-11-20T18:10:00Z',
          figures: { expected_delta: { cash: 0 }, refunds_delta: 0 } },
        { id: 43, type: 'late_movement', actor: { id: '3', name: 'Pat' }, approver: null, reason: 'Float top-up', created_at: '2026-11-20T18:20:00Z',
          figures: { cash_delta: -250 } },
        { id: 44, type: 'recount', actor: { id: '3', name: 'Pat' }, approver: { id: '7', name: 'Sam' }, reason: 'Found a note',
          created_at: '2026-11-20T18:30:00Z', figures: { counted: { cash: 15000, card: 0 }, variance: { cash: 0, card: 250 } } },
      ]);
      expect(closure?.corrections?.[0].actor.id).toBe('3');
      expect(typeof closure?.corrections?.[0].id).toBe('number');
      expect(closure?.corrections?.[1].figures).not.toHaveProperty('sales_delta');
      expect(closureRequests()).toEqual([{ method: 'GET', path: `closures/${closureId}` }]);
    });

    it('returns null for a 404', async () => {
      routes[`GET closures/${closureId}`] = refusal(404, 'wcpos_closure_not_found');
      expect(await wooClosures.get(ctx(), closureId)).toBeNull();
    });

    it('R2: a 404 needs no stores answer', async () => {
      routes[`GET closures/${closureId}`] = refusal(404, 'wcpos_closure_not_found');
      routes['GET stores'] = () => new Response(null, { status: 500 });
      expect(await wooClosures.get(ctx(), closureId)).toBeNull();
      expect(sent).toEqual([{ method: 'GET', path: `closures/${closureId}` }]);
    });

    it('rejects with ConnectorUnauthorizedError for a 403', async () => {
      routes[`GET closures/${closureId}`] = refusal(403, 'rest_forbidden');
      await expect(wooClosures.get(ctx(), closureId)).rejects.toBeInstanceOf(ConnectorUnauthorizedError);
    });

    it('rejects a bad amount', async () => {
      routes[`GET closures/${closureId}`] = () => Response.json({ ...fullRow(), unsynced_total: 'lots' });
      await expect(wooClosures.get(ctx(), closureId)).rejects.toThrow('WooCommerce closures: bad amount unsynced_total');
    });
  });

  describe('C4 last', () => {
    it('sends register_id and maps the row', async () => {
      routes['GET closures/last'] = () => Response.json(fullRow());
      expect(await wooClosures.last(ctx(), registerId)).toEqual(fullClosure);
      expect(closureRequests()).toEqual([{ method: 'GET', path: `closures/last?register_id=${registerId}` }]);
    });

    it('returns null for a 200 null body', async () => {
      routes['GET closures/last'] = () => Response.json(null);
      expect(await wooClosures.last(ctx(), registerId)).toBeNull();
    });

    it('R2: a 404 needs no stores answer', async () => {
      routes['GET closures/last'] = refusal(404, 'rest_no_route');
      routes['GET stores'] = () => new Response(null, { status: 500 });
      expect(await wooClosures.last(ctx(), registerId)).toBeNull();
      expect(sent).toEqual([{ method: 'GET', path: `closures/last?register_id=${registerId}` }]);
    });
  });

  describe('C5 recount', () => {
    const input = { correctionId, counted: { cash: 15000, card: 2000 }, reason: 'Found a note' };
    const approval = { username: 'manager-sam', password: 'hunter2-secret' };
    const recountPath = `POST closures/${closureId}/recount`;
    beforeEach(() => { routes[`GET closures/${closureId}`] = () => Response.json(fullRow()); });

    it('posts the recount, then reads the closure back', async () => {
      routes[recountPath] = () => Response.json({ id: 44, type: 'recount' }, { status: 201 });
      routes[`GET closures/${closureId}`] = () => Response.json(fullRow());
      expect(await wooClosures.recount(ctx(), closureId, input)).toEqual({ closure: fullClosure });
      expect(closureRequests()).toEqual([
        { method: 'GET', path: `closures/${closureId}` },
        { method: 'POST', path: `closures/${closureId}/recount`, body: { id: correctionId, counted: { cash: '150.00', card: '20.00' }, reason: 'Found a note' } },
        { method: 'GET', path: `closures/${closureId}` },
      ]);
      expect(fetchMock.mock.calls[2][1]?.headers).toEqual({ 'Content-Type': 'application/json', ...context.headers });
      expect(sent.filter((request) => request.path === 'stores')).toHaveLength(1);
    });

    it('carries the approval when given', async () => {
      routes[recountPath] = () => Response.json({ id: 44 });
      routes[`GET closures/${closureId}`] = () => Response.json(fullRow());
      await wooClosures.recount(ctx(), closureId, { ...input, approval });
      expect(closureRequests()[1].body).toEqual({ id: correctionId, counted: { cash: '150.00', card: '20.00' }, reason: 'Found a note', approval });
    });

    it.each([
      ['without cash', { card: 2000 }],
      ['with a negative value', { cash: -1 }],
      ['with a fractional value', { cash: 1.5 }],
      ['with a bad tender key', { cash: 0, 'gift card': 100 }],
    ])('rejects a counted %s and sends nothing', async (_name, counted) => {
      await expect(wooClosures.recount(ctx(), closureId, { ...input, counted })).rejects.toThrow('WooCommerce closure recount: invalid counted');
      expect(sent).toEqual([]);
    });

    it('maps rest_forbidden with no approval to approval_required', async () => {
      routes[recountPath] = refusal(403, 'rest_forbidden');
      expect(await wooClosures.recount(ctx(), closureId, input)).toEqual({ refused: 'approval_required' });
    });

    it.each([
      ['wcpos_recount_approval_invalid', 'approval_invalid'],
      ['wcpos_recount_approval_forbidden', 'approval_forbidden'],
    ])('maps %s to %s', async (code, refused) => {
      routes[recountPath] = refusal(403, code);
      expect(await wooClosures.recount(ctx(), closureId, { ...input, approval })).toEqual({ refused });
    });

    it.each([
      ['with an approval', true],
      ['without one', false],
    ] as const)('maps 429 wcpos_approval_locked to approval_locked %s', async (_name, withApproval) => {
      routes[recountPath] = refusal(429, 'wcpos_approval_locked');
      expect(await wooClosures.recount(ctx(), closureId, withApproval ? { ...input, approval } : input)).toEqual({ refused: 'approval_locked' });
      expect(closureRequests()).toHaveLength(2);
    });

    it('maps 400 rest_invalid_param to invalid', async () => {
      routes[recountPath] = refusal(400, 'rest_invalid_param');
      expect(await wooClosures.recount(ctx(), closureId, input)).toEqual({ refused: 'invalid' });
    });

    it.each([
      [429, 'rest_cookie_invalid_nonce'],
      [400, 'wcpos_other'],
    ] as const)('still throws for a 429 or 400 with any other code', async (status, code) => {
      routes[recountPath] = refusal(status, code);
      await expect(wooClosures.recount(ctx(), closureId, input)).rejects.toThrow(`WooCommerce closure recount: HTTP ${status} ${code}`);
    });

    it('maps a 404 to not_found', async () => {
      routes[recountPath] = refusal(404, 'wcpos_closure_not_found');
      expect(await wooClosures.recount(ctx(), closureId, input)).toEqual({ refused: 'not_found' });
    });

    it('resolves {} when the recount stands but the closure read is forbidden', async () => {
      routes[recountPath] = () => Response.json({ id: 44 }, { status: 201 });
      routes[`GET closures/${closureId}`] = refusal(403, 'rest_forbidden');
      const result = await wooClosures.recount(ctx(), closureId, input);
      expect(result).toEqual({});
      expect('closure' in result).toBe(false);
    });

    it('A2: rejects rest_forbidden with an approval as unauthorized, without the password', async () => {
      routes[recountPath] = refusal(403, 'rest_forbidden');
      const error = await wooClosures.recount(ctx(), closureId, { ...input, approval }).catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(ConnectorUnauthorizedError);
      expect(error).toMatchObject({ status: 403 });
      expect((error as Error).message).not.toContain(approval.password);
    });

    it('rejects a 500 without the approver credentials anywhere', async () => {
      const spies = [vi.spyOn(console, 'log'), vi.spyOn(console, 'warn'), vi.spyOn(console, 'error')];
      routes[recountPath] = refusal(500, 'wcpos_closure_write_failed');
      const error = await wooClosures.recount(ctx(), closureId, { ...input, approval }).catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(Error);
      expect((error as Error).message).toBe('WooCommerce closure recount: HTTP 500 wcpos_closure_write_failed');
      const seen = [String(error), JSON.stringify(error), ...spies.flatMap((spy) => spy.mock.calls.map((call) => JSON.stringify(call)))].join('\n');
      expect(seen).not.toContain(approval.username);
      expect(seen).not.toContain(approval.password);
    });
  });

  describe('C6 markPrinted', () => {
    const printPath = `POST closures/${closureId}/print`;

    it('posts the print and maps the closure', async () => {
      routes[printPath] = () => Response.json({ ...fullRow(), print_count: 2 });
      const closure = await wooClosures.markPrinted(ctx(), closureId);
      expect(closure).toEqual({ ...fullClosure, printCount: 2 });
      expect(closureRequests()).toEqual([{ method: 'POST', path: `closures/${closureId}/print`, body: {} }]);
      expect(sent.map((request) => request.path)).toEqual(['stores', `closures/${closureId}/print`]);
    });

    it('maps rest_forbidden to forbidden', async () => {
      routes[printPath] = refusal(403, 'rest_forbidden');
      expect(await wooClosures.markPrinted(ctx(), closureId)).toEqual({ refused: 'forbidden' });
    });

    it('maps a 404 to not_found', async () => {
      routes[printPath] = refusal(404, 'wcpos_closure_not_found');
      expect(await wooClosures.markPrinted(ctx(), closureId)).toEqual({ refused: 'not_found' });
    });

    it('R3: a print sends no POST when stores fails', async () => {
      routes[printPath] = () => Response.json(fullRow());
      routes['GET stores'] = () => new Response(null, { status: 500 });
      await expect(wooClosures.markPrinted(ctx(), closureId)).rejects.toThrow('WooCommerce stores: HTTP 500');
      expect(sent).toEqual([{ method: 'GET', path: 'stores' }]);
    });
  });

  describe('C6 closer', () => {
    const namedRow = { ...fullRow(), closed_by: 7, breakdowns: { labels: { closed_by_name: 'Aroha' } } };

    it('lists the closer by id and display name', async () => {
      routes['GET closures'] = () => Response.json([namedRow]);
      expect((await wooClosures.list(ctx())).items[0].closedBy).toStrictEqual({ id: '7', name: 'Aroha' });
    });

    it('lists just the closer id on a blind row', async () => {
      routes['GET closures'] = () => Response.json([blind({ ...namedRow })]);
      expect((await wooClosures.list(ctx())).items[0].closedBy).toStrictEqual({ id: '7' });
    });

    it('lists just the closer id when the display name is empty', async () => {
      routes['GET closures'] = () => Response.json([{ ...namedRow, breakdowns: { labels: { closed_by_name: '' } } }]);
      expect((await wooClosures.list(ctx())).items[0].closedBy).toStrictEqual({ id: '7' });
    });

    it.each([null, 0])('omits the closer when closed_by is %s even with a name', async (id) => {
      routes['GET closures'] = () => Response.json([{ ...namedRow, closed_by: id }]);
      expect((await wooClosures.list(ctx())).items[0]).not.toHaveProperty('closedBy');
    });

    it('gets the same closer by id and display name', async () => {
      routes[`GET closures/${closureId}`] = () => Response.json(namedRow);
      expect((await wooClosures.get(ctx(), closureId))?.closedBy).toStrictEqual({ id: '7', name: 'Aroha' });
    });
  });

  describe('C7 opening float', () => {
    const both = { counted: '100.0000', expected: '90.0000', variance: '10.0000' };
    const bothRow = { ...fullRow(), breakdowns: { opening_float: both } };

    it.each([
      ['both halves without variance', both, { counted: 10000, expected: 9000 }],
      ['counted only', { counted: '100' }, { counted: 10000 }],
      ['expected only', { expected: '50' }, { expected: 5000 }],
      ['a counted zero', { counted: '0', expected: '20' }, { counted: 0, expected: 2000 }],
      ['expected with a null count', { counted: null, expected: '70' }, { expected: 7000 }],
      ['expected with a malformed count', { counted: 'abc', expected: '90.0000' }, { expected: 9000 }],
    ] as const)('lists %s', async (_name, float, expected) => {
      const row = { ...fullRow(), breakdowns: { opening_float: float } };
      routes['GET closures'] = () => Response.json([row]);
      expect((await wooClosures.list(ctx())).items[0].openingFloat).toStrictEqual(expected);
    });

    it('lists a JPY count in yen', async () => {
      store = { id: 2, currency: 'jpy' };
      const row = { ...fullRow(), breakdowns: { opening_float: { counted: '1500.0000' } } };
      routes['GET closures'] = () => Response.json([row]);
      expect((await wooClosures.list(ctx())).items[0].openingFloat).toStrictEqual({ counted: 1500 });
    });

    it.each([
      ['empty breakdowns', fullRow()],
      ['a blind row', blind({ ...bothRow })],
      ['a PHP empty array', { ...fullRow(), breakdowns: { opening_float: [] } }],
    ] as const)('omits the opening float for %s', async (_name, row) => {
      routes['GET closures'] = () => Response.json([row]);
      expect((await wooClosures.list(ctx())).items[0]).not.toHaveProperty('openingFloat');
    });

    it('omits two malformed halves but still reads the counted tenders', async () => {
      const row = { ...fullRow(), breakdowns: { opening_float: { counted: 'abc', expected: 100 } } };
      routes['GET closures'] = () => Response.json([row]);
      const closure = (await wooClosures.list(ctx())).items[0];
      expect(closure).not.toHaveProperty('openingFloat');
      expect(closure.counted).toStrictEqual({ cash: 14900, card: 0 });
    });

    it('gets the same opening float', async () => {
      routes[`GET closures/${closureId}`] = () => Response.json(bothRow);
      expect((await wooClosures.get(ctx(), closureId))?.openingFloat).toStrictEqual({ counted: 10000, expected: 9000 });
    });
  });

  describe('C8 count note', () => {
    it('lists and gets the same count note', async () => {
      const row = { ...fullRow(), breakdowns: { variance_note: 'Till short' } };
      routes['GET closures'] = () => Response.json([row]);
      routes[`GET closures/${closureId}`] = () => Response.json(row);
      expect((await wooClosures.list(ctx())).items[0].countNote).toBe('Till short');
      expect((await wooClosures.get(ctx(), closureId))?.countNote).toBe('Till short');
    });

    it.each([
      ['empty breakdowns', { ...fullRow(), breakdowns: {} }],
      ['a blank note', { ...fullRow(), breakdowns: { variance_note: '   ' } }],
      ['a non-string note', { ...fullRow(), breakdowns: { variance_note: 5 } }],
      ['a blind row', blind({ ...fullRow(), breakdowns: { variance_note: 'x' } })],
    ] as const)('omits the count note for %s', async (_name, row) => {
      routes['GET closures'] = () => Response.json([row]);
      expect((await wooClosures.list(ctx())).items[0]).not.toHaveProperty('countNote');
    });

    it('cleans the count note before listing it', async () => {
      const row = { ...fullRow(), breakdowns: { variance_note: '  a\u0000b  ' } };
      routes['GET closures'] = () => Response.json([row]);
      expect((await wooClosures.list(ctx())).items[0].countNote).toBe('ab');
    });
  });

  describe('each report against its own store (#3335)', () => {
    const correction = { id: 44, type: 'recount', actor: { id: 3, name: 'Pat' }, approver: null, reason: 'Found a note', created_at: '2026-11-20T18:30:00Z',
      figures: { expected_delta: { cash: '1.0000' }, counted: { cash: '150.0000' }, variance: { cash: '-1.0000' },
        cash_delta: '-2.5000', sales_delta: '1.0000', refunds_delta: '0.0000' } };
    // A report as v2.0.11 writes it (Closure_Store.php:757), with every money field filled.
    const row = (currency: string | undefined, extra: Record<string, unknown> = {}): Record<string, unknown> => ({ ...fullRow(), corrections: [correction],
      breakdowns: { ...(currency ? { currency } : {}), opening_float: { counted: '100.0000', expected: '90.0000' }, variance_note: 'Till short',
        labels: { closed_by_name: 'Pat' } }, ...extra });
    const whole: StoreClosure = { ...fullClosure, closedBy: { id: '3', name: 'Pat' }, countNote: 'Till short', openingFloat: { counted: 10000, expected: 9000 },
      corrections: [{ id: 44, type: 'recount', actor: { id: '3', name: 'Pat' }, approver: null, reason: 'Found a note', created_at: '2026-11-20T18:30:00Z',
        figures: { expected_delta: { cash: 100 }, counted: { cash: 15000 }, variance: { cash: -100 }, cash_delta: -250, sales_delta: 100, refunds_delta: 0 } }] };
    const moneyKeys = ['expected', 'tillExpected', 'counted', 'variance', 'openingFloat', 'periodSalesTotalMinor', 'periodRefundsTotalMinor',
      'perpetualSalesTotalMinor', 'perpetualRefundsTotalMinor', 'unsyncedTotalMinor'] as const;
    const withoutMoney = (currencyMismatch: 'other' | 'unknown'): StoreClosure => {
      const rest: StoreClosure = { ...whole, currencyMismatch, corrections: [{ ...whole.corrections![0], figures: {} }] };
      for (const key of moneyKeys) delete rest[key];
      return rest;
    };
    const usd = { id: 1, currency: 'USD' }, usdToo = { id: 2, currency: 'USD' }, jpy = { id: 2, currency: 'JPY' };
    const stores = (...list: unknown[]) => { routes['GET stores'] = () => Response.json(list); };
    const defaultStore = (answer: () => Response) => { routes['GET stores/0'] = answer; };
    const missing = () => refusal(404, 'woocommerce_pos_store_not_found')();
    const reads: Array<[string, (answer: unknown) => Promise<StoreClosure | null>]> = [
      ['list', async (answer) => { routes['GET closures'] = () => Response.json([answer]); return (await wooClosures.list(ctx())).items[0]; }],
      ['get', (answer) => { routes[`GET closures/${closureId}`] = () => Response.json(answer); return wooClosures.get(ctx(), closureId); }],
      ['last', (answer) => { routes['GET closures/last'] = () => Response.json(answer); return wooClosures.last(ctx(), registerId); }],
    ];

    describe.each(reads)('%s', (_name, report) => {
      it.each(['JPY', 'kwd'])('S7: a report written in %s has no money on a USD till and keeps the rest', async (currency) => {
        stores(usd, usdToo);
        const closure = await report(row(currency));
        expect(closure).toStrictEqual(withoutMoney('other'));
        for (const key of moneyKeys) expect(closure).not.toHaveProperty(key);
      });

      it("S7: a report written in the till's currency is whole though its store is deleted", async () => {
        stores(usd, jpy);
        expect(await report(row('usd', { store_id: 9 }))).toStrictEqual({ ...whole, storeId: '9' });
        expect(sent.map(({ path }) => path)).not.toContain('stores/0');
      });

      it("S7: a report written in another currency has no money though its store now has the till's", async () => {
        stores(usd);
        expect(await report(row('JPY', { store_id: 1 }))).toStrictEqual({ ...withoutMoney('other'), storeId: '1' });
      });

      const noMoney = (closure: StoreClosure | null) => {
        expect(closure?.currencyMismatch).toBe('unknown');
        for (const key of moneyKeys) expect(closure).not.toHaveProperty(key);
      };

      it('S8: a blind row is unknown on a list with several currencies', async () => {
        stores(usd, jpy);
        const closure = await report(blind(row(undefined)));
        noMoney(closure);
        expect(closure?.corrections).toStrictEqual([{ ...whole.corrections![0], figures: {} }]);
      });

      it('S8: an old row without a currency is unknown on a list with several currencies', async () => {
        stores(usd, jpy);
        expect(await report(row(undefined, { store_id: 1 }))).toStrictEqual({ ...withoutMoney('unknown'), storeId: '1' });
      });

      it('S8: an old row of a deleted store is unknown', async () => {
        stores(usd);
        expect(await report(row(undefined, { store_id: 9 }))).toStrictEqual({ ...withoutMoney('unknown'), storeId: '9' });
        expect(sent.map(({ path }) => path)).not.toContain('stores/0');
      });

      it('S8: an old row without a store is unknown when the default store answers 404', async () => {
        stores(usd);
        defaultStore(missing);
        noMoney(await report(row(undefined, { store_id: null })));
      });

      it('S8: a blind row on a one-currency list keeps what the store sent, and 0.0000 is 0', async () => {
        stores(usd, usdToo);
        const closure = await report(blind(row(undefined, { counted: { cash: '149.0000', card: '0.0000' }, unsynced_total: '0.0000' })));
        expect(closure).not.toHaveProperty('currencyMismatch');
        expect(closure).not.toHaveProperty('expected');
        expect(closure).toMatchObject({ counted: { cash: 14900, card: 0 }, unsyncedTotalMinor: 0 });
      });

      it('S8: an old row of a default store in another currency than the listed stores has no money', async () => {
        stores(usd);
        defaultStore(() => Response.json({ id: 0, currency: 'EUR' }));
        const closure = await report(row(undefined, { store_id: null }));
        expect(closure?.currencyMismatch).toBe('other');
        for (const key of moneyKeys) expect(closure).not.toHaveProperty(key);
      });
    });

    it.each([['JPY', 1500], ['KWD', 1500000]])('S7: a %s till reads its own four-decimal strings', async (currency, minor) => {
      stores({ id: 2, currency }, usd);
      const closure = await reads[0][1](row(currency, { corrections: [], breakdowns: { currency },
        expected: { cash: '1500.0000' }, till_expected: { cash: '1500.0000' }, counted: { cash: '0.0000' }, variance: { cash: '-1500.0000' },
        period_refunds_total: '12.0000', unsynced_total: '4.0000' }));
      expect(closure).toMatchObject({ expected: { cash: minor }, counted: { cash: 0 }, variance: { cash: -minor } });
    });

    it('S8: a list asks the default store once for all its rows', async () => {
      stores(usd);
      defaultStore(() => Response.json({ id: 0, currency: 'usd' }));
      const old = row(undefined, { store_id: null });
      routes['GET closures'] = () => Response.json([old, old]);
      expect((await wooClosures.list(ctx())).items.map((closure) => closure.expected)).toStrictEqual([whole.expected, whole.expected]);
      expect(sent.map(({ path }) => path)).toStrictEqual(['closures?per_page=50', 'stores', 'stores/0']);
    });

    describe('recount', () => {
      const input = { correctionId, counted: { cash: 15000, card: 2000 }, reason: 'Found a note' };
      const recount = (answer: () => Response) => {
        routes[`GET closures/${closureId}`] = answer;
        routes[`POST closures/${closureId}/recount`] = () => Response.json({ id: 44 }, { status: 201 });
        return wooClosures.recount(ctx(), closureId, input);
      };
      const posts = () => sent.filter(({ method }) => method === 'POST');

      it("S9: a report in the till's currency is read, posted to and read again", async () => {
        stores(usd, jpy);
        expect(await recount(() => Response.json(row('USD')))).toStrictEqual({ closure: whole });
        expect(sent).toStrictEqual([
          { method: 'GET', path: `closures/${closureId}` }, { method: 'GET', path: 'stores' },
          { method: 'POST', path: `closures/${closureId}/recount`, body: { id: correctionId, counted: { cash: '150.00', card: '20.00' }, reason: 'Found a note' } },
          { method: 'GET', path: `closures/${closureId}` },
        ]);
      });

      it.each<[string, () => Record<string, unknown>, unknown[], RegExp]>([
        ['another currency', () => row('JPY'), [usd, jpy], /is not the till's/],
        ['a blind row, several currencies', () => blind(row(undefined)), [usd, jpy], /cannot be told/],
        ['an old row, several currencies', () => row(undefined, { store_id: 1 }), [usd, jpy], /cannot be told/],
        ['a deleted store', () => row(undefined, { store_id: 9 }), [usd], /cannot be told/],
        ['no store and no default store', () => row(undefined, { store_id: null }), [usd], /cannot be told/],
      ])('S9: %s sends nothing and throws', async (_name, answer, list, message) => {
        stores(...list);
        defaultStore(missing);
        await expect(recount(() => Response.json(answer()))).rejects.toThrow(message);
        expect(posts()).toStrictEqual([]);
      });

      it('S9: a 404 on the first read is not_found and sends nothing', async () => {
        expect(await recount(refusal(404, 'wcpos_closure_not_found'))).toStrictEqual({ refused: 'not_found' });
        expect(sent).toStrictEqual([{ method: 'GET', path: `closures/${closureId}` }]);
      });

      it('S9: a user who may not read reports posts on a one-currency list only', async () => {
        stores(usd, usdToo);
        expect(await recount(refusal(403, 'rest_forbidden'))).toStrictEqual({});
        expect(posts()).toHaveLength(1);
        sent = [];
        stores(usd, jpy);
        await expect(recount(refusal(403, 'rest_forbidden'))).rejects.toThrow(/cannot be told/);
        expect(posts()).toStrictEqual([]);
      });

      it.each([401, 500])('S9: a %i on the first read is thrown and nothing is sent', async (status) => {
        await expect(recount(() => new Response(null, { status }))).rejects.toThrow(`WooCommerce closures: HTTP ${status}`);
        expect(posts()).toStrictEqual([]);
      });

      it('S9: failing stores send nothing', async () => {
        routes['GET stores'] = () => new Response(null, { status: 500 });
        await expect(recount(() => Response.json(row('USD')))).rejects.toThrow('WooCommerce stores: HTTP 500');
        expect(posts()).toStrictEqual([]);
      });
    });

    it('S10: a print whose default store read fails resolves without money, after one POST', async () => {
      stores(usd);
      defaultStore(() => new Response(null, { status: 500 }));
      routes[`POST closures/${closureId}/print`] = () => Response.json(blind(row(undefined, { store_id: null, print_count: 2 })));
      const closure = await wooClosures.markPrinted(ctx(), closureId);
      expect(closure).toMatchObject({ id: closureId, printCount: 2, currencyMismatch: 'unknown' });
      for (const key of moneyKeys) expect(closure).not.toHaveProperty(key);
      expect(sent).toStrictEqual([{ method: 'GET', path: 'stores' }, { method: 'POST', path: `closures/${closureId}/print`, body: {} },
        { method: 'GET', path: 'stores/0' }]);
    });

    describe('running totals against every report of the register', () => {
      // What a site proved is kept, so each test has its own.
      let sites = 0;
      let served: Record<string, unknown[]>, answers: Record<number, () => Response>;
      const site = () => { base = `https://reports-${++sites}.test/wp-json/wcpos/v2`; pages = []; };
      const second = '0b6f8e2a-2222-4c3d-9e2f-000000000002';
      beforeEach(() => {
        site();
        served = {};
        answers = {};
        stores(usd, usdToo);
        reportPage = (query) => {
          const page = Number(query.get('page'));
          return answers[page]?.() ?? Response.json(served[query.get('register_id')!].slice((page - 1) * 100, page * 100));
        };
      });
      /** Reports `from` to `to`, newest first, as the page read gives them. */
      const wrote = (from: number, to: number, currency?: string) =>
        Array.from({ length: to - from + 1 }, (_, index) => ({ number: to - index, breakdowns: currency ? { currency } : {} }));
      const report = (number: number, extra: Record<string, unknown> = {}) => row('USD', { number, ...extra });
      /** 'given', or why the running totals are left out. The report's own money is there in both cases. */
      const says = (closure: StoreClosure | null | { refused: string }) => {
        const { perpetualSalesTotalMinor: sales, perpetualRefundsTotalMinor: refunds, runningTotalsMismatch: why, ...rest } = closure as StoreClosure;
        const { perpetualSalesTotalMinor: _sales, perpetualRefundsTotalMinor: _refunds, ...own } = whole;
        expect(rest).toStrictEqual({ ...own, number: rest.number, registerId: rest.registerId, storeId: rest.storeId });
        expect([sales, refunds]).toStrictEqual(why ? [undefined, undefined] : [900000, 40000]);
        return why ?? 'given';
      };
      const list = async (...rows: unknown[]) => {
        routes['GET closures'] = () => Response.json(rows);
        return (await wooClosures.list(ctx())).items.map(says);
      };
      const asked = (page: number, id = registerId) => `closures?register_id=${id}&_fields=number,breakdowns.currency&per_page=100&page=${page}`;
      const input = { correctionId, counted: { cash: 15000 }, reason: 'x' };

      it.each(reads)('F3: three reports in one currency give the totals in %s', async (_name, read) => {
        served[registerId] = wrote(1, 3, 'usd');
        expect(says(await read(report(3)))).toBe('given');
        expect(pages).toStrictEqual([asked(1)]);
      });

      it('F3: a list of three rows makes one extra request', async () => {
        served[registerId] = wrote(1, 3, 'USD');
        expect(await list(report(3), report(2), report(1))).toStrictEqual(['given', 'given', 'given']);
        expect(pages).toStrictEqual([asked(1)]);
      });

      it.each<(typeof reads)[number]>([...reads,
        ['recount', async (answer) => {
          routes[`GET closures/${closureId}`] = () => Response.json(answer);
          routes[`POST closures/${closureId}/recount`] = () => Response.json({ id: 44 }, { status: 201 });
          return (await wooClosures.recount(ctx(), closureId, input) as { closure: StoreClosure }).closure;
        }],
        ['markPrinted', async (answer) => {
          routes[`POST closures/${closureId}/print`] = () => Response.json(answer);
          return await wooClosures.markPrinted(ctx(), closureId) as StoreClosure;
        }],
      ])('F4: nine yen reports and a tenth in dollars: %s gives no running totals', async (_name, read) => {
        served[registerId] = [...wrote(10, 10, 'USD'), ...wrote(1, 9, 'JPY')];
        const closure = await read(report(10, { perpetual_sales_total: '132.0000' }));
        expect(says(closure)).toBe('other');
        expect(closure).toMatchObject({ periodSalesTotalMinor: 30000, periodRefundsTotalMinor: 1250 });
        expect(pages).toStrictEqual([asked(1)]);
      });

      it('F5: a report after it in another currency leaves a total, one at or before it does not', async () => {
        served[registerId] = [...wrote(5, 5, 'USD'), ...wrote(4, 4, 'JPY'), ...wrote(1, 3, 'USD')];
        expect(await list(report(5), report(3))).toStrictEqual(['other', 'given']);
        expect(says(await reads[1][1](row(undefined, { number: 4 })))).toBe('other');
        expect(pages).toStrictEqual([asked(1)]);
      });

      it('F5: a number the store gives in two currencies is in another one', async () => {
        served[registerId] = [...wrote(2, 2, 'USD'), ...wrote(2, 2, 'JPY'), ...wrote(1, 1, 'USD')];
        expect(await list(report(2), report(1))).toStrictEqual(['other', 'given']);
      });

      it.each<[string, () => Response, string?]>([
        ['a missing number', () => Response.json([...wrote(3, 3, 'USD'), ...wrote(1, 1, 'USD')]), 'missing_report'],
        ['a report without a currency', () => Response.json([...wrote(3, 3, 'USD'), { number: 2, breakdowns: [] }, ...wrote(1, 1, 'USD')])],
        ['a row without a number', () => Response.json([...wrote(3, 3, 'USD'), null, ...wrote(1, 2, 'USD')])],
        ['a 500', () => new Response(null, { status: 500 })], ['a 403', () => new Response(null, { status: 403 })],
        ['no connection', () => { throw new TypeError('Failed to fetch'); }],
        ['not JSON', () => new Response('<html>')], ['not a list', () => Response.json({})],
      ])('F6: %s gives no totals, and is asked again at the next call', async (_name, answer, why = 'unknown') => {
        served[registerId] = wrote(1, 3, 'USD');
        answers = { 1: answer };
        expect(await list(report(3))).toStrictEqual([why]);
        answers = {};
        expect(await list(report(3))).toStrictEqual(['given']);
        expect(pages).toStrictEqual([asked(1), asked(1)]);
      });

      it('F7: 150 reports are read on two pages; a second page that fails is unknown, but what the first proved counts', async () => {
        served[registerId] = wrote(1, 150, 'USD');
        answers = { 2: () => new Response(null, { status: 500 }) };
        expect(await list(report(150))).toStrictEqual(['unknown']);
        answers = {};
        expect(await list(report(150))).toStrictEqual(['given']);
        expect(pages).toStrictEqual([asked(1), asked(2), asked(1), asked(2)]);
        site();
        served[registerId] = [...wrote(121, 150, 'USD'), ...wrote(120, 120, 'JPY'), ...wrote(1, 119, 'USD')];
        answers = { 2: () => new Response(null, { status: 500 }) };
        expect(await list(report(150), report(119))).toStrictEqual(['other', 'unknown']);
      });

      it('F8: 1,000 reports are given; with 1,001 the limit of ten pages is the reason, unless a report it read is', async () => {
        const ten = Array.from({ length: 10 }, (_, index) => asked(index + 1));
        served[registerId] = wrote(1, 1000, 'USD');
        expect(await list(report(1000))).toStrictEqual(['given']);
        expect(pages).toStrictEqual(ten);
        // The first 1,000 are proven, so one page tells the next.
        served[registerId] = wrote(1, 1001, 'USD');
        pages = [];
        expect(await list(report(1001))).toStrictEqual(['given']);
        expect(pages).toStrictEqual([asked(1)]);
        site();
        expect(await list(report(1001))).toStrictEqual(['too_many']);
        expect(pages).toStrictEqual(ten);
        // Not remembered: asked again.
        expect(await list(report(1001))).toStrictEqual(['too_many']);
        expect(pages).toStrictEqual([...ten, ...ten]);
        for (const [currency, why] of [['JPY', 'other'], [undefined, 'unknown']] as const) {
          site();
          served[registerId] = [...wrote(1000, 1001, 'USD'), ...wrote(999, 999, currency), ...wrote(1, 998, 'USD')];
          expect(await list(report(1001))).toStrictEqual([why]);
        }
        expect(pages).toStrictEqual(ten);
        // Below the one without a currency only the limit is in the way.
        expect(await list(report(1000), report(998))).toStrictEqual(['unknown', 'too_many']);
      });

      it('F9: what was proven is not asked again, and a new report asks one page', async () => {
        served[registerId] = wrote(1, 3, 'USD');
        expect(await list(report(3), report(2))).toStrictEqual(['given', 'given']);
        expect(await list(report(3), report(1))).toStrictEqual(['given', 'given']);
        expect(pages).toStrictEqual([asked(1)]);
        served[registerId] = [...wrote(4, 4, 'JPY'), ...wrote(1, 3, 'USD')];
        expect(says(await reads[1][1](row(undefined, { number: 4 })))).toBe('other');
        expect(pages).toStrictEqual([asked(1), asked(1)]);
        expect(await list(report(5), report(3))).toStrictEqual(['other', 'given']);
        expect(pages).toHaveLength(2);
      });

      it('F9: another register, site or till currency does not use it', async () => {
        const euro = { id: 2, currency: 'EUR' };
        served = { [registerId]: wrote(1, 3, 'USD'), [second]: wrote(1, 3, 'JPY') };
        const other = report(3, { register_id: second });
        expect(await list(report(3), other)).toStrictEqual(['given', 'other']);
        expect(pages).toStrictEqual([asked(1), asked(1, second)]);
        stores(euro);
        expect(await list(row(undefined, { number: 3 }))).toStrictEqual(['other']);
        stores(usd, usdToo);
        expect(await list(report(3), other)).toStrictEqual(['given', 'other']);
        expect(pages).toHaveLength(3);
        site();
        served = { [registerId]: wrote(2, 3, 'USD'), [second]: wrote(1, 3, 'USD') };
        expect(await list(report(3), other)).toStrictEqual(['missing_report', 'given']);
      });

      it('F19: a missing number above the proven reports does not read the proven pages again', async () => {
        served[registerId] = wrote(1, 150, 'USD');
        expect(await list(report(150))).toStrictEqual(['given']);
        expect(pages).toStrictEqual([asked(1), asked(2)]);
        pages = [];
        served[registerId] = [...wrote(152, 152, 'USD'), ...wrote(1, 150, 'USD')];
        expect(await list(report(152), report(150))).toStrictEqual(['missing_report', 'given']);
        expect(pages).toStrictEqual([asked(1)]);
      });

      it('G1, G9: a skipped number is the reason, at a second look that stops early too, until the number is given', async () => {
        served[registerId] = [...wrote(3, 3, 'USD'), ...wrote(1, 1, 'USD')];
        expect(await list(report(3))).toStrictEqual(['missing_report']);
        expect(await list(report(3))).toStrictEqual(['missing_report']);
        served[registerId] = wrote(1, 3, 'USD');
        expect(await list(report(3))).toStrictEqual(['given']);
        expect(pages).toStrictEqual([asked(1), asked(1), asked(1)]);
        // A full page that ends at the proven reports: the second look reads no further.
        site();
        served[registerId] = [...wrote(52, 151, 'USD'), ...wrote(1, 50, 'USD')];
        expect(await list(report(151), report(50))).toStrictEqual(['missing_report', 'given']);
        served[registerId] = [...wrote(52, 150, 'USD'), ...wrote(1, 50, 'USD')];
        expect(await list(report(150))).toStrictEqual(['missing_report']);
        expect(pages).toStrictEqual([asked(1), asked(2), asked(1)]);
      });

      it('G2: the first reports missing from the list are the reason', async () => {
        served[registerId] = wrote(3, 5, 'USD');
        expect(await list(report(5))).toStrictEqual(['missing_report']);
      });

      it('G3, G4: the first number below a report that is not in the currency of the till decides', async () => {
        served[registerId] = [...wrote(4, 4), ...wrote(3, 3, 'USD'), ...wrote(1, 1, 'USD')];
        expect(await list(report(4), report(3))).toStrictEqual(['unknown', 'missing_report']);
        site();
        served[registerId] = [...wrote(4, 4, 'USD'), ...wrote(2, 2), ...wrote(1, 1, 'USD')];
        expect(await list(report(4), report(2))).toStrictEqual(['missing_report', 'unknown']);
      });

      it('G5: a report in another currency below a missing one is the reason', async () => {
        served[registerId] = [...wrote(4, 4, 'USD'), ...wrote(2, 2, 'JPY'), ...wrote(1, 1, 'USD')];
        expect(await list(report(4))).toStrictEqual(['other']);
      });

      it('G6: a page that fails hides only the numbers below the last one read', async () => {
        answers = { 2: () => new Response(null, { status: 500 }) };
        served[registerId] = [...wrote(121, 150, 'USD'), ...wrote(1, 119, 'USD')];
        expect(await list(report(150), report(40))).toStrictEqual(['missing_report', 'unknown']);
        site();
        served[registerId] = [...wrote(21, 150, 'USD'), ...wrote(1, 19, 'USD')];
        expect(await list(report(150))).toStrictEqual(['unknown']);
      });

      it('G7: a missing number is the reason before the limit of ten pages, but not one the limit hides', async () => {
        served[registerId] = [...wrote(1401, 1500, 'USD'), ...wrote(1, 1399, 'USD')];
        expect(await list(report(1500))).toStrictEqual(['missing_report']);
        site();
        served[registerId] = [...wrote(101, 1500, 'USD'), ...wrote(1, 99, 'USD')];
        expect(await list(report(1500))).toStrictEqual(['too_many']);
        // The last report the limit lets through still counts as read.
        site();
        served[registerId] = [...wrote(502, 1500, 'USD'), ...wrote(501, 501), ...wrote(1, 500, 'USD')];
        expect(await list(report(1500))).toStrictEqual(['unknown']);
      });

      it('G8: a report that is not in the list itself is unknown', async () => {
        served[registerId] = [...wrote(4, 4, 'USD'), ...wrote(1, 2, 'USD')];
        expect(await list(report(5), report(3))).toStrictEqual(['unknown', 'unknown']);
      });

      it('G10: a number given with and without a currency is unknown where a total is left out, and leaves none out', async () => {
        for (const twice of [[...wrote(2, 2, 'USD'), ...wrote(2, 2)], [...wrote(2, 2), ...wrote(2, 2, 'USD')]]) {
          site();
          served[registerId] = [...wrote(3, 3, 'USD'), ...twice];
          expect(await list(report(3))).toStrictEqual(['unknown']);
          served[registerId] = [...wrote(3, 3, 'USD'), ...twice, ...wrote(1, 1, 'USD')];
          expect(await list(report(3))).toStrictEqual(['given']);
        }
      });

      it('F10: a report without running totals, or with a currency mismatch of its own, asks for none', async () => {
        routes['GET closures'] = () => Response.json([blind(row(undefined)), row('JPY')]);
        const { items } = await wooClosures.list(ctx());
        expect(items.map(({ currencyMismatch }) => currencyMismatch)).toStrictEqual([undefined, 'other']);
        for (const closure of items) expect(closure).not.toHaveProperty('runningTotalsMismatch');
        expect(pages).toStrictEqual([]);
      });

      it('F12: a 401 on the page rejects in a list, and is unknown after a counted print', async () => {
        served[registerId] = wrote(1, 3, 'USD');
        answers = { 1: () => new Response(null, { status: 401 }) };
        await expect(list(report(3))).rejects.toBeInstanceOf(ConnectorUnauthorizedError);
        routes[`POST closures/${closureId}/print`] = () => Response.json(report(3));
        expect(says(await wooClosures.markPrinted(ctx(), closureId))).toBe('unknown');
      });

      it('F13: Pro stores seen through the last row alone count for the first rows too', async () => {
        stores({ id: 0, currency: 'USD' });
        served = { [registerId]: [...wrote(10, 10, 'USD'), ...wrote(1, 9, 'JPY')], [second]: wrote(1, 3, 'USD') };
        expect(await list(report(10, { store_id: 0 }), report(3, { store_id: 18, register_id: second }))).toStrictEqual(['other', 'given']);
      });

      it('F18: Pro stores seen by an earlier call count for a later one that shows none', async () => {
        stores({ id: 0, currency: 'USD' });
        served = { [registerId]: [...wrote(10, 10, 'USD'), ...wrote(1, 9, 'JPY')], [second]: wrote(1, 3, 'USD') };
        const moved = report(10, { store_id: 0 });
        expect(await list(moved)).toStrictEqual(['given']);
        expect(pages).toStrictEqual([]);
        expect(await list(report(3, { store_id: 18, register_id: second }))).toStrictEqual(['given']);
        expect(await list(moved)).toStrictEqual(['other']);
        expect(pages).toStrictEqual([asked(1, second), asked(1)]);
      });
    });

    it.each<[string, () => Response]>([['403', () => new Response(null, { status: 403 })], ['500', () => new Response(null, { status: 500 })],
      ['no connection', () => { throw new TypeError('Failed to fetch'); }], ['not JSON', () => new Response('<html>')],
    ])('F2: the default store failing (%s) leaves only the reports that need it without money', async (_name, answer) => {
      stores(usd);
      defaultStore(answer);
      routes['GET closures'] = () => Response.json([row(undefined, { store_id: null }), row('USD')]);
      const { items } = await wooClosures.list(ctx());
      const { storeId: _storeId, ...unknown } = withoutMoney('unknown');
      expect(items).toStrictEqual([unknown, whole]);
    });

    it('F2: a 401 of the default store rejects the list', async () => {
      stores(usd);
      defaultStore(() => new Response(null, { status: 401 }));
      routes['GET closures'] = () => Response.json([row(undefined, { store_id: null }), row('USD')]);
      await expect(wooClosures.list(ctx())).rejects.toBeInstanceOf(ConnectorUnauthorizedError);
    });

    it('S13, F11: a one-store site reads, recounts and prints as before, with the same requests', async () => {
      // A site no other test showed Pro stores of.
      base = 'https://plain.test/wp-json/wcpos/v2';
      stores({ id: 0, currency: 'USD' });
      const own = row('USD', { store_id: 0 });
      const before = { id: closureId, number: 12, registerId, sessionId: '9c3d4e5f-3333-4c3d-9e2f-000000000051', storeId: '0', reason: 'end_of_day',
        businessDay: '2026-11-20', openedAt: '2026-11-20T08:00:00Z', closedAt: '2026-11-20T17:05:30Z', printCount: 1, closedBy: { id: '3', name: 'Pat' },
        openingFloat: { counted: 10000, expected: 9000 }, countNote: 'Till short', lastPrintedAt: '2026-11-20T17:06:00Z',
        expected: { cash: 15000, card: -250 }, tillExpected: { cash: 15000, card: -250 }, counted: { cash: 14900, card: 0 },
        variance: { cash: -100, card: 250 }, periodSalesTotalMinor: 30000, periodRefundsTotalMinor: 1250, perpetualSalesTotalMinor: 900000,
        perpetualRefundsTotalMinor: 40000, unsyncedCount: 1, unsyncedTotalMinor: 425, correctionsCount: 1,
        corrections: [{ id: 44, type: 'recount', actor: { id: '3', name: 'Pat' }, approver: null, reason: 'Found a note', created_at: '2026-11-20T18:30:00Z',
          figures: { expected_delta: { cash: 100 }, counted: { cash: 15000 }, variance: { cash: -100 }, cash_delta: -250, sales_delta: 100, refunds_delta: 0 } }] };
      for (const [, report] of reads) expect(await report(own)).toStrictEqual(before);
      const get = (path: string) => ({ method: 'GET', path });
      expect(sent).toStrictEqual([get('closures?per_page=50'), get('stores'), get(`closures/${closureId}`), get('stores'),
        get(`closures/last?register_id=${registerId}`), get('stores')]);
      sent = [];
      routes[`POST closures/${closureId}/recount`] = () => Response.json({ id: 44 });
      routes[`POST closures/${closureId}/print`] = () => Response.json(own);
      expect(await wooClosures.recount(ctx(), closureId, { correctionId, counted: { cash: 0, card: 2005 }, reason: 'x' })).toStrictEqual({ closure: before });
      expect(await wooClosures.markPrinted(ctx(), closureId)).toStrictEqual(before);
      expect(sent).toStrictEqual([
        get(`closures/${closureId}`), get('stores'),
        { method: 'POST', path: `closures/${closureId}/recount`, body: { id: correctionId, counted: { cash: '0.00', card: '20.05' }, reason: 'x' } },
        get(`closures/${closureId}`), get('stores'),
        { method: 'POST', path: `closures/${closureId}/print`, body: {} },
      ]);
      expect(pages).toStrictEqual([]);
    });
  });

  describe('A1 unauthorized', () => {
    const unauthorized = () => new Response(null, { status: 401 });
    it.each([
      ['list', 'GET closures', () => wooClosures.list(ctx())],
      ['get', `GET closures/${closureId}`, () => wooClosures.get(ctx(), closureId)],
      ['last', 'GET closures/last', () => wooClosures.last(ctx(), registerId)],
      ['recount', `POST closures/${closureId}/recount`, () => wooClosures.recount(ctx(), closureId, { correctionId, counted: { cash: 0 }, reason: '' })],
      ['markPrinted', `POST closures/${closureId}/print`, () => wooClosures.markPrinted(ctx(), closureId)],
    ] as const)('%s rejects a 401 as unauthorized', async (_name, route, call) => {
      routes[`GET closures/${closureId}`] = () => Response.json(fullRow());
      routes[route] = unauthorized;
      const error = await call().catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(ConnectorUnauthorizedError);
      expect(error).toMatchObject({ status: 401 });
    });
  });
});
