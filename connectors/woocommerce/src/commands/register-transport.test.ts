import { describe, expect, it, vi } from 'vitest';
import type { RegisterCommandEnvelope, RegisterCommandType, SyncContext } from '@tallyui/core';
import { createWooRegisterTransport, wooApproveSession } from '../index';
import { wooListRegisters } from '../registers';

const baseUrl = 'https://shop.example/wp-json/wcpos/v2';
const uuid = (n: number) => `019965af-0000-7000-8000-00000000000${n}`;
const SESSION = uuid(1), REGISTER = uuid(2), MOVEMENT = uuid(3), CLOSURE = uuid(4);
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

function envelope(type: RegisterCommandType | 'register.session.carry', payload: Record<string, unknown>, id = 'cmd-1'): RegisterCommandEnvelope {
  return { id, type: type as RegisterCommandType, version: 3, createdAt: '2026-11-20T09:00:00.000Z', deviceId: 'device-1', attempt: 1, payload };
}
const open = (extra: Record<string, unknown> = {}, id?: string) => envelope('register.session.open',
  { sessionId: SESSION, registerId: REGISTER, openedAt: '2026-11-20T09:00:00.000Z', countedFloatMinor: 15000, ...extra }, id);
const closure = (extra: Record<string, unknown> = {}) => envelope('register.closure.submit', {
  closureId: CLOSURE, sessionId: SESSION, registerId: REGISTER, number: 5, openedAt: '2026-11-20T09:00:00.000Z',
  closedAt: '2026-11-20T17:00:00.000Z', tillExpected: { cash: -500 }, counted: { cash: 15000 },
  periodSalesTotalMinor: 12345, periodRefundsTotalMinor: 100, perpetualSalesTotalMinor: 999999, perpetualRefundsTotalMinor: 2500,
  unsyncedCount: 0, unsyncedTotalMinor: 0, softwareVersion: 'tallyui 3.4.0', orderIds: ['o1'], movementIds: [MOVEMENT],
  approvedBy: '7', approval: 'wcpos-approve:x:7', ...extra });

// Answers as v2.0.4's Sessions_Controller and Closures_Controller do on success; `queue` overrides answers per path, in order.
function store({ currency = 'USD' as string | (() => string), queue = {} as Record<string, Array<Response | Error>>, site = baseUrl } = {}) {
  const calls: Array<{ path: string; method?: string; body?: ReturnType<typeof JSON.parse> }> = [];
  const fetch = vi.fn<typeof globalThis.fetch>(async (url, init) => {
    const path = String(url).slice(site.length + 1), body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ path, method: init?.method, body });
    const queued = queue[path]?.shift();
    if (queued instanceof Error) throw queued;
    if (queued) return queued;
    if (path === 'sessions') return json(201, { id: body.id, status: 'open', register_id: body.register_id });
    if (path.endsWith('/status')) return json(200, { id: path.split('/')[1], status: body.status });
    if (path === 'movements') return json(201, { id: body.id, type: body.type });
    if (path === 'closures') return json(201, { id: 42, number: body.number });
    if (path === 'stores') return json(200, [{ id: 0, currency: typeof currency === 'string' ? currency : currency() }]);
    return json(404, { code: 'rest_no_route' });
  });
  const transport = createWooRegisterTransport({ baseUrl: site, fetch, getHeaders: () => ({ 'X-WCPOS': '1' }), currency });
  return { calls, fetch, transport };
}

describe('createWooRegisterTransport: register.session.open', () => {
  it('T1: posts exactly the named keys, as decimals at the currency digits', async () => {
    const { calls, transport } = store();
    expect(await transport.send([open({ expectedFloatMinor: 14000, businessDay: '2026-11-20' })])).toStrictEqual({ kind: 'results', results: [
      { id: 'cmd-1', status: 'applied', register: { session: { id: SESSION, status: 'open' } } }] });
    expect(calls).toStrictEqual([{ path: 'sessions', method: 'POST', body: { id: SESSION, register_id: REGISTER,
      opened_at: '2026-11-20T09:00:00.000Z', counted_float: '150.00', expected_float: '140.00', business_day: '2026-11-20' } }]);
  });

  it('T1: sends JPY with no decimals and leaves business_day out when the payload has none', async () => {
    const { calls, transport } = store({ currency: () => 'JPY' });
    await transport.send([open({ countedFloatMinor: 150 })]);
    expect(calls[0].body).toStrictEqual({ id: SESSION, register_id: REGISTER, opened_at: '2026-11-20T09:00:00.000Z', counted_float: '150' });
  });

  it('T1: sends neither supersedes nor deviceName, nor the other till-only fields', async () => {
    const { calls, transport } = store();
    await transport.send([open({ supersedes: uuid(9), deviceName: 'Front till', openingVarianceMinor: 0, storeKey: 's', openedBy: '3', businessDay: '' })]);
    expect(Object.keys(calls[0].body).sort()).toStrictEqual(['counted_float', 'id', 'opened_at', 'register_id']);
  });

  it('T1: a 200 replay is applied, and a status the till does not know is left out', async () => {
    const { transport } = store({ queue: { sessions: [json(200, { id: SESSION, status: 'counting' }), json(200, { id: SESSION, status: 'carried' })] } });
    expect(await transport.send([open({}, 'a'), open({}, 'b')])).toStrictEqual({ kind: 'results', results: [
      { id: 'a', status: 'applied', register: { session: { id: SESSION, status: 'counting' } } },
      { id: 'b', status: 'applied', register: { session: { id: SESSION } } }] });
  });

  it('T2: a 409 wcpos_session_already_open names the store session', async () => {
    const { transport } = store({ queue: { sessions: [
      json(409, { code: 'wcpos_session_already_open', message: 'This register already has an open session.', data: { status: 409, session_id: 'S2' } }),
      json(409, { code: 'wcpos_session_already_open', data: { status: 409 } }),
      json(409, { code: 'wcpos_session_write_conflict', message: 'No.' })] } });
    const outcome = await transport.send([open({}, 'a'), open({}, 'b'), open({}, 'c')]);
    expect(outcome).toMatchObject({ kind: 'results', results: [
      { id: 'a', status: 'rejected', error: { code: 'register_session_already_open', data: { sessionId: 'S2' } } },
      { id: 'b', status: 'rejected', error: { code: 'register_session_already_open', data: { sessionId: SESSION } } },
      { id: 'c', status: 'rejected', error: { code: 'register_session_open_refused', data: { storeCode: 'wcpos_session_write_conflict' } } }] });
  });
});

describe('createWooRegisterTransport: register.session.transition', () => {
  const transition = (status: string) => envelope('register.session.transition', { sessionId: SESSION, status, at: '2026-11-20T16:55:00.000Z' });

  it('T3: counting posts the status route with status and at only', async () => {
    const { calls, transport } = store();
    expect(await transport.send([transition('counting')])).toStrictEqual({ kind: 'results', results: [
      { id: 'cmd-1', status: 'applied', register: { session: { id: SESSION, status: 'counting' } } }] });
    expect(calls).toStrictEqual([{ path: `sessions/${SESSION}/status`, method: 'POST', body: { status: 'counting', at: '2026-11-20T16:55:00.000Z' } }]);
  });

  it('T3: closed is applied with no request', async () => {
    const { calls, transport } = store();
    expect(await transport.send([transition('closed')])).toStrictEqual({ kind: 'results', results: [{ id: 'cmd-1', status: 'applied' }] });
    expect(calls).toStrictEqual([]);
  });

  it('T3: a 409 is refused with the store code, a 404 is unknown', async () => {
    const { transport } = store({ queue: { [`sessions/${SESSION}/status`]: [
      json(409, { code: 'wcpos_session_transition_refused' }), json(404, { code: 'wcpos_session_not_found' })] } });
    expect(await transport.send([transition('open'), transition('counting')])).toMatchObject({ kind: 'results', results: [
      { status: 'rejected', error: { code: 'register_session_transition_refused', data: { storeCode: 'wcpos_session_transition_refused' } } },
      { status: 'rejected', error: { code: 'register_session_unknown' } }] });
  });
});

describe('createWooRegisterTransport: movements', () => {
  const record = (extra: Record<string, unknown> = {}) => envelope('register.movement.record', { movementId: MOVEMENT, sessionId: SESSION,
    type: 'paid_in', amountMinor: 250, reason: 'Float top-up', createdAt: '2026-11-20T10:00:00.000Z', createdBy: '3', ...extra });

  it('T4: a paid_in posts exactly the named keys with a decimal amount', async () => {
    const { calls, transport } = store();
    expect(await transport.send([record()])).toStrictEqual({ kind: 'results', results: [{ id: 'cmd-1', status: 'applied' }] });
    expect(calls).toStrictEqual([{ path: 'movements', method: 'POST', body: { id: MOVEMENT, session_id: SESSION, type: 'paid_in',
      amount: '2.50', reason: 'Float top-up', created_at: '2026-11-20T10:00:00.000Z' } }]);
  });

  it('T4: a void posts type void, amount 0, an empty reason and voids', async () => {
    const { calls, transport } = store({ queue: { movements: [json(200, { id: uuid(5) })] } });
    const voided = envelope('register.movement.void', { movementId: uuid(5), sessionId: SESSION, voids: MOVEMENT,
      createdAt: '2026-11-20T10:05:00.000Z', createdBy: '3' });
    expect(await transport.send([voided])).toStrictEqual({ kind: 'results', results: [{ id: 'cmd-1', status: 'applied' }] });
    expect(calls[0].body).toStrictEqual({ id: uuid(5), session_id: SESSION, type: 'void', amount: '0', reason: '', voids: MOVEMENT,
      created_at: '2026-11-20T10:05:00.000Z' });
  });

  it("T4: a 409 is refused with the store's message", async () => {
    const { transport } = store({ queue: { movements: [json(409, { code: 'wcpos_session_not_open', message: 'The session request could not be completed.' })] } });
    expect(await transport.send([record()])).toStrictEqual({ kind: 'results', results: [{ id: 'cmd-1', status: 'rejected', error: {
      code: 'register_movement_refused', message: 'The session request could not be completed.', data: { storeCode: 'wcpos_session_not_open' } } }] });
  });

  it.each([-1, 2.5])('T4: amountMinor %d is invalid_payload with no request', async (amountMinor) => {
    const { calls, transport } = store();
    expect(await transport.send([record({ amountMinor })])).toMatchObject({ kind: 'results', results: [
      { id: 'cmd-1', status: 'rejected', error: { code: 'invalid_payload' } }] });
    expect(calls).toStrictEqual([]);
  });
});

describe('createWooRegisterTransport: register.closure.submit', () => {
  const closures = (...answers: Response[]) => ({ queue: { closures: answers } });

  it("W1: posts the opening float as v2's breakdowns.opening_float decimals", async () => {
    const { calls, transport } = store();
    await transport.send([closure({ openingFloat: { countedMinor: 10000, expectedMinor: 10000, varianceMinor: 0 } })]);
    expect(calls[1].body.breakdowns).toStrictEqual({ opening_float: { expected: '100.00', counted: '100.00', variance: '0.00' } });
  });

  it('W2: a negative variance posts with its sign', async () => {
    const { calls, transport } = store();
    await transport.send([closure({ openingFloat: { countedMinor: 9950, expectedMinor: 10000, varianceMinor: -50 } })]);
    expect(calls[1].body.breakdowns).toStrictEqual({ opening_float: { expected: '100.00', counted: '99.50', variance: '-0.50' } });
  });

  it('W3: absent expected and variance post as null', async () => {
    const { calls, transport } = store();
    await transport.send([closure({ openingFloat: { countedMinor: 0 } })]);
    expect(calls[1].body.breakdowns).toStrictEqual({ opening_float: { expected: null, counted: '0.00', variance: null } });
  });

  it('WN1: posts the count note as variance_note with its line feed', async () => {
    const { calls, transport } = store();
    await transport.send([{ ...closure({ countNote: 'Till short\nby a euro' }), version: 5 }]);
    expect(calls[1].body.breakdowns).toStrictEqual({ variance_note: 'Till short\nby a euro' });
  });

  it('WN2: posts the count note beside the opening float', async () => {
    const { calls, transport } = store();
    const openingFloat = { countedMinor: 10000, expectedMinor: 10000, varianceMinor: 0 };
    await transport.send([{ ...closure({ openingFloat, countNote: 'Till short' }), version: 5 }]);
    expect(calls[1].body.breakdowns).toStrictEqual({ opening_float: { expected: '100.00', counted: '100.00', variance: '0.00' }, variance_note: 'Till short' });
  });

  it('WN3: refuses a malformed count note without posting', async () => {
    const { calls, transport } = store();
    for (const countNote of [null, 5, '', '  ', 'a\u0000b', 'é'.repeat(1001)]) {
      expect(await transport.send([{ ...closure({ countNote }), version: 5 }])).toMatchObject({ kind: 'results', results: [{ status: 'rejected', error: {
        code: 'invalid_payload', message: 'A closure count note must be text of 1 to 1000 characters with no NUL.',
      } }] });
    }
    expect(calls).toStrictEqual([]);
  });

  it('WN4: posts a note of exactly 1000 code points, emoji or ASCII', async () => {
    for (const countNote of ['😀'.repeat(1000), 'a'.repeat(1000)]) {
      const { calls, transport } = store();
      const outcome = await transport.send([{ ...closure({ countNote }), version: 5 }]);
      expect(outcome).toMatchObject({ kind: 'results', results: [{ status: 'applied' }] });
      expect(calls[1].body.breakdowns).toStrictEqual({ variance_note: countNote });
    }
  });

  it('W4: no openingFloat posts breakdowns {}', async () => {
    const { calls, transport } = store();
    await transport.send([closure()]);
    expect(calls[1].body.breakdowns).toStrictEqual({});
  });

  it('W5: a zero-decimal currency posts whole units', async () => {
    const { calls, transport } = store({ currency: 'JPY' });
    await transport.send([closure({ openingFloat: { countedMinor: 500 } })]);
    expect(calls[1].body.breakdowns).toStrictEqual({ opening_float: { expected: null, counted: '500', variance: null } });
  });

  it('W6: a malformed openingFloat is refused as invalid_payload and nothing is posted', async () => {
    const { calls, transport } = store();
    for (const openingFloat of [null, [], {}, { countedMinor: -1 }, { countedMinor: 0.5 }, { countedMinor: 0, expectedMinor: -1 },
      { countedMinor: 0, varianceMinor: 0.5 }, { countedMinor: Number.MAX_SAFE_INTEGER + 1 }]) {
      expect(await transport.send([closure({ openingFloat })])).toMatchObject({ kind: 'results', results: [{ status: 'rejected', error: {
        code: 'invalid_payload', message: 'A closure opening float must be whole minor units, counted and expected at 0 or more.',
      } }] });
    }
    expect(calls).toStrictEqual([]);
  });

  it('T5: moves the session to counting, then posts exactly the closure keys as decimals', async () => {
    const { calls, transport } = store();
    expect(await transport.send([closure({ businessDay: '2026-11-20' })])).toStrictEqual({ kind: 'results', results: [{ id: 'cmd-1', status: 'applied',
      register: { session: { id: SESSION, status: 'closed' }, closure: { serverClosureId: '42', number: 5 } } }] });
    expect(calls).toStrictEqual([
      { path: `sessions/${SESSION}/status`, method: 'POST', body: { status: 'counting', at: '2026-11-20T17:00:00.000Z' } },
      { path: 'closures', method: 'POST', body: { id: CLOSURE, session_id: SESSION, number: 5, opened_at: '2026-11-20T09:00:00.000Z',
        closed_at: '2026-11-20T17:00:00.000Z', business_day: '2026-11-20', software_version: 'tallyui 3.4.0', breakdowns: {},
        till_expected: { cash: '-5.00' }, counted: { cash: '150.00' }, period_sales_total: '123.45', period_refunds_total: '1.00',
        perpetual_sales_total: '9999.99', perpetual_refunds_total: '25.00', unsynced_total: '0.00', unsynced_count: 0 } }]);
    for (const key of ['printed_at', 'approver_token', 'approval', 'order_ids', 'movement_ids', 'approved_by']) expect(calls[1].body).not.toHaveProperty(key);
  });

  it('T5: a tender map without cash gets cash at zero', async () => {
    const { calls, transport } = store();
    await transport.send([closure({ counted: { card: 4200 }, tillExpected: { card: 4200 } })]);
    expect(calls[1].body.counted).toStrictEqual({ cash: '0.00', card: '42.00' });
    expect(calls[1].body.till_expected).toStrictEqual({ cash: '0.00', card: '42.00' });
  });

  it("T5: carries the store's renumbered closure, its id as a string", async () => {
    const { transport } = store(closures(json(201, { id: 77, number: 7 })));
    expect(await transport.send([closure()])).toMatchObject({ kind: 'results', results: [
      { status: 'applied', register: { closure: { serverClosureId: '77', number: 7 } } }] });
  });

  it('T5: a status-call 409 still posts the closure; a 404 is unknown with no closure posted', async () => {
    const { calls, transport } = store({ queue: { [`sessions/${SESSION}/status`]: [json(409, { code: 'wcpos_session_transition_refused' }),
      json(404, { code: 'wcpos_session_not_found' })] } });
    const outcome = await transport.send([closure(), closure()]);
    expect(outcome).toMatchObject({ kind: 'results', results: [{ status: 'applied' }, { status: 'rejected', error: { code: 'register_session_unknown' } }] });
    expect(calls.map(({ path }) => path)).toStrictEqual([`sessions/${SESSION}/status`, 'closures', `sessions/${SESSION}/status`]);
  });

  it('T5: a closure 404 is register_session_unknown with the store code, never a retry', async () => {
    const { transport } = store(closures(json(404, { code: 'wcpos_session_not_found', message: 'x' }), json(404, { code: 'wcpos_closure_not_found' })));
    expect(await transport.send([closure(), closure()])).toMatchObject({ kind: 'results', results: [
      { status: 'rejected', error: { code: 'register_session_unknown', data: { storeCode: 'wcpos_session_not_found' } } },
      { status: 'rejected', error: { code: 'register_session_unknown', data: { storeCode: 'wcpos_closure_not_found' } } }] });
  });

  it("T5: a replay after a lost response (status 409, closure 200) is applied with the store's id and number", async () => {
    const { calls, transport } = store({ queue: { [`sessions/${SESSION}/status`]: [json(409, { code: 'wcpos_session_transition_refused' })],
      closures: [json(200, { id: CLOSURE, number: 5 })] } });
    expect(await transport.send([closure()])).toMatchObject({ kind: 'results', results: [
      { status: 'applied', register: { closure: { serverClosureId: CLOSURE, number: 5 } } }] });
    expect(calls.map(({ path }) => path)).toStrictEqual([`sessions/${SESSION}/status`, 'closures']);
  });

  it.each([[{ counted: { cash: -1 } }], [{ counted: { 'gift card': 100 } }], [{ tillExpected: { cash: 0, ['x'.repeat(192)]: 1 } }]])(
    'T5: %j is invalid_payload with no request', async (extra) => {
      const { calls, transport } = store();
      expect(await transport.send([closure(extra)])).toMatchObject({ kind: 'results', results: [{ status: 'rejected', error: { code: 'invalid_payload' } }] });
      expect(calls).toStrictEqual([]);
    });

  it('T6: a 403 override refusal with a variance asks for approval, threshold truncated, variance signed', async () => {
    const refusal = (variance: string) => json(403, { code: 'wcpos_override_refused', message: 'Manager approval is required to close this session.',
      data: { status: 403, variance, threshold: '5.00' } });
    const { transport } = store(closures(refusal('20.0000'), refusal('-20.0000')));
    expect(await transport.send([closure(), closure()])).toStrictEqual({ kind: 'results', results: [
      { id: 'cmd-1', status: 'rejected', error: { code: 'register_approval_required', message: 'Manager approval is required to close this session.',
        data: { sessionId: SESSION, thresholdMinor: 500, variance: { cash: 2000 } } } },
      { id: 'cmd-1', status: 'rejected', error: { code: 'register_approval_required', message: 'Manager approval is required to close this session.',
        data: { sessionId: SESSION, thresholdMinor: 500, variance: { cash: -2000 } } } }] });
  });

  it('T6: a 403 override refusal without a variance is an unknown approval; closure 409s map by code', async () => {
    const { transport } = store(closures(json(403, { code: 'wcpos_override_refused', data: { status: 403 } }),
      json(409, { code: 'wcpos_closure_exists' }), json(409, { code: 'wcpos_closure_number_invalid' }), json(409, { code: 'wcpos_closure_session_invalid' })));
    expect(await transport.send([closure(), closure(), closure(), closure()])).toMatchObject({ kind: 'results', results: [
      { status: 'rejected', error: { code: 'register_approval_invalid', data: { reason: 'unknown' } } },
      { status: 'rejected', error: { code: 'register_closure_exists' } },
      { status: 'rejected', error: { code: 'register_closure_number_invalid' } },
      { status: 'rejected', error: { code: 'register_closure_refused', data: { storeCode: 'wcpos_closure_session_invalid' } } }] });
  });
});

describe("createWooRegisterTransport: the register's counters after a closure (register-counters)", () => {
  const PATH = `registers/${REGISTER}`, paths = [`sessions/${SESSION}/status`, 'closures', PATH];
  const row = { id: REGISTER, name: 'Front', counters: { last_closure_number: 7, perpetual_sales_total: '1234.50', perpetual_refunds_total: '10.00' } };
  const counters = { lastClosureNumber: 7, perpetualSalesTotalMinor: 123450, perpetualRefundsTotalMinor: 1000 };
  const applied = (extra = {}) => ({ id: 'cmd-1', status: 'applied', register: { session: { id: SESSION, status: 'closed' },
    closure: { serverClosureId: '77', number: 7 }, ...extra } });
  const refused = (data?: unknown) => ({ id: 'cmd-1', status: 'rejected',
    error: { code: 'register_closure_number_invalid', message: 'Number.', ...(data ? { data } : {}) } });
  const invalid = () => json(409, { code: 'wcpos_closure_number_invalid', message: 'Number.', data: { status: 409 } });
  const run = async (answer: Response, read?: Response | Error, currency = 'USD') => {
    const { calls, transport } = store({ currency, queue: { closures: [answer], ...(read ? { [PATH]: [read] } : {}) } });
    const outcome = await transport.send([closure(), open({}, 'next')]);
    return { outcome, calls, asked: calls.map(({ path }) => path) };
  };
  const next = { id: 'next', status: 'applied', register: { session: { id: SESSION, status: 'open' } } };

  // As a cashier sees it: the closure answer has no totals.
  it.each([['W5, T1', 201], ['W6, T1', 200]])('%s: a %i with another number reads the register once and carries its counters', async (_, status) => {
    const { outcome, calls, asked } = await run(json(status, { id: 77, number: 7 }), json(200, row));
    expect(outcome).toStrictEqual({ kind: 'results', results: [applied({ counters }), next] });
    expect(asked).toStrictEqual([...paths, 'sessions']);
    expect(calls[2]).toStrictEqual({ path: PATH, method: 'GET', body: undefined });
  });

  // WCPOS keeps four decimals whatever the currency.
  it.each([['JPY', '1234.0000', 1234, '10.0000', 10], ['KWD', '1234.5050', 1234505, '10.0000', 10000]])(
    "W5: the counters after a closure are read in the store's currency (%s)", async (currency, sales, salesMinor, refunds, refundsMinor) => {
      const read = () => json(200, { ...row, counters: { last_closure_number: 7, perpetual_sales_total: sales, perpetual_refunds_total: refunds } });
      const carried = { counters: { lastClosureNumber: 7, perpetualSalesTotalMinor: salesMinor, perpetualRefundsTotalMinor: refundsMinor } };
      expect((await run(json(201, { id: 77, number: 7 }), read(), currency)).outcome).toStrictEqual({ kind: 'results', results: [applied(carried), next] });
      expect((await run(invalid(), read(), currency)).outcome).toStrictEqual({ kind: 'results', results: [refused(carried), next] });
    });

  it('W6: a replay stored under a lower number reads the register too', async () => {
    const { outcome, asked } = await run(json(200, { id: 77, number: 3 }), json(200, row));
    expect(outcome).toStrictEqual({ kind: 'results', results: [applied({ closure: { serverClosureId: '77', number: 3 }, counters }), next] });
    expect(asked).toStrictEqual([...paths, 'sessions']);
  });

  it.each([201, 200])('W7: a %i with the same number asks nothing more', async (status) => {
    const { outcome, asked } = await run(json(status, { id: 77, number: 5 }), json(200, row));
    expect(outcome).toStrictEqual({ kind: 'results', results: [
      applied({ closure: { serverClosureId: '77', number: 5 } }), next] });
    expect(asked).toStrictEqual([...paths.slice(0, 2), 'sessions']);
  });

  const unreadable = () => json(200, { ...row, counters: { ...row.counters, perpetual_sales_total: null } });
  it.each<[string, Response | Error]>([
    ['network', new TypeError('Failed to fetch')], ['401', json(401, { code: 'rest_forbidden' })], ['403', json(403, { code: 'rest_forbidden' })],
    ['404', json(404, {})], ['500', json(500, {})], ['unreadable', unreadable()],
  ])('W8: a stored closure stays applied without counters when the read fails (%s), and the batch goes on', async (_, read) => {
    const { outcome, asked } = await run(json(201, { id: 77, number: 7 }), read);
    expect(outcome).toStrictEqual({ kind: 'results', results: [applied(), next] });
    expect(asked).toStrictEqual([...paths, 'sessions']);
  });

  it("W9, T1: a closure refused for its number carries the register's counters", async () => {
    const { outcome, asked } = await run(invalid(), json(200, row));
    expect(outcome).toStrictEqual({ kind: 'results', results: [refused({ counters }), next] });
    expect(asked).toStrictEqual([...paths, 'sessions']);
  });

  it.each<[string, Response]>([['200 unreadable', unreadable()], ['400', json(400, { code: 'rest_invalid_param' })], ['404', json(404, {})]])(
    'W10: refused for its number, the read answering %s: refused without data', async (_, read) => {
      expect((await run(invalid(), read)).outcome).toStrictEqual({ kind: 'results', results: [refused(), next] });
    });

  it.each<[string, Response | Error, unknown]>([
    ['network', new TypeError('Failed to fetch'), { kind: 'retry', reason: 'network' }],
    ['401', json(401, {}), { kind: 'unauthorized' }],
    ['403 rest_forbidden', json(403, { code: 'rest_forbidden' }), { kind: 'unauthorized' }],
    ['426', json(426, { code: 'wcpos_update_required' }), { kind: 'refused', status: 426, reason: 'wcpos_update_required' }],
    ['429', new Response('{}', { status: 429, headers: { 'Retry-After': '3' } }), { kind: 'retry', reason: 'status_429', retryAfterMs: 3000 }],
    ['500', json(500, {}), { kind: 'retry', reason: 'status_500' }],
    ['another 403', json(403, { code: 'waf_blocked' }), { kind: 'retry', reason: 'status_403' }],
  ])('W10: refused for its number, the read answering %s: the closure is held to send again', async (_, read, expected) => {
    const { outcome, asked } = await run(invalid(), read);
    expect(outcome).toStrictEqual(expected);
    expect(asked).toStrictEqual(paths);
  });

  it.each(['wcpos_closure_exists', 'wcpos_closure_session_invalid'])('W11: a 409 %s reads no register', async (code) => {
    const { outcome, asked } = await run(json(409, { code }), json(200, row));
    expect(outcome).toMatchObject({ kind: 'results', results: [{ status: 'rejected' }, next] });
    expect(asked).toStrictEqual([...paths.slice(0, 2), 'sessions']);
  });

  describe("only in the till's currency (#3335)", () => {
    const REPORTS = `closures?register_id=${REGISTER}&_fields=number,breakdowns.currency&per_page=100&page=1`;
    const alone = { counters: { lastClosureNumber: 7 } };
    const stored = () => json(201, { id: 77, number: 7 });
    const reports = (...currencies: unknown[]) => json(200, currencies.map((currency, index) => ({ number: index + 1, breakdowns: { currency } })));
    const seven = (last: unknown = 'USD') => reports('USD', 'usd', 'USD', 'USD', 'USD', 'USD', last);
    const send = async (answer: Response, storeId: unknown, list: Response | Error, site = baseUrl, counted: object = row.counters) => {
      const { calls, transport } = store({ site, queue: { closures: [answer], [PATH]: [json(200, { ...row, store_id: storeId, counters: counted })], [REPORTS]: [list] } });
      const outcome = await transport.send([closure(), open({}, 'next')]);
      return { outcome, asked: calls.map(({ path }) => path).slice(paths.length), posted: calls.filter(({ path }) => path === 'closures').map(({ body }) => body) };
    };
    /** Both answers that read the register, a stored report and one refused for its number, hand on the same counters. */
    const both = async (storeId: unknown, list: () => Response | Error, carried: object, asked: string[], site?: string) => {
      expect(await send(stored(), storeId, list(), site)).toMatchObject(
        { outcome: { kind: 'results', results: [applied(carried), next] }, asked: [...asked, 'sessions'] });
      const held = await send(invalid(), storeId, list(), site);
      expect(held.outcome).toStrictEqual({ kind: 'results', results: [refused(carried), next] });
      expect(held.asked).toStrictEqual([...asked, 'sessions']);
    };

    it("T11: a register of a store hands on its totals when every report is in the till's currency", async () => {
      await both(18, () => seven(), { counters }, [REPORTS]);
    });

    it.each<[string, () => Response | Error]>([
      ['a report in another currency', () => seven('JPY')], ['a report without a currency', () => seven(null)], ['a missing report', () => reports('USD')],
      ['a 500', () => json(500, {})], ['a 401', () => json(401, {})], ['a 403', () => json(403, {})], ['no connection', () => new TypeError('Failed to fetch')],
    ])('T11: %s hands on the number alone, and the report is not held for it', async (_, list) => {
      await both(18, list, alone, [REPORTS]);
    });

    it('T12: the reports of a register without a store are read only at a site where Pro stores were seen', async () => {
      const site = 'https://pro.example/wp-json/wcpos/v2';
      for (const storeId of [null, 0]) await both(storeId, () => seven(), { counters }, [], site);
      const fetch = vi.fn<typeof globalThis.fetch>(async (url) => json(200, String(url).endsWith('/stores')
        ? [{ id: 0, currency: 'USD' }, { id: 18, currency: 'USD' }] : [{ ...row, store_id: null }]));
      expect(await wooListRegisters({ connectorId: 'woocommerce', baseUrl: `${site}/`, headers: {}, fetch, signal: new AbortController().signal }))
        .toStrictEqual([{ id: REGISTER, name: 'Front', ...alone }]);
      for (const storeId of [null, 0]) {
        await both(storeId, () => seven(), { counters }, [REPORTS], site);
        await both(storeId, () => seven('JPY'), alone, [REPORTS], site);
        await both(storeId, () => seven('JPY'), { counters }, []);
      }
    });

    it("T14: what the store's reports hold changes nothing the till sends, and a total_mismatch finding asks nothing more", async () => {
      const mismatch = () => json(201, { id: 77, number: 5, findings: [{ code: 'total_mismatch', expected: '9999.99', actual: '1.00' }] });
      const other = { last_closure_number: 7, perpetual_sales_total: '1.0000', perpetual_refunds_total: '0.0000' };
      const one = await send(mismatch(), 18, seven()), two = await send(mismatch(), 18, seven('JPY'), baseUrl, other);
      const renumbered = [await send(stored(), 18, seven()), await send(stored(), 18, seven(), baseUrl, other)];
      for (const { posted } of [one, two, ...renumbered]) {
        expect(posted).toHaveLength(1);
        expect(posted[0]).toMatchObject({ number: 5, perpetual_sales_total: '9999.99', perpetual_refunds_total: '25.00' });
      }
      // The connector hands no finding on: the answer is applied without counters, whatever the store adds up, and the register is not read (`sessions` is then the third call).
      const final = { outcome: { kind: 'results', results: [applied({ closure: { serverClosureId: '77', number: 5 } }), next] }, asked: [] };
      expect(one).toMatchObject(final);
      expect(two).toStrictEqual(one);
      expect(one.outcome).toStrictEqual(final.outcome);
    });

    it('S13, T1: on a one-store site the posted closure and the counters handed on are as before', async () => {
      const { calls, transport } = store({ queue: { closures: [stored()], [PATH]: [json(200, { ...row, store_id: 0 })] } });
      expect(await transport.send([closure()])).toStrictEqual({ kind: 'results', results: [{ id: 'cmd-1', status: 'applied', register: {
        session: { id: SESSION, status: 'closed' }, closure: { serverClosureId: '77', number: 7 },
        counters: { lastClosureNumber: 7, perpetualSalesTotalMinor: 123450, perpetualRefundsTotalMinor: 1000 } } }] });
      expect(calls.filter(({ method }) => method === 'POST')).toStrictEqual([
        { path: `sessions/${SESSION}/status`, method: 'POST', body: { status: 'counting', at: '2026-11-20T17:00:00.000Z' } },
        { path: 'closures', method: 'POST', body: { id: CLOSURE, session_id: SESSION, number: 5, opened_at: '2026-11-20T09:00:00.000Z',
          closed_at: '2026-11-20T17:00:00.000Z', software_version: 'tallyui 3.4.0', breakdowns: {},
          till_expected: { cash: '-5.00' }, counted: { cash: '150.00' }, period_sales_total: '123.45', period_refunds_total: '1.00',
          perpetual_sales_total: '9999.99', perpetual_refunds_total: '25.00', unsynced_total: '0.00', unsynced_count: 0 } }]);
    });
  });
});

describe('createWooRegisterTransport: batches and shared answers', () => {
  it('T7: a 503 on the second command returns only the first result; on the first, a retry', async () => {
    const second = store({ queue: { sessions: [json(201, { id: SESSION, status: 'open' }), json(503, {})] } });
    expect(await second.transport.send([open({}, 'a'), open({}, 'b')])).toStrictEqual({ kind: 'results', results: [
      { id: 'a', status: 'applied', register: { session: { id: SESSION, status: 'open' } } }] });
    const first = store({ queue: { sessions: [json(503, {})] } });
    expect(await first.transport.send([open({}, 'a'), open({}, 'b')])).toStrictEqual({ kind: 'retry', reason: 'status_503' });
    expect(first.calls).toHaveLength(1);
  });

  it('T7: a fetch that throws is a network retry', async () => {
    const { transport } = store({ queue: { sessions: [new TypeError('Failed to fetch')] } });
    expect(await transport.send([open()])).toStrictEqual({ kind: 'retry', reason: 'network' });
  });

  it('T7: 401 and 403 rest_forbidden are unauthorized, 426 is refused, 400 is invalid_payload', async () => {
    expect(await store({ queue: { sessions: [json(401, { code: 'rest_forbidden' })] } }).transport.send([open()])).toStrictEqual({ kind: 'unauthorized' });
    expect(await store({ queue: { movements: [json(403, { code: 'rest_forbidden' })] } }).transport.send([
      envelope('register.movement.void', { movementId: uuid(5), sessionId: SESSION, voids: MOVEMENT, createdAt: '2026-11-20T10:05:00.000Z' })]))
      .toStrictEqual({ kind: 'unauthorized' });
    expect(await store({ queue: { closures: [json(426, { code: 'wcpos_update_required' })] } }).transport.send([closure()]))
      .toStrictEqual({ kind: 'refused', status: 426, reason: 'wcpos_update_required' });
    expect(await store({ queue: { sessions: [json(400, { code: 'rest_invalid_param', message: 'The session request could not be completed.' })] } })
      .transport.send([open()])).toStrictEqual({ kind: 'results', results: [{ id: 'cmd-1', status: 'rejected',
      error: { code: 'invalid_payload', message: 'The session request could not be completed.', data: { storeCode: 'rest_invalid_param' } } }] });
  });

  it('T7: an unknown type is rejected with no request', async () => {
    const { calls, transport } = store();
    expect(await transport.send([envelope('register.session.carry', { sessionId: SESSION })])).toStrictEqual({ kind: 'results', results: [
      { id: 'cmd-1', status: 'rejected', error: { code: 'invalid_payload', message: 'unsupported register command register.session.carry' } }] });
    expect(calls).toStrictEqual([]);
  });
});

describe('wooApproveSession', () => {
  const credentials = { username: 'manager-name', password: 'secret-pass-123' };
  function approveStore(...answers: Response[]) {
    const calls: Array<{ path: string; body?: ReturnType<typeof JSON.parse> }> = [];
    const fetch = vi.fn<typeof globalThis.fetch>(async (url, init) => {
      const path = String(url).slice(baseUrl.length + 1);
      calls.push({ path, body: JSON.parse(String(init?.body)) });
      if (path.endsWith('/status')) return json(200, { id: SESSION, status: 'counting' });
      return answers.shift() ?? json(200, { id: SESSION, approved_by: 3, approved_counted: { cash: '150.0000' } });
    });
    const context: SyncContext = { connectorId: 'woocommerce', baseUrl, headers: { 'X-WCPOS': '1' }, fetch };
    return { calls, approve: () => wooApproveSession(context, { sessionId: SESSION, credentials, counted: { cash: 15000 }, currency: 'USD' }) };
  }

  it('T8: moves the session to counting, then approves with the counted decimals', async () => {
    const { calls, approve } = approveStore();
    expect(await approve()).toStrictEqual({ approval: `wcpos-approve:${SESSION}:3`, approvedBy: '3' });
    expect(calls.map(({ path }) => path)).toStrictEqual([`sessions/${SESSION}/status`, `sessions/${SESSION}/approve`]);
    expect(calls[0].body).toMatchObject({ status: 'counting' });
    expect(calls[1].body).toStrictEqual({ username: 'manager-name', password: 'secret-pass-123', counted: { cash: '150.00' } });
  });

  it.each([
    ['a mismatched approved_counted', json(200, { approved_by: 3, approved_counted: { cash: '149.0000' } }), { refused: 'override_refused' }],
    ['an extra approved tender', json(200, { approved_by: 3, approved_counted: { cash: '150.0000', card: '0.0000' } }), { refused: 'override_refused' }],
    ['a 403', json(403, { code: 'wcpos_override_refused' }), { refused: 'override_refused' }],
    ['a 409', json(409, { code: 'wcpos_session_transition_refused' }), { refused: 'not_counting' }],
  ])('T8: %s answers %j', async (_, answer, expected) => {
    expect(await approveStore(answer).approve()).toStrictEqual(expected);
  });

  it('T8: a counting 404 answers not_counting with no approve request', async () => {
    const paths: string[] = [];
    const fetch = vi.fn<typeof globalThis.fetch>(async (url) => {
      paths.push(String(url).slice(baseUrl.length + 1));
      return json(404, { code: 'wcpos_session_not_found' });
    });
    const context: SyncContext = { connectorId: 'woocommerce', baseUrl, headers: {}, fetch };
    expect(await wooApproveSession(context, { sessionId: SESSION, credentials, counted: { cash: 15000 }, currency: 'USD' }))
      .toStrictEqual({ refused: 'not_counting' });
    expect(paths).toStrictEqual([`sessions/${SESSION}/status`]);
  });

  it('T8: a 500 throws without the username or password in the message', async () => {
    const error = await approveStore(json(500, { code: 'wcpos_session_write_failed' })).approve().catch((caught: Error) => caught);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toBe('WooCommerce approve: HTTP 500');
    expect((error as Error).message).not.toContain('manager-name');
    expect((error as Error).message).not.toContain('secret-pass-123');
  });
});
