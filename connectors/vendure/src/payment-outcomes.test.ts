import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConnectorUnauthorizedError, type SyncContext } from '@tallyui/core';
import { createVendureConnector } from './index';
import { vendurePaymentOutcomes } from './payment-outcomes';

const baseUrl = 'https://vendure.test';
const url = `${baseUrl}/tally/v1/payment-outcomes`;
const first = { clientOrderId: 'order-a', clientPaymentId: 'card-1' };
const second = { clientOrderId: 'order-b', clientPaymentId: 'card-2' };
const payments = [{ orderId: '1', ...first }, { orderId: '2', ...second }];
const administrator = (activeAdministrator: { id: string } | null) => Response.json({ data: { activeAdministrator } });

function setup() {
  const send = vi.fn<typeof fetch>();
  const controller = new AbortController();
  const context: SyncContext = {
    connectorId: 'vendure', baseUrl, headers: { Authorization: 'Bearer admin', 'vendure-token': 'channel' },
    signal: controller.signal, fetch: send,
  };
  return { context, controller, send, urls: () => send.mock.calls.map(([to]) => to) };
}

/** The error a call rejects with; fails when it resolves. */
const refusal = (result: Promise<unknown>) => result.then(() => { throw new Error('resolved'); }, (error: unknown) => error);

afterEach(() => vi.restoreAllMocks());

describe('Vendure payment outcomes', () => {
  it('P1 posts only the requested ids once and returns parsed outcomes', async () => {
    const { context, send } = setup();
    const captured = { ...first, state: 'captured' };
    const failed = { ...second, state: 'failed', holdReleased: false };
    send.mockResolvedValueOnce(Response.json({ payments: [{ ...failed, extra: 1 }, { ...captured, extra: true }] }));
    const queries = payments.map(payment => ({ ...payment, extra: true }));
    await expect(vendurePaymentOutcomes(context, queries)).resolves.toStrictEqual([captured, failed]);
    expect(send).toHaveBeenCalledExactlyOnceWith(url, {
      method: 'POST', headers: { ...context.headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ payments }), signal: context.signal,
    });
    expect(send.mock.calls[0]![1]?.signal).toBe(context.signal);
  });

  it('P2 returns an empty list without a request', async () => {
    const { context, send } = setup();
    await expect(vendurePaymentOutcomes(context, [])).resolves.toStrictEqual([]);
    expect(send).not.toHaveBeenCalled();
  });

  it('P3 sends 50 payments and rejects 51 before sending', async () => {
    const { context, send } = setup();
    const batch = Array.from({ length: 50 }, (_, i) => ({ ...payments[0]!, clientPaymentId: String(i) }));
    send.mockImplementation(async () => Response.json({ payments: [] }));
    await vendurePaymentOutcomes(context, batch);
    expect(JSON.parse(String(send.mock.calls[0]![1]?.body))).toStrictEqual({ payments: batch });
    await expect(vendurePaymentOutcomes(context, [...batch, payments[1]!])).rejects.toBeInstanceOf(TypeError);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it.each([403, 401])('P4 reads HTTP %i with nobody signed in as a signed-out session', async status => {
    const { context, send, urls } = setup();
    send.mockResolvedValueOnce(new Response('', { status })).mockResolvedValueOnce(administrator(null));
    const error = await refusal(vendurePaymentOutcomes(context, payments));
    expect(error).toBeInstanceOf(ConnectorUnauthorizedError);
    expect(error).toMatchObject({ status: 401 });
    expect(urls()).toEqual([url, `${baseUrl}/admin-api`]);
  });

  it.each([403, 401])('P5 reads HTTP %i with an administrator signed in as a missing permission', async status => {
    const { context, send } = setup();
    send.mockResolvedValueOnce(new Response('', { status })).mockResolvedValueOnce(administrator({ id: '1' }));
    const error = await refusal(vendurePaymentOutcomes(context, payments));
    expect(error).toBeInstanceOf(ConnectorUnauthorizedError);
    expect(error).toMatchObject({ status: 403, message: expect.stringContaining('TallyPosSell, CreateOrder') });
    expect(error).toMatchObject({ message: expect.stringContaining('/tally/v1/payment-outcomes') });
  });

  it.each([403, 401])('P6 rejects HTTP %i as an ordinary error when the session check fails', async status => {
    const { context, send } = setup();
    send.mockResolvedValueOnce(new Response('', { status })).mockResolvedValueOnce(new Response('', { status: 500 }));
    const error = await refusal(vendurePaymentOutcomes(context, payments));
    expect(error).not.toBeInstanceOf(ConnectorUnauthorizedError);
    expect(error).toMatchObject({ name: 'Error', message: `Vendure API error: ${status}` });
    expect(send).toHaveBeenCalledTimes(2);
  });

  it.each([
    [404, '', ''],
    [500, JSON.stringify({ message: 'Broken' }), ': Broken'],
    [500, JSON.stringify({ message: { text: 'Broken' } }), ''],
    [503, 'Unavailable', ''],
  ])('P7 rejects HTTP %i as an ordinary error without a session check', async (status, body, suffix) => {
    const { context, send } = setup();
    send.mockResolvedValueOnce(new Response(body, { status }));
    const error = await refusal(vendurePaymentOutcomes(context, payments));
    expect(error).not.toBeInstanceOf(ConnectorUnauthorizedError);
    expect(error).toMatchObject({ name: 'Error', message: `Vendure API error: ${status}${suffix}` });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('P8 rejects a non-JSON success response', async () => {
    const { context, send } = setup();
    send.mockResolvedValueOnce(new Response('invalid'));
    await expect(vendurePaymentOutcomes(context, payments)).rejects.toBeInstanceOf(SyntaxError);
  });

  it.each([
    ['a body without rows', {}],
    ['two rows for one payment that differ', { payments: [{ ...first, state: 'captured' }, { ...first, state: 'unknown' }] }],
  ])('P9 reads %s as no news', async (_name, body) => {
    const { context, send } = setup();
    send.mockResolvedValueOnce(Response.json(body));
    await expect(vendurePaymentOutcomes(context, payments)).resolves.toStrictEqual([]);
  });

  it('P10 tags a network failure with noResponse', async () => {
    const { context, send } = setup();
    const cause = new TypeError('fetch failed');
    send.mockRejectedValueOnce(cause);
    await expect(vendurePaymentOutcomes(context, payments)).rejects.toMatchObject({ name: 'NoResponseError', code: 'network', cause });
  });

  it('P11 rejects when aborted during the request, without a session check', async () => {
    const { context, controller, send } = setup();
    send.mockImplementation((_to, init) => new Promise((_resolve, reject) => {
      init!.signal!.addEventListener('abort', () => reject(init!.signal!.reason));
    }));
    const result = refusal(vendurePaymentOutcomes(context, payments));
    controller.abort();
    expect(await result).toMatchObject({ name: 'AbortError' });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('P14 rejects as cancelled when aborted during the session check', async () => {
    const { context, controller, send } = setup();
    send.mockResolvedValueOnce(new Response('', { status: 403 })).mockImplementationOnce(async () => {
      controller.abort();
      throw controller.signal.reason;
    });
    expect(await refusal(vendurePaymentOutcomes(context, payments))).toMatchObject({ name: 'AbortError' });
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('P12 uses globalThis.fetch without context.fetch', async () => {
    const { context, send } = setup();
    const global = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(Response.json({ payments: [{ ...first, state: 'captured' }] }));
    await expect(vendurePaymentOutcomes({ ...context, fetch: undefined }, payments)).resolves.toStrictEqual([{ ...first, state: 'captured' }]);
    expect(global.mock.calls.map(([to]) => to)).toEqual([url]);
    expect(send).not.toHaveBeenCalled();
  });

  it('P13 is on the connector, and the store advertises it', async () => {
    const { context, send } = setup();
    const connector = createVendureConnector();
    expect(connector.paymentOutcomes).toBe(vendurePaymentOutcomes);
    send.mockResolvedValueOnce(Response.json({ contracts: { 'order.create': [1], 'payment.outcomes': [1] } }));
    await expect(connector.capabilities!(context)).resolves.toMatchObject({ paymentOutcomes: 1 });
    send.mockResolvedValueOnce(Response.json({ contracts: { 'order.create': [1] } }));
    const without = await connector.capabilities!(context);
    expect(without).toMatchObject({ orderCreate: 1 });
    expect(without).not.toHaveProperty('paymentOutcomes');
  });
});
