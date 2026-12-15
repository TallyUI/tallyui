import { describe, expect, it, vi } from 'vitest';
import { checkVendureChannelCurrency, checkVendureCurrencyPrecision, vendureChannelCurrency, VendureChannelCurrencyError, VendureCurrencyPrecisionError } from './index';
import { checkVendureMoneyPrecision, createVendureConnector, toIsoMinor, toVendureStoreOrder, VendureMoneyPrecisionError, vendureMoneyPrecision } from './index';

describe('toIsoMinor', () => {
  it.each([
    [1299, 2, 2, 1299],
    [19950, 2, 0, 200], [-19950, 2, 0, -200], [19990, 2, 0, 200], [19949, 2, 0, 199],
    [1234, 2, 3, 12340],
    [12345, 3, 2, 1235], [-12345, 3, 2, -1235], [12344, 3, 2, 1234],
    [1234, 3, 3, 1234], [19990, 3, 0, 20],
  ])('converts %i at precision %i to exponent %i as %i', (amount, precision, exponent, expected) => {
    expect(toIsoMinor(amount, precision, exponent)).toBe(expected);
  });

  it.each([[1.5, 2, 2], [Number.MAX_SAFE_INTEGER, 2, 3], [1, -1, 2], [1, 9, 2], [1, 2, 9]])(
    'rejects invalid conversion (%s, %i, %i)', (amount, precision, exponent) => {
      expect(() => toIsoMinor(amount, precision, exponent)).toThrow(RangeError);
    },
  );
});

describe('Vendure store money precision', () => {
  function settings(serverConfig: object | null) {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(Response.json({ data: { globalSettings: { serverConfig } } }));
    return { connectorId: 'vendure', baseUrl: 'https://vendure.test', headers: {}, fetch };
  }

  it('reads the strategy precision from global settings', async () => {
    const context = settings({ moneyStrategyPrecision: 3 });
    await expect(vendureMoneyPrecision(context)).resolves.toBe(3);
    expect(JSON.parse(context.fetch.mock.calls[0][1]!.body as string).query).toContain('moneyStrategyPrecision');
  });

  it.each(['EUR', undefined, '', 'eur'])('reads only an uppercase channel currency: %s', async defaultCurrencyCode => {
    const context = settings(null);
    context.fetch.mockResolvedValue(Response.json({ data: { activeChannel: { defaultCurrencyCode } } }));
    const code = vendureChannelCurrency(context);
    if (defaultCurrencyCode === 'EUR') await expect(code).resolves.toBe('EUR');
    else await expect(code).rejects.toThrow('Vendure sent an unexpected channel currency');
    expect(JSON.parse(context.fetch.mock.calls[0][1]!.body as string).query).toBe('query { activeChannel { defaultCurrencyCode } }');
  });
  it('refuses a currency that needs more digits than the store keeps', () => {
    const check = () => checkVendureCurrencyPrecision('KWD', 2);
    expect(check).toThrow(VendureCurrencyPrecisionError);
    expect(check).toThrow("This store keeps KWD to 2 decimal places; KWD needs 3. Set the store's money precision to 3.");
  });
  it.each([['KWD', 3], ['EUR', 2], ['JPY', 2]] as const)('accepts %s at precision %i', (currency, precision) => {
    expect(() => checkVendureCurrencyPrecision(currency, precision)).not.toThrow();
  });
  it('refuses a changed channel currency', () => {
    expect(() => checkVendureChannelCurrency('EUR', 'EUR')).not.toThrow();
    const check = () => checkVendureChannelCurrency('EUR', 'USD');
    expect(check).toThrow(VendureChannelCurrencyError);
    expect(check).toThrow(expect.objectContaining({ stored: 'EUR', live: 'USD', message: 'This Vendure channel now uses USD instead of EUR. Sync is stopped so money is not misread: sign in to the store again.' }));
  });

  it.each([{}, { moneyStrategyPrecision: null }, null])('defaults an absent precision to two', async (config) => {
    await expect(vendureMoneyPrecision(settings(config))).resolves.toBe(2);
  });

  it.each(['2', 2.5, -1])('rejects invalid store precision %s', async (moneyStrategyPrecision) => {
    await expect(vendureMoneyPrecision(settings({ moneyStrategyPrecision }))).rejects.toThrow('Vendure sent an unexpected moneyStrategyPrecision');
  });

  it('signals a precision change with the stored and live values', () => {
    expect(() => checkVendureMoneyPrecision(2, 2)).not.toThrow();
    const check = () => checkVendureMoneyPrecision(2, 3);
    expect(check).toThrow(VendureMoneyPrecisionError);
    expect(check).toThrow(expect.objectContaining({ stored: 2, live: 3, message: expect.stringContaining('3 decimal places instead of 2') }));
  });

  it.each([2.5, -1])('rejects invalid connector precision %s', (moneyPrecision) => {
    expect(() => createVendureConnector({ moneyPrecision })).toThrow(RangeError);
  });

  it('leaves an XXX amount unchanged', () => {
    const doc = { variants: [{ id: '1', price: 12345, currencyCode: 'XXX' }] };
    expect(createVendureConnector({ moneyPrecision: 3 }).traits.product.getPrices(doc)).toEqual([{ amount: 12345, currency: 'XXX', kind: 'base' }]);

    const order = {
      id: '20', code: 'ORDER-20', state: 'PaymentSettled', active: false,
      orderPlacedAt: '2026-01-03T10:00:00.000Z', updatedAt: '2026-01-03T10:01:00.000Z',
      currencyCode: 'XXX', totalQuantity: 0, total: 12345, totalWithTax: 12345, customer: null,
      lines: [], shippingLines: [], surcharges: [], subTotal: 12345, subTotalWithTax: 12345, shipping: 0, shippingWithTax: 0,
      taxSummary: [], discounts: [], couponCodes: [],
    };
    expect(toVendureStoreOrder(order, false, 3).totalMinor).toBe(12345);
  });

  it('keeps the reconcile fingerprint in raw Vendure units', () => {
    const doc = { variants: [{ id: '1', currencyCode: 'USD', price: 12345, priceWithTax: 13000 }] };
    const fingerprint = createVendureConnector().reconcile!.prices!.fingerprint(doc);
    expect(createVendureConnector({ moneyPrecision: 3 }).reconcile!.prices!.fingerprint(doc)).toBe(fingerprint);
  });
});
