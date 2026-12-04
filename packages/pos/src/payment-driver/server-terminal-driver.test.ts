import { paymentMethodOf, type ServerTerminalAnswer, type ServerTerminalClient } from '@tallyui/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { collectTerminalLeg } from './collect-terminal-leg';
import { createPaymentDriverRegistry, driverForMethod } from './registry';
import { createServerTerminalDriver } from './server-terminal-driver';
import type { CollectInput } from './types';

const provider = 'stripe_terminal';
const reader = { id: 'tmr_1', label: 'Front', transport: 'network' } as const;
const method = { ...paymentMethodOf('external'), capture: { mode: 'server', provider, hardware: null } };
const input: CollectInput = { legId: 'leg-1', amountMinor: 1250, currency: 'AUD', transport: 'network', method, handoff: null, tipEligibleMinor: null };
const request = { clientPaymentId: 'leg-1', amountMinor: 1250, currency: 'AUD', readerId: 'tmr_1' };
const ref = { clientPaymentId: 'leg-1', paymentIntentId: 'pi_1' };
const withIntent = { ...request, ...ref };
const pending = { ok: true, paymentIntentId: 'pi_1', state: 'pending' } as const;
const authorized = { ...pending, state: 'authorized' } as const;
const busy = { ok: false, code: 'reader_busy', retryable: true, paymentIntentId: 'pi_1' } as const;
const base = { providerRefs: { paymentIntentId: 'pi_1' }, receipt: {}, amountMinor: null, transport: 'network' };
const captured = { ...base, outcome: 'captured', amountMinor: 1250, failureReason: null };
const voidInput = { ...input, providerRefs: base.providerRefs };

describe('createServerTerminalDriver', () => {
  const client = {
    collect: vi.fn<ServerTerminalClient['collect']>(),
    status: vi.fn<ServerTerminalClient['status']>(),
    cancel: vi.fn<ServerTerminalClient['cancel']>(),
  };
  let driver: ReturnType<typeof createServerTerminalDriver>;
  beforeEach(async () => {
    vi.resetAllMocks();
    driver = createServerTerminalDriver({ provider, client, pollMs: 0 });
    await driver.connect!(reader, null);
  });

  it('authorized answer resolves captured with the payment intent', async () => {
    client.collect.mockResolvedValueOnce(authorized);
    expect(await driver.collect(input)).toEqual(captured);
    expect(client.collect).toHaveBeenNthCalledWith(1, request);
    expect(client.status).not.toHaveBeenCalled();
    expect(client.cancel).not.toHaveBeenCalled();
  });

  it('polls status while pending', async () => {
    client.collect.mockResolvedValueOnce(pending);
    client.status.mockResolvedValueOnce(pending).mockResolvedValueOnce(authorized);
    expect(await driver.collect(input)).toEqual(captured);
    expect(client.collect).toHaveBeenNthCalledWith(1, request);
    expect(client.status).toHaveBeenNthCalledWith(1, ref);
    expect(client.status).toHaveBeenNthCalledWith(2, ref);
  });

  it('a declined status resolves declined', async () => {
    client.collect.mockResolvedValueOnce(pending);
    client.status.mockResolvedValueOnce({ ...pending, state: 'declined', failureReason: 'card_declined' });
    expect(await driver.collect(input)).toEqual({ ...base, outcome: 'declined', failureReason: 'card_declined' });
    expect(client.collect).toHaveBeenNthCalledWith(1, request);
    expect(client.status).toHaveBeenNthCalledWith(1, ref);
  });

  it('retries a retryable refusal with the known payment intent', async () => {
    client.collect.mockResolvedValueOnce(busy).mockResolvedValueOnce(authorized);
    expect(await driver.collect(input)).toEqual(captured);
    expect(client.collect).toHaveBeenNthCalledWith(1, request);
    expect(client.collect).toHaveBeenNthCalledWith(2, withIntent);
  });

  it('gives up after the retries and cancels the known hold', async () => {
    client.collect.mockResolvedValue(busy);
    client.cancel.mockRejectedValueOnce(new Error('offline'));
    expect(await driver.collect(input)).toEqual({ ...base, outcome: 'declined', failureReason: 'reader_busy' });
    expect(client.collect).toHaveBeenCalledTimes(3);
    expect(client.collect).toHaveBeenNthCalledWith(1, request);
    expect(client.collect).toHaveBeenNthCalledWith(2, withIntent);
    expect(client.collect).toHaveBeenNthCalledWith(3, withIntent);
    expect(client.cancel).toHaveBeenCalledTimes(1);
    expect(client.cancel).toHaveBeenNthCalledWith(1, ref);
  });

  it('retries a thrown call, then rejects', async () => {
    const error = new Error('lost connection');
    client.collect.mockResolvedValueOnce(busy).mockResolvedValueOnce(pending);
    client.status.mockRejectedValue(error);
    await expect(driver.collect(input)).rejects.toBe(error);
    expect(client.collect).toHaveBeenNthCalledWith(1, request);
    expect(client.collect).toHaveBeenNthCalledWith(2, withIntent);
    expect(client.status).toHaveBeenCalledTimes(3);
    expect(client.status).toHaveBeenNthCalledWith(1, ref);
    expect(client.status).toHaveBeenNthCalledWith(2, ref);
    expect(client.status).toHaveBeenNthCalledWith(3, ref);
    expect(client.cancel).toHaveBeenCalledTimes(1);
    expect(client.cancel).toHaveBeenNthCalledWith(1, ref);
  });

  it('unknown_payment forgets the payment intent', async () => {
    client.collect.mockResolvedValueOnce(busy).mockResolvedValueOnce({ ok: false, code: 'unknown_payment' }).mockResolvedValueOnce(authorized);
    expect(await driver.collect(input)).toEqual({ ...base, providerRefs: {}, outcome: 'declined', failureReason: 'unknown_payment' });
    expect(await driver.collect(input)).toEqual(captured);
    expect(client.collect).toHaveBeenNthCalledWith(1, request);
    expect(client.collect).toHaveBeenNthCalledWith(2, withIntent);
    expect(client.collect).toHaveBeenNthCalledWith(3, request);
    expect(client.cancel).not.toHaveBeenCalled();
  });

  it('client_payment_id_reused cancels the hold before declining', async () => {
    client.collect.mockResolvedValueOnce(authorized).mockResolvedValueOnce({ ok: false, code: 'client_payment_id_reused' }).mockResolvedValueOnce(authorized);
    let finishCancel!: (answer: ServerTerminalAnswer) => void;
    client.cancel.mockImplementationOnce(() => new Promise(resolve => { finishCancel = resolve; }));
    expect(await driver.collect(input)).toEqual(captured);
    const collecting = driver.collect(input);
    await Promise.resolve();
    expect(client.cancel).toHaveBeenNthCalledWith(1, ref);
    await expect(driver.collect(input)).rejects.toThrow('Reader is in use');
    finishCancel({ ...pending, state: 'cancelled' });
    expect(await collecting).toEqual({ ...base, providerRefs: {}, outcome: 'declined', failureReason: 'client_payment_id_reused' });
    expect(await driver.collect(input)).toEqual(captured);
    expect(client.collect).toHaveBeenNthCalledWith(1, request);
    expect(client.collect).toHaveBeenNthCalledWith(2, withIntent);
    expect(client.collect).toHaveBeenNthCalledWith(3, request);
    expect(client.cancel).toHaveBeenCalledTimes(1);
  });

  it('payment_recorded and already_captured never cancel', async () => {
    for (const [index, code] of ['payment_recorded', 'already_captured'].entries()) {
      client.collect.mockResolvedValueOnce({ ok: false, code, paymentIntentId: 'pi_1' });
      expect(await driver.collect(input)).toEqual({ ...base, outcome: 'declined', failureReason: code });
      expect(client.collect).toHaveBeenNthCalledWith(index + 1, index === 0 ? request : withIntent);
    }
    expect(client.cancel).not.toHaveBeenCalled();
  });

  it('payment_cancelled resolves cancelled', async () => {
    client.collect.mockResolvedValueOnce({ ok: false, code: 'payment_cancelled', paymentIntentId: 'pi_1' }).mockResolvedValueOnce(authorized);
    expect(await driver.collect(input)).toEqual({ ...base, providerRefs: {}, outcome: 'cancelled', failureReason: 'payment_cancelled' });
    expect(await driver.collect(input)).toEqual(captured);
    expect(client.collect).toHaveBeenNthCalledWith(1, request);
    expect(client.collect).toHaveBeenNthCalledWith(2, request);
    expect(client.cancel).not.toHaveBeenCalled();
  });

  it('a non-retryable refusal is not retried', async () => {
    client.collect.mockResolvedValueOnce({ ok: false, code: 'store_configuration', message: 'Not configured' });
    expect(await driver.collect(input)).toEqual({ ...base, providerRefs: {}, outcome: 'declined', failureReason: 'store_configuration' });
    expect(client.collect).toHaveBeenCalledTimes(1);
    expect(client.collect).toHaveBeenNthCalledWith(1, request);
    expect(client.cancel).not.toHaveBeenCalled();
  });

  it('an unrecognized server state is not a capture', async () => {
    client.collect.mockResolvedValueOnce({ ...pending, state: 'captured' } as unknown as ServerTerminalAnswer);
    expect(await driver.collect(input)).toEqual({ ...base, outcome: 'declined', failureReason: 'invalid_answer' });
    expect(client.collect).toHaveBeenNthCalledWith(1, request);
  });

  it('cancel asks the server and reports what it answers', async () => {
    client.collect.mockResolvedValueOnce(pending).mockResolvedValueOnce(pending);
    client.status.mockResolvedValueOnce({ ...pending, state: 'cancelled' }).mockResolvedValueOnce(authorized);
    client.cancel.mockResolvedValue(authorized);
    const first = driver.collect(input);
    await driver.cancel!();
    await driver.cancel!();
    expect(await first).toEqual({ ...base, outcome: 'cancelled', failureReason: null });
    const second = driver.collect(input);
    await driver.disconnect!();
    expect(await second).toEqual(captured);
    expect(driver.status$.get()).toEqual({ connection: 'disconnected', reader: null });
    expect(client.collect).toHaveBeenNthCalledWith(1, request);
    expect(client.collect).toHaveBeenNthCalledWith(2, withIntent);
    expect(client.cancel).toHaveBeenCalledTimes(2);
    expect(client.cancel).toHaveBeenNthCalledWith(1, ref);
    expect(client.cancel).toHaveBeenNthCalledWith(2, ref);
    expect(client.status).toHaveBeenNthCalledWith(1, ref);
    expect(client.status).toHaveBeenNthCalledWith(2, ref);
  });

  it('stops polling at maxPolls and cancels', async () => {
    driver = createServerTerminalDriver({ provider, client, pollMs: 0, maxPolls: 1 });
    await driver.connect!(reader, null);
    client.collect.mockResolvedValueOnce(pending);
    client.status.mockResolvedValueOnce(pending);
    client.cancel.mockResolvedValueOnce(authorized);
    expect(await driver.collect(input)).toEqual({ ...base, outcome: 'cancelled', failureReason: 'timed_out' });
    expect(client.collect).toHaveBeenNthCalledWith(1, request);
    expect(client.status).toHaveBeenCalledTimes(1);
    expect(client.status).toHaveBeenNthCalledWith(1, ref);
    expect(client.cancel).toHaveBeenCalledTimes(1);
    expect(client.cancel).toHaveBeenNthCalledWith(1, ref);
  });

  it('refuses without a reader or while collecting', async () => {
    await driver.disconnect!();
    await expect(driver.collect(input)).rejects.toThrow('No reader connected');
    await driver.connect!(reader, null);
    client.collect.mockResolvedValueOnce(pending);
    client.status.mockResolvedValueOnce(authorized);
    const collecting = driver.collect(input);
    await expect(driver.collect(input)).rejects.toThrow('Reader is in use');
    expect(await collecting).toEqual(captured);
    expect(client.collect).toHaveBeenCalledTimes(1);
    expect(client.collect).toHaveBeenNthCalledWith(1, request);
    expect(client.status).toHaveBeenNthCalledWith(1, ref);
  });

  it('void cancels the payment intent', async () => {
    client.collect.mockResolvedValueOnce(authorized);
    const collected = await driver.collect(input);
    expect(collected).toEqual(captured);
    expect(client.collect).toHaveBeenNthCalledWith(1, request);
    client.cancel.mockResolvedValueOnce({ ...pending, state: 'cancelled' });
    expect(await driver.void!({ ...voidInput, providerRefs: collected.providerRefs })).toEqual({ ok: true });
    expect(client.cancel).toHaveBeenNthCalledWith(1, ref);
  });

  it('void reports a missing intent, unexpected state, refusal or throw', async () => {
    expect(await driver.void!({ ...voidInput, providerRefs: {} })).toEqual({ ok: false, reason: 'no_payment_intent' });
    expect(client.cancel).not.toHaveBeenCalled();
    client.cancel.mockResolvedValueOnce(authorized).mockResolvedValueOnce({ ok: false, code: 'already_captured' }).mockRejectedValueOnce(new Error('offline'));
    for (const [index, reason] of ['authorized', 'already_captured', 'offline'].entries()) {
      expect(await driver.void!(voidInput)).toEqual({ ok: false, reason });
      expect(client.cancel).toHaveBeenNthCalledWith(index + 1, ref);
    }
  });

  it('declares server only', () => {
    const registry = createPaymentDriverRegistry();
    registry.register(driver);
    expect(driver.captureModes).toEqual(['server']);
    expect(driverForMethod(registry, method)).toBe(driver);
    expect(driverForMethod(registry, { ...method, capture: { ...method.capture, mode: 'device' } })).toBeUndefined();
  });

  it('collectTerminalLeg records a server leg as captured', async () => {
    const sale = {
      addTender: vi.fn(() => 'leg-1'), tenderAmount: () => 1250, setTenderStatus: vi.fn(() => true),
      markPartialTender: vi.fn(), voidTender: vi.fn(),
    };
    client.collect.mockResolvedValueOnce(authorized);
    const result = await collectTerminalLeg({ ...input, sale, driver });
    expect(result.outcome).toBe('captured');
    expect(result.collect).toEqual(captured);
    expect(sale.addTender).toHaveBeenNthCalledWith(1, { method: 'external', methodId: method.id, amountMinor: 1250, status: 'pending', captureMode: 'server' });
    expect(sale.setTenderStatus).toHaveBeenNthCalledWith(1, 'leg-1', 'captured');
    expect(client.collect).toHaveBeenNthCalledWith(1, request);
  });
});
