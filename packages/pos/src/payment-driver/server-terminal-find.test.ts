import { paymentMethodOf, type ServerTerminalClient } from '@tallyui/core';
import { beforeEach, expect, it, vi } from 'vitest';
import { uuidv7 } from '../pos-order/uuidv7';
import { collectTerminalLeg, settleTerminalLeg } from './collect-terminal-leg';
import { PaymentStateUnknownError } from './payment-state-unknown';
import { createServerTerminalDriver } from './server-terminal-driver';

const provider = 'stripe_terminal';
const method = { ...paymentMethodOf('external'), capture: { mode: 'server', provider, hardware: null } };
const input = { legId: 'leg-1', amountMinor: 1250, currency: 'AUD', transport: 'network', providerRefs: {} } as const;
const providerRefs = { paymentIntentId: 'pi_9' };
const pending = { ok: true, state: 'pending', ...providerRefs } as const;
const authorized = { ...pending, state: 'authorized' } as const;
const unknownPayment = { ok: false, code: 'unknown_payment' } as const;
const timestamp = 1_700_000_000_000;
const oldLeg = { ...input, legId: uuidv7(timestamp - 120_000) };
const client = {
  collect: vi.fn<ServerTerminalClient['collect']>(), status: vi.fn<ServerTerminalClient['status']>(),
  cancel: vi.fn<ServerTerminalClient['cancel']>(), find: vi.fn<NonNullable<ServerTerminalClient['find']>>(),
};
const sale = {
  tenderAmount: () => input.amountMinor, setTenderIntent: vi.fn(() => true), barTenderCapture: vi.fn(() => true),
  addTender: vi.fn(), markPartialTender: vi.fn(), setTenderStatus: vi.fn(), voidTender: vi.fn(),
};
const leg = { id: input.legId, amountMinor: input.amountMinor, method: 'external', captureMode: 'server', status: 'pending' } as const;
const held = { leg, method, currency: input.currency, transport: input.transport, sale };
let now: number;
let driver: ReturnType<typeof createServerTerminalDriver>;

beforeEach(() => {
  vi.resetAllMocks();
  now = timestamp;
  driver = createServerTerminalDriver({ provider, client, now: () => now, pollMs: 0 });
});

async function expectUnknown(read: Promise<unknown>, paymentIntentId?: string, notFound = false, captureBarred = false) {
  await expect(read).rejects.toBeInstanceOf(PaymentStateUnknownError);
  await expect(read).rejects.toMatchObject({ paymentIntentId, notFound, captureBarred, code: 'payment_state_unknown' });
}

it('F1: no intent and no find keeps the leg unknown without any client calls', async () => {
  const { collect, status, cancel } = client;
  const legacy = createServerTerminalDriver({ provider, client: { collect, status, cancel } });
  await expectUnknown(legacy.settle!(input));
  for (const call of [collect, status, cancel]) expect(call).not.toHaveBeenCalled();
});

it('F2: a known intent uses status, never find', async () => {
  client.status.mockResolvedValue(authorized);
  await driver.settle!({ ...input, providerRefs });
  expect(client.status.mock.calls).toEqual([[{ clientPaymentId: input.legId, ...providerRefs }]]);
  expect(client.find).not.toHaveBeenCalled();
});

it('F3: find authorization captures the leg amount and reports the learned intent', async () => {
  client.find.mockResolvedValue(authorized);
  await expect(driver.settle!(input)).resolves.toMatchObject({ outcome: 'captured', amountMinor: input.amountMinor, providerRefs });
  expect(client.find.mock.calls).toEqual([[input.legId]]);
});

it('F4: find authorization reports the server amount instead of the leg amount', async () => {
  client.find.mockResolvedValue({ ...authorized, amountMinor: 0 });
  await expect(driver.settle!(input)).resolves.toMatchObject({ outcome: 'captured', amountMinor: 0 });
});

it('F5: status authorization reports the server amount instead of the leg amount', async () => {
  client.status.mockResolvedValue({ ...authorized, amountMinor: 1000 });
  await expect(driver.settle!({ ...input, providerRefs })).resolves.toMatchObject({ outcome: 'captured', amountMinor: 1000 });
});

it('F6: pending find keeps the leg unknown with the learned intent', async () => {
  client.find.mockResolvedValue(pending);
  await expectUnknown(driver.settle!(input), 'pi_9');
});

it.each([
  [{ ...pending, state: 'declined' }, 'declined', 'declined'],
  [{ ...pending, state: 'cancelled' }, 'cancelled', null],
  [{ ok: false, code: 'payment_cancelled', ...providerRefs }, 'cancelled', 'payment_cancelled'],
] as const)('F7: find maps %j to the same result as status', async (answer, outcome, failureReason) => {
  client.find.mockResolvedValue(answer);
  await expect(driver.settle!(input)).resolves.toEqual({ outcome, failureReason, amountMinor: null, providerRefs, receipt: {}, transport: input.transport });
});

it.each([60_000, 120_000])('F8: unknown_payment is not found at age %i ms when find answers', async age => {
  now = timestamp - age;
  const legId = uuidv7(now);
  client.find.mockImplementation(async () => { now = timestamp; return unknownPayment; });
  await expectUnknown(driver.settle!({ ...input, legId }), undefined, true);
});

it('F9: unknown_payment at age 59,999 ms is not definitive', async () => {
  client.find.mockResolvedValue(unknownPayment);
  await expectUnknown(driver.settle!({ ...input, legId: uuidv7(timestamp - 59_999) }));
});

it('F10: unknown_payment for a non-UUIDv7 id is not definitive', async () => {
  client.find.mockResolvedValue(unknownPayment);
  await expectUnknown(driver.settle!(input));
});

it('F11: unknown_payment with an intent keeps the intent and is not definitive', async () => {
  client.find.mockResolvedValue({ ...unknownPayment, ...providerRefs });
  await expectUnknown(driver.settle!(oldLeg), 'pi_9');
});

it('F12: a thrown find leaves the payment unknown without an intent', async () => {
  client.find.mockRejectedValue(new Error('offline'));
  await expectUnknown(driver.settle!(oldLeg));
  expect(client.find).toHaveBeenCalledTimes(1);
});

it('F13: reader_busy from find remains unknown without retrying', async () => {
  client.find.mockResolvedValue({ ok: false, code: 'reader_busy', retryable: true });
  await expectUnknown(driver.settle!(oldLeg));
  expect(client.find).toHaveBeenCalledTimes(1);
});

it('F14: find authorization cannot capture a barred leg', async () => {
  client.find.mockResolvedValue(authorized);
  await expectUnknown(driver.settle!({ ...input, captureBarred: true }), 'pi_9', false, true);
});

it('F15: a held leg records the intent from a pending find and stays held', async () => {
  client.find.mockResolvedValue(pending);
  await expect(settleTerminalLeg({ ...held, driver })).resolves.toMatchObject({ outcome: 'held', failureReason: 'payment_state_unknown' });
  expect(sale.setTenderIntent.mock.calls).toEqual([[input.legId, 'pi_9']]);
});

it('F16: the intent write precedes barring capture even if the write throws', async () => {
  client.cancel.mockRejectedValue(new Error('offline'));
  await driver.void!({ ...input, providerRefs });
  client.find.mockResolvedValue(pending);
  sale.setTenderIntent.mockImplementationOnce(() => { throw new Error('write failed'); });
  await expect(settleTerminalLeg({ ...held, driver })).resolves.toMatchObject({ outcome: 'held', failureReason: 'payment_state_unknown' });
  expect(sale.setTenderIntent.mock.calls).toEqual([[input.legId, 'pi_9']]);
  expect(sale.barTenderCapture.mock.calls).toEqual([[input.legId]]);
  expect(sale.setTenderIntent.mock.invocationCallOrder[0]).toBeLessThan(sale.barTenderCapture.mock.invocationCallOrder[0]);
});

it('F17: a held leg already carrying the same intent does not write it again', async () => {
  client.status.mockResolvedValue(pending);
  await expect(settleTerminalLeg({ ...held, driver, leg: { ...leg, ...providerRefs } })).resolves.toMatchObject({ outcome: 'held', failureReason: 'payment_state_unknown' });
  expect(sale.setTenderIntent).not.toHaveBeenCalled();
});

it('F18: collect reports the server amount from an authorized status answer', async () => {
  await driver.connect!({ id: 'tmr_1', label: 'Front', transport: input.transport }, null);
  client.collect.mockResolvedValue(pending);
  client.status.mockResolvedValue({ ...authorized, amountMinor: 1300 });
  await expect(driver.collect({ ...input, method, handoff: null, tipEligibleMinor: null })).resolves.toMatchObject({ outcome: 'captured', amountMinor: 1300 });
  expect(client.find).not.toHaveBeenCalled();
});

it('D1: declares lookup only when the client has find', () => {
  expect(driver.capabilities.lookup).toBe(true);
  const { collect, status, cancel } = client;
  expect(createServerTerminalDriver({ provider, client: { collect, status, cancel } }).capabilities).not.toHaveProperty('lookup');
});

it('D2: records the server intent even when the capture amount is invalid', async () => {
  sale.addTender.mockReturnValue('leg id');
  const collect = vi.fn<typeof driver.collect>().mockResolvedValue({ outcome: 'captured', amountMinor: -1, providerRefs: { paymentIntentId: 'pi_5' }, receipt: {}, transport: 'network' });
  const reply = await collectTerminalLeg({ ...input, driver: { ...driver, collect }, sale, method });
  expect(sale.setTenderIntent).toHaveBeenCalledExactlyOnceWith('leg id', 'pi_5');
  expect(reply.failureReason).toBe('invalid_amount');
});
