import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { firstValueFrom } from 'rxjs';
import type { TaxContext } from '../tax/types';
import { couponPricingBasis, createOrderBuilder } from './order-builder';

const taxContext: TaxContext = {
  getTaxRatePpm: () => 100000,
  pricesIncludeTax: false,
};
const options = { currency: 'USD', taxContext };
const line = { productId: 'p1', name: 'Item', unitPrice: { amount: 800, currency: 'USD' } };
const nine = '2026-12-01T09:00:00.000Z';
const eleven = '2026-12-01T11:00:00.000Z';
const thirteen = '2026-12-01T13:00:00.000Z';

describe('cart restart', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(nine));
  });
  afterEach(() => { vi.useRealTimers(); });

  it('starts the sale when the first line is added', async () => {
    const builder = createOrderBuilder(options);
    vi.setSystemTime(new Date(eleven));
    builder.addLine(line);
    expect((await firstValueFrom(builder.order$)).createdAt).toBe(eleven);
  });

  it('keeps the first line’s time when adding a second line', async () => {
    const builder = createOrderBuilder(options);
    vi.setSystemTime(new Date(eleven));
    builder.addLine(line);
    vi.setSystemTime(new Date('2026-12-01T11:30:00Z'));
    builder.addLine({ ...line, productId: 'p2' });
    expect((await firstValueFrom(builder.order$)).createdAt).toBe(eleven);
  });

  it('restarts on the next line after clearing the cart', async () => {
    const builder = createOrderBuilder(options);
    vi.setSystemTime(new Date(eleven));
    const id = builder.addLine(line);
    vi.setSystemTime(new Date('2026-12-01T12:00:00Z'));
    builder.updateQuantity(id, 0);
    vi.setSystemTime(new Date(thirteen));
    builder.addLine(line);
    expect((await firstValueFrom(builder.order$)).createdAt).toBe(thirteen);
  });

  it.each(['addFee', 'addShipping'] as const)('%s starts an empty cart', async (add) => {
    const builder = createOrderBuilder(options);
    vi.setSystemTime(new Date(eleven));
    builder[add]({ name: 'Charge', amountMinor: 100 });
    expect((await firstValueFrom(builder.order$)).createdAt).toBe(eleven);
  });

  it.each(['addFee', 'addShipping'] as const)('keeps the time of a first %s when the first line follows', async (add) => {
    const builder = createOrderBuilder(options);
    vi.setSystemTime(new Date(eleven));
    builder[add]({ name: 'Charge', amountMinor: 100 });
    vi.setSystemTime(new Date('2026-12-01T11:20:00Z'));
    builder.addLine(line);
    expect((await firstValueFrom(builder.order$)).createdAt).toBe(eleven);
  });

  it.each(['coupon', 'note'])('starts at the first line even with a %s', async (entry) => {
    const builder = createOrderBuilder(options);
    vi.setSystemTime(new Date('2026-12-01T10:00:00Z'));
    if (entry === 'note') builder.setNote('Pickup');
    else builder.setCoupons(['a'], { kind: 'store-priced', basis: couponPricingBasis(await firstValueFrom(builder.order$)),
      priced: new Map([['a', { couponId: 'id-a', lines: [] }]]) });
    vi.setSystemTime(new Date(eleven));
    builder.addLine(line);
    expect((await firstValueFrom(builder.order$)).createdAt).toBe(eleven);
  });

  it.each(['payment', 'rounding part'])('keeps the time after clearing lines with a %s', async (entry) => {
    const builder = createOrderBuilder(options);
    vi.setSystemTime(new Date(eleven));
    const id = builder.addLine(line);
    if (entry === 'payment') builder.addPayment({ method: 'cash', amountMinor: 100 });
    else builder.addCashRounding({ paymentId: 'p', minor: 1 });
    builder.updateQuantity(id, 0);
    vi.setSystemTime(new Date(thirteen));
    builder.addLine(line);
    expect((await firstValueFrom(builder.order$)).createdAt).toBe(eleven);
  });

  it('keeps the stored time when restoring a line by id', async () => {
    const createdAt = '2026-01-01T00:00:00.000Z';
    const builder = createOrderBuilder({ ...options, createdAt });
    builder.addLine({ ...line, id: 'stored-line' });
    expect((await firstValueFrom(builder.order$)).createdAt).toBe(createdAt);
  });

  it.each([
    { storeOrder: { id: '41', revision: '1' } },
    { afterClose: { sessionId: 's', createdAt: nine, payments: [], taxMinor: 0, fees: [], shipping: [] } },
    { reopenedFor: 'unknown_variant' as const },
  ])('keeps the time when adding a new line with %j', async (saved) => {
    const builder = createOrderBuilder({ ...options, ...saved });
    vi.setSystemTime(new Date(eleven));
    builder.addLine(line);
    expect((await firstValueFrom(builder.order$)).createdAt).toBe(nine);
  });

  it('keeps the original time after refusing a line', async () => {
    const builder = createOrderBuilder(options);
    vi.setSystemTime(new Date(eleven));
    expect(() => builder.addLine({ ...line, unitPrice: { amount: 800, currency: 'EUR' } }))
      .toThrow('Line currency must match USD');
    builder.setNote('Emit a fresh order');
    expect((await firstValueFrom(builder.order$)).createdAt).toBe(nine);
  });
});
