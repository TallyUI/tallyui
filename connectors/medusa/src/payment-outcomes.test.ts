import { describe, expect, it, vi } from 'vitest';
import { ConnectorUnauthorizedError, type SyncContext } from '@tallyui/core';
import { createMedusaAdminUserConnector, createMedusaConnector } from './index';
import { medusaPaymentOutcomes } from './payment-outcomes';

const baseUrl = 'https://medusa.test';
const first = { clientOrderId: 'order-a', clientPaymentId: 'card-1' };
const second = { clientOrderId: 'order-b', clientPaymentId: 'card-2' };
const payments = [{ orderId: 'store-a', ...first }, { orderId: 'store-b', ...second }];

function setup() {
  const send = vi.fn<typeof fetch>();
  const context: SyncContext = {
    connectorId: 'medusa', baseUrl, headers: { Authorization: 'Bearer admin' },
    signal: new AbortController().signal, fetch: send,
  };
  return { context, send };
}

describe('Medusa payment outcomes', () => {
  it('M1 posts only the requested ids once and returns parsed outcomes', async () => {
    const { context, send } = setup();
    const captured = { ...first, state: 'captured' };
    const failed = { ...second, state: 'failed', holdReleased: false };
    send.mockResolvedValueOnce(Response.json({ payments: [failed, { ...captured, extra: true }] }));
    const queries = payments.map(payment => ({ ...payment, extra: true }));
    await expect(medusaPaymentOutcomes(context, queries)).resolves.toStrictEqual([captured, failed]);
    expect(send).toHaveBeenCalledExactlyOnceWith(`${baseUrl}/tally/v1/payment-outcomes`, {
      method: 'POST', headers: { ...context.headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ payments }), signal: context.signal,
    });
    expect(send.mock.calls[0][1]?.signal).toBe(context.signal);
  });

  it('M2 returns an empty list without a request', async () => {
    const { context, send } = setup();
    await expect(medusaPaymentOutcomes(context, [])).resolves.toStrictEqual([]);
    expect(send).not.toHaveBeenCalled();
  });

  it('M3 sends 50 payments and rejects 51 before sending', async () => {
    const { context, send } = setup();
    const batch = Array.from({ length: 50 }, (_, i) => ({ ...payments[0], clientPaymentId: String(i) }));
    send.mockImplementation(async () => Response.json({ payments: [] }));
    await medusaPaymentOutcomes(context, batch);
    expect(JSON.parse(String(send.mock.calls[0][1]?.body))).toStrictEqual({ payments: batch });
    await expect(medusaPaymentOutcomes(context, [...batch, payments[1]])).rejects.toBeInstanceOf(TypeError);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it.each([401, 403])('M4 rejects HTTP %i with the credential status', async status => {
    const { context, send } = setup();
    send.mockResolvedValueOnce(Response.json({ message: 'Denied' }, { status }));
    const result = medusaPaymentOutcomes(context, payments);
    await expect(result).rejects.toBeInstanceOf(ConnectorUnauthorizedError);
    await expect(result).rejects.toMatchObject({ status, message: `Medusa API error: ${status}: Denied` });
  });

  it.each([404, 500])('M5 rejects HTTP %i as an ordinary error', async status => {
    const { context, send } = setup();
    send.mockResolvedValueOnce(new Response('', { status }));
    const result = medusaPaymentOutcomes(context, payments);
    await expect(result).rejects.toBeInstanceOf(Error);
    await expect(result).rejects.not.toBeInstanceOf(ConnectorUnauthorizedError);
    await expect(result).rejects.toThrow(`Medusa API error: ${status}`);
  });

  it('M6 rejects a non-JSON success response', async () => {
    const { context, send } = setup();
    send.mockResolvedValueOnce(new Response('invalid'));
    await expect(medusaPaymentOutcomes(context, payments)).rejects.toBeInstanceOf(SyntaxError);
  });

  it('M7 tags a network failure with noResponse', async () => {
    const { context, send } = setup();
    const cause = new TypeError('fetch failed');
    send.mockRejectedValueOnce(cause);
    await expect(medusaPaymentOutcomes(context, payments)).rejects.toMatchObject({ name: 'NoResponseError', code: 'network', cause });
  });

  it('M8 exposes the read only on the admin-user connector', () => {
    expect(createMedusaAdminUserConnector().paymentOutcomes).toBe(medusaPaymentOutcomes);
    expect(createMedusaConnector()).not.toHaveProperty('paymentOutcomes');
  });
});
