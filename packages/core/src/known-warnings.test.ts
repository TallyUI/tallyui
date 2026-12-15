import { describe, expect, it } from 'vitest';
import { knownWarnings } from './known-warnings';

describe('knownWarnings', () => {
  const cashierWarning = { code: 'cashier_check_refused', cashierCheckId: 'chk_1', reason: 'expired' };
  it('rebuilds cashier_check_refused from its known keys', () => {
    expect(knownWarnings([{ ...cashierWarning, extra: true }])).toStrictEqual([cashierWarning]);
  });

  it.each([{ ...cashierWarning, cashierCheckId: '' }, { ...cashierWarning, cashierCheckId: 'x'.repeat(256) },
    { ...cashierWarning, cashierCheckId: 7 }, { ...cashierWarning, reason: '' }, { ...cashierWarning, reason: 'x'.repeat(256) },
    { code: cashierWarning.code, cashierCheckId: 'chk_1' }])('drops malformed cashier_check_refused %j', warning => {
    expect(knownWarnings([warning])).toEqual([]);
  });

  describe('capture warnings', () => {
    for (const variant of [{ code: 'payment_capture_failed', holdReleased: false }, { code: 'payment_capture_uncertain' }]) {
      const clientPaymentId = 'c'.repeat(64);
      const paymentIntentId = 'p'.repeat(255);
      const warning = { ...variant, clientPaymentId, paymentIntentId };
      it(`keeps ${variant.code} rebuilt from known keys`, () => {
        expect(knownWarnings([{ holdReleased: true, extra: true, ...warning }])).toStrictEqual([warning]);
      });
      it.each([
        ['missing clientPaymentId', { ...variant, paymentIntentId }],
        ['non-string clientPaymentId', { ...warning, clientPaymentId: 1 }],
        ['empty clientPaymentId', { ...warning, clientPaymentId: '' }],
        ['long clientPaymentId', { ...warning, clientPaymentId: 'c'.repeat(65) }],
        ['missing paymentIntentId', { ...variant, clientPaymentId }],
        ['non-string paymentIntentId', { ...warning, paymentIntentId: 1 }],
        ['empty paymentIntentId', { ...warning, paymentIntentId: '' }],
        ['long paymentIntentId', { ...warning, paymentIntentId: 'p'.repeat(256) }],
        ...(variant.code === 'payment_capture_failed' ? [
          ['missing holdReleased', { code: variant.code, clientPaymentId, paymentIntentId }],
          ['non-boolean holdReleased', { ...warning, holdReleased: 'false' }],
        ] satisfies [string, unknown][] : []),
      ])(`drops ${variant.code} with %s`, (_reason, value) => {
        expect(knownWarnings([value])).toEqual([]);
      });
    }
  });

  it('keeps a total_mismatch without bridgeMinor', () => {
    const warning = { code: 'total_mismatch', expectedMinor: 1200, serverMinor: 1000 };
    expect(knownWarnings([warning])).toEqual([warning]);
  });

  it('keeps a total_mismatch with bridgeMinor', () => {
    const warning = { code: 'total_mismatch', expectedMinor: 1200, serverMinor: 1195, bridgeMinor: 5 };
    expect(knownWarnings([warning])).toEqual([warning]);
  });

  it('keeps an insufficient_stock warning', () => {
    const warning = { code: 'insufficient_stock', variantId: 'blue', quantity: 1 };
    expect(knownWarnings([warning])).toEqual([warning]);
  });

  const stockWarnings = (quantity: number) => [{ code: 'insufficient_stock', variantId: 'blue', quantity }];
  it('keeps a fractional shortfall for v16', () => {
    expect(knownWarnings(stockWarnings(0.5), 16)).toEqual(stockWarnings(0.5));
  });
  it('drops fractional shortfalls without v16', () => {
    expect(knownWarnings(stockWarnings(0.5))).toEqual([]);
    expect(knownWarnings(stockWarnings(0.5), 15)).toEqual([]);
  });
  it.each([0, 1.0000001, -0.5, 1e-13])('drops invalid stock quantity %s at v16', quantity => {
    expect(knownWarnings(stockWarnings(quantity), 16)).toEqual([]);
  });
  it('still drops whole stock quantities outside the safe integers', () => {
    expect(knownWarnings(stockWarnings(2 ** 53))).toEqual([]);
    expect(knownWarnings(stockWarnings(2 ** 53), 16)).toEqual([]);
  });

  it('keeps a tax_rate_mismatch warning', () => {
    const warning = { code: 'tax_rate_mismatch', ratePpm: 200000, expectedMinor: 120, serverMinor: 100 };
    expect(knownWarnings([warning])).toEqual([warning]);
  });

  it('drops an unknown code', () => {
    expect(knownWarnings([{ code: 'future_code', foo: 'bar' }])).toEqual([]);
  });

  it.each([
    { code: 'total_mismatch', expectedMinor: 1200, serverMinor: '1' },
    { code: 'insufficient_stock', variantId: 'blue', quantity: 0 },
    { code: 'insufficient_stock', variantId: '', quantity: 1 },
    { code: 'tax_rate_mismatch', ratePpm: 200000, expectedMinor: 120, serverMinor: '1' },
  ])('drops a known code with a wrong field type: %j', (warning) => {
    expect(knownWarnings([warning])).toEqual([]);
  });

  it.each([null, [], 'x'])('drops a non-object %j', (item) => {
    expect(knownWarnings([item])).toEqual([]);
  });

  it.each([{}, 'x', null])('returns [] for a non-array value: %j', (value) => {
    expect(knownWarnings(value)).toEqual([]);
  });

  it.each([
    { bridgeMinor: null, label: 'null' },
    { bridgeMinor: 1.5, label: 'not a safe integer' },
    { bridgeMinor: 0, label: 'zero' },
    { bridgeMinor: 3, label: "inconsistent with expectedMinor - serverMinor" },
  ])('keeps a total_mismatch without bridgeMinor when it is $label', ({ bridgeMinor }) => {
    const warning = { code: 'total_mismatch', expectedMinor: 1200, serverMinor: 1195, bridgeMinor };
    expect(knownWarnings([warning])).toEqual([{ code: 'total_mismatch', expectedMinor: 1200, serverMinor: 1195 }]);
  });

  it('drops a tax_rate_mismatch with a negative ratePpm', () => {
    const warning = { code: 'tax_rate_mismatch', ratePpm: -1, expectedMinor: 120, serverMinor: 100 };
    expect(knownWarnings([warning])).toEqual([]);
  });

  it('keeps a tax_rate_mismatch with ratePpm: 0', () => {
    const warning = { code: 'tax_rate_mismatch', ratePpm: 0, expectedMinor: 120, serverMinor: 100 };
    expect(knownWarnings([warning])).toEqual([warning]);
  });

  it('keeps a customer_ignored warning', () => {
    const warning = { code: 'customer_ignored', customerId: 'cus_1' };
    expect(knownWarnings([warning])).toEqual([warning]);
  });

  it('keeps a customer_ignored without its extra reason', () => {
    const warning = { code: 'customer_ignored', customerId: 'cus_1', reason: 'unknown' };
    expect(knownWarnings([warning])).toEqual([{ code: 'customer_ignored', customerId: 'cus_1' }]);
  });

  it.each(['', 'c'.repeat(65), 1, null, undefined])('drops a customer_ignored with customerId %j', (customerId) => {
    expect(knownWarnings([{ code: 'customer_ignored', customerId }])).toEqual([]);
  });

  it('keeps a customer_ignored with a 64-character customerId', () => {
    const warning = { code: 'customer_ignored', customerId: 'c'.repeat(64) };
    expect(knownWarnings([warning])).toEqual([warning]);
  });

  it('keeps a register_session_unknown and drops extra keys', () => {
    const warning = { code: 'register_session_unknown', sessionId: 's'.repeat(64) };
    expect(knownWarnings([{ ...warning, extra: true }])).toEqual([warning]);
  });

  it.each([{ sessionId: '' }, { sessionId: 's'.repeat(65) }, {}])(
    'drops a register_session_unknown with invalid sessionId: %j', (fields) => {
      expect(knownWarnings([{ code: 'register_session_unknown', ...fields }])).toEqual([]);
    },
  );

  const subtotal = { field: 'subtotalMinor', tillMinor: 1050, serverMinor: 1000 };
  const tax = { field: 'taxMinor', tillMinor: 210, serverMinor: 200 };
  const discount = { field: 'discountMinor', tillMinor: 0, serverMinor: 50 };

  it('keeps a figures_mismatch with one entry, and with three', () => {
    const one = { code: 'figures_mismatch', fields: [subtotal] };
    const three = { code: 'figures_mismatch', fields: [subtotal, tax, discount] };
    expect(knownWarnings([one, three])).toEqual([one, three]);
  });

  it.each([
    ['an empty fields', []],
    ['a non-array fields', { 0: subtotal }],
    ['an empty field name', [{ ...subtotal, field: '' }]],
    ['a non-string field name', [{ ...subtotal, field: 1 }]],
    ['a repeated field name', [subtotal, { ...subtotal, tillMinor: 1100 }]],
    ['a non-integer tillMinor', [subtotal, { ...tax, tillMinor: 210.5 }]],
    ['a non-integer serverMinor', [{ ...tax, serverMinor: '200' }]],
    ['equal values', [subtotal, { ...tax, serverMinor: 210 }]],
    ['a non-object entry', [subtotal, null]],
  ])('drops a whole figures_mismatch with %s', (_label, fields) => {
    expect(knownWarnings([{ code: 'figures_mismatch', fields }])).toEqual([]);
  });

  it('keeps a figures_mismatch entry whose field name it does not know, from a newer store', () => {
    const warning = { code: 'figures_mismatch', fields: [subtotal, { field: 'grandTotalMinor', tillMinor: 100, serverMinor: 200 }] };
    expect(knownWarnings([warning])).toEqual([warning]);
  });

  it('drops extra keys in a figures_mismatch entry', () => {
    const warning = { code: 'figures_mismatch', fields: [{ ...tax, currency: 'EUR' }], extra: 1 };
    expect(knownWarnings([warning])).toEqual([{ code: 'figures_mismatch', fields: [tax] }]);
  });

  it('strips extra fields', () => {
    const warning = { code: 'insufficient_stock', variantId: 'blue', quantity: 1, extra: 'nope' };
    expect(knownWarnings([warning])).toEqual([{ code: 'insufficient_stock', variantId: 'blue', quantity: 1 }]);
  });

  it('returns [] for undefined', () => {
    expect(knownWarnings(undefined)).toEqual([]);
  });

  it('keeps order', () => {
    const stock = { code: 'insufficient_stock', variantId: 'blue', quantity: 1 };
    const total = { code: 'total_mismatch', expectedMinor: 1200, serverMinor: 1000 };
    const tax = { code: 'tax_rate_mismatch', ratePpm: 200000, expectedMinor: 120, serverMinor: 100 };
    expect(knownWarnings([stock, total, tax])).toEqual([stock, total, tax]);
  });

  describe('line_figures_mismatch', () => {
    const lineTotal = { lineId: 'l1', field: 'totalMinor', tillMinor: 1000, serverMinor: 990 };
    const lineTax = { lineId: 'l2', field: 'taxMinor', tillMinor: 100, serverMinor: 99 };
    const lineFigures = (lines: unknown) => ({ code: 'line_figures_mismatch', lines });

    it('keeps a line_figures_mismatch over two lines (K1)', () => {
      expect(knownWarnings([lineFigures([lineTotal, lineTax])])).toEqual([lineFigures([lineTotal, lineTax])]);
    });

    it('keeps an entry whose field name it does not know, from a newer store (K2)', () => {
      const warning = lineFigures([lineTotal, { ...lineTax, field: 'shippingMinor' }]);
      expect(knownWarnings([warning])).toEqual([warning]);
    });

    it('drops the whole warning over an empty lineId and keeps a figures_mismatch beside it (K3)', () => {
      const figures = { code: 'figures_mismatch', fields: [subtotal] };
      expect(knownWarnings([lineFigures([lineTotal, { ...lineTax, lineId: '' }]), figures])).toEqual([figures]);
    });

    it('drops a warning with a repeated lineId and field (K4)', () => {
      expect(knownWarnings([lineFigures([lineTotal, { ...lineTotal, tillMinor: 1100 }])])).toEqual([]);
    });

    it('keeps two lines with the same field (K4b)', () => {
      const warning = lineFigures([
        { lineId: 'l1', field: 'totalMinor', tillMinor: 1000, serverMinor: 990 },
        { lineId: 'l2', field: 'totalMinor', tillMinor: 500, serverMinor: 495 },
      ]);
      expect(knownWarnings([warning])).toEqual([warning]);
    });

    it('drops a warning whose entry has equal values (K5)', () => {
      expect(knownWarnings([lineFigures([{ ...lineTotal, serverMinor: 1000 }])])).toEqual([]);
    });

    it('drops extra keys in an entry (K6)', () => {
      expect(knownWarnings([lineFigures([{ ...lineTotal, note: 'x' }])])).toEqual([lineFigures([lineTotal])]);
    });
  });
});
