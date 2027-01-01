import { describe, it, expect, vi } from 'vitest';
import { parseInfoCapabilities, parseTaxRounding, parseLineTax, resolveCapabilities } from './connector';

describe('resolveCapabilities (ADR-062)', () => {
  it.each([true, false])('accepts multiplePayments %s', (multiplePayments) => {
    expect(resolveCapabilities({ orderCreate: 3, multiplePayments }, undefined))
      .toEqual({ orderCreate: 3, multiplePayments });
  });

  it('gives the fresh value when there is no stored value', () => {
    expect(resolveCapabilities({ orderCreate: 2 }, undefined)).toEqual({ orderCreate: 2 });
  });

  it('keeps the stored value when the fresh read was inconclusive', () => {
    expect(resolveCapabilities(undefined, { orderCreate: 2 })).toEqual({ orderCreate: 2 });
  });

  it('lets a definitive fresh read win, even a downgrade', () => {
    expect(resolveCapabilities({ orderCreate: 1 }, { orderCreate: 2 })).toEqual({ orderCreate: 1 });
  });

  it('gives undefined when neither is known', () => {
    expect(resolveCapabilities(undefined, undefined)).toBeUndefined();
  });
});

describe('parseTaxRounding (#287)', () => {
  it.each([true, false])('keeps WooCommerce roundAtSubtotal %s and strips extra keys', (roundAtSubtotal) => {
    const warn = vi.fn();
    expect(parseTaxRounding({ granularity: 'woocommerce', roundAtSubtotal, x: 1 }, warn))
      .toStrictEqual({ granularity: 'woocommerce', roundAtSubtotal });
    expect(warn).not.toHaveBeenCalled();
  });

  it('rejects a string WooCommerce roundAtSubtotal with a warning', () => {
    const warn = vi.fn();
    expect(parseTaxRounding({ granularity: 'woocommerce', roundAtSubtotal: 'true' }, warn)).toBeUndefined();
    expect(warn).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('malformed taxRounding'));
  });

  it.each(['per_order', 'per_line_items', 'per_rate_group_items'] as const)('keeps %s with each mode', (granularity) => {
    for (const mode of ['half_away_from_zero', 'half_up'] as const) {
      const warn = vi.fn();
      expect(parseTaxRounding({ granularity, mode }, warn)).toStrictEqual({ granularity, mode });
      expect(warn).not.toHaveBeenCalled();
    }
  });

  it('keeps custom, and drops a mode on it', () => {
    const warn = vi.fn();
    expect(parseTaxRounding({ granularity: 'custom' }, warn)).toStrictEqual({ granularity: 'custom' });
    expect(parseTaxRounding({ granularity: 'custom', mode: 'half_up' }, warn)).toStrictEqual({ granularity: 'custom' });
    expect(warn).not.toHaveBeenCalled();
  });

  it('gives undefined, without a warning, when absent', () => {
    const warn = vi.fn();
    expect(parseTaxRounding(undefined, warn)).toBeUndefined();
    expect(warn).not.toHaveBeenCalled();
  });

  it('strips extra keys', () => {
    expect(parseTaxRounding({ granularity: 'per_line_items', mode: 'half_up', extra: 1 })).toStrictEqual({ granularity: 'per_line_items', mode: 'half_up' });
    expect(parseTaxRounding({ granularity: 'custom', extra: 1 })).toStrictEqual({ granularity: 'custom' });
  });

  it.each([
    ['an unknown granularity', { granularity: 'per_invoice', mode: 'half_up' }],
    ['a missing mode', { granularity: 'per_order' }],
    ['an unknown mode', { granularity: 'per_order', mode: 'banker' }],
    ['a missing granularity', { mode: 'half_up' }],
    ['a string', 'per_order'],
    ['null', null],
    ['an array', [{ granularity: 'custom' }]],
  ])('gives undefined and warns once for %s', (_name, value) => {
    const warn = vi.fn();
    expect(parseTaxRounding(value, warn)).toBeUndefined();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]![0]).toContain('malformed taxRounding');
  });
});

describe('parseLineTax (ADR-075)', () => {
  it.each([
    { none: false, classes: false },
    { none: true, classes: true },
    { none: false, classes: true },
    { none: true, classes: false },
  ])('keeps boolean capabilities %j', (value) => {
    const warn = vi.fn();
    expect(parseLineTax(value, warn)).toStrictEqual(value);
    expect(warn).not.toHaveBeenCalled();
  });

  it('strips extra keys', () => {
    expect(parseLineTax({ none: true, classes: true, extra: 1 })).toStrictEqual({ none: true, classes: true });
  });

  it('gives undefined without warning when absent', () => {
    const warn = vi.fn();
    expect(parseLineTax(undefined, warn)).toBeUndefined();
    expect(warn).not.toHaveBeenCalled();
  });

  it.each([{ none: 'yes', classes: true }, null, [], true])('rejects malformed lineTax %j with one warning', (value) => {
    const warn = vi.fn();
    expect(parseLineTax(value, warn)).toBeUndefined();
    expect(warn).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(/^ignoring a malformed lineTax/));
  });
});

describe('parseInfoCapabilities (ADR-062, #287)', () => {
  it('reads the highest order.update capability (ADR-090)', () => {
    expect(parseInfoCapabilities({ contracts: { 'order.create': [1], 'order.update': [1, 2] } }))
      .toStrictEqual({ orderCreate: 1, orderUpdate: 2 });
  });

  it.each([undefined, null, [], [0, -1, 1.5, '1'], 1, {}])('omits missing or malformed order.update %j', (update) => {
    expect(parseInfoCapabilities({ contracts: { 'order.create': [1], 'order.update': update } }))
      .toStrictEqual({ orderCreate: 1 });
  });

  it('reads the order.reopen capability (ADR-090)', () => {
    expect(parseInfoCapabilities({ contracts: { 'order.create': [1], 'order.reopen': [1] } }))
      .toStrictEqual({ orderCreate: 1, orderReopen: 1 });
  });

  it.each([undefined, null, [], [0, -1, 1.5, '1'], 1, {}])('omits missing or malformed order.reopen %j', (reopen) => {
    expect(parseInfoCapabilities({ contracts: { 'order.create': [1], 'order.reopen': reopen } }))
      .toStrictEqual({ orderCreate: 1 });
  });

  it('C1 reads the highest payment.outcomes version', () => {
    expect(parseInfoCapabilities({ contracts: { 'payment.outcomes': [1] } }))
      .toStrictEqual({ orderCreate: 1, paymentOutcomes: 1 });
    expect(parseInfoCapabilities({ contracts: { 'payment.outcomes': [1, 3, 2] } }))
      .toStrictEqual({ orderCreate: 1, paymentOutcomes: 3 });
  });

  it.each([undefined, null, [], [0, -1, 1.5, '1'], 1, {}])('C2 omits missing or malformed payment.outcomes %j', (versions) => {
    const contracts = versions === undefined ? {} : { 'payment.outcomes': versions };
    expect(parseInfoCapabilities({ contracts })).toStrictEqual({ orderCreate: 1 });
  });

  it('reads the order.refund capability (ADR-080)', () => {
    expect(parseInfoCapabilities({ contracts: { 'order.create': [1], 'order.refund': [1] } }))
      .toStrictEqual({ orderCreate: 1, orderRefund: 1 });
  });

  it.each([undefined, null, [], [0, -1, 1.5, '1'], 1, {}])('omits missing or malformed order.refund %j', (refund) => {
    expect(parseInfoCapabilities({ contracts: { 'order.create': [1], 'order.refund': refund } }))
      .toStrictEqual({ orderCreate: 1 });
  });

  it.each([
    { none: false, classes: false },
    { none: true, classes: true },
  ])('reads top-level lineTax %j beside contracts', (lineTax) => {
    const warn = vi.fn();
    expect(parseInfoCapabilities({ contracts: { 'order.create': [1, 2, 3, 4, 5] }, lineTax }, warn))
      .toStrictEqual({ orderCreate: 5, lineTax });
    expect(warn).not.toHaveBeenCalled();
  });

  it('strips extra keys from lineTax', () => {
    expect(parseInfoCapabilities({ contracts: { 'order.create': [1, 2, 3, 4, 5] }, lineTax: { none: true, classes: true, extra: 1 } }))
      .toStrictEqual({ orderCreate: 5, lineTax: { none: true, classes: true } });
  });

  it('omits absent lineTax without warning', () => {
    const warn = vi.fn();
    expect(parseInfoCapabilities({ contracts: { 'order.create': [1, 2, 3, 4, 5] } }, warn)).toStrictEqual({ orderCreate: 5 });
    expect(warn).not.toHaveBeenCalled();
  });

  it.each([{ none: 'yes', classes: true }, null, [], true])('keeps other capabilities for malformed lineTax %j', (lineTax) => {
    const warn = vi.fn();
    expect(parseInfoCapabilities({ contracts: { 'order.create': [1, 2, 3, 4, 5], register: [1] }, taxRounding: { granularity: 'custom' }, lineTax }, warn))
      .toStrictEqual({ orderCreate: 5, register: 1, taxRounding: { granularity: 'custom' } });
    expect(warn).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('malformed lineTax'));
  });

  it('reads contracts without taxRounding', () => {
    expect(parseInfoCapabilities({ contracts: { 'order.create': [1, 2, 3], register: [1] } })).toStrictEqual({ orderCreate: 3, register: 1 });
  });

  it('reads the top-level taxRounding beside contracts', () => {
    expect(parseInfoCapabilities({ contracts: { 'order.create': [1, 2, 3] }, taxRounding: { granularity: 'per_rate_group_items', mode: 'half_up' } }))
      .toStrictEqual({ orderCreate: 3, taxRounding: { granularity: 'per_rate_group_items', mode: 'half_up' } });
  });

  it('gives undefined for a present malformed taxRounding and warns that settings wait', () => {
    const warn = vi.fn();
    expect(parseInfoCapabilities({ contracts: { 'order.create': [1, 2] }, taxRounding: { granularity: 'bogus' } }, warn)).toBeUndefined();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]![0]).toContain('settings wait');
  });

  it('gives orderCreate 1 for missing or malformed contracts without taxRounding', () => {
    expect(parseInfoCapabilities({ contracts: { 'order.create': ['2', -1] } })).toStrictEqual({ orderCreate: 1 });
  });

  it.each([null, [], 42, 'x'])('gives unknown for a non-object body (%s)', (body) => {
    const warn = vi.fn();
    expect(parseInfoCapabilities(body, warn)).toBeUndefined();
    expect(warn).toHaveBeenCalledOnce();
  });
});

describe('parseInfoCapabilities registerApproval (ADR-082)', () => {
  it('reads the store approval threshold beside contracts', () => {
    const warn = vi.fn();
    expect(parseInfoCapabilities({ contracts: { 'order.create': [1], register: [1, 2, 3] }, registerApproval: { thresholdMinor: 500 } }, warn))
      .toStrictEqual({ orderCreate: 1, register: 3, registerApproval: { thresholdMinor: 500 } });
    expect(warn).not.toHaveBeenCalled();
  });

  it('keeps a zero threshold', () => {
    expect(parseInfoCapabilities({ registerApproval: { thresholdMinor: 0 } }))
      .toStrictEqual({ orderCreate: 1, registerApproval: { thresholdMinor: 0 } });
  });

  it('strips extra keys', () => {
    expect(parseInfoCapabilities({ registerApproval: { thresholdMinor: 500, required: true } }))
      .toStrictEqual({ orderCreate: 1, registerApproval: { thresholdMinor: 500 } });
  });

  it('omits absent registerApproval without warning', () => {
    const warn = vi.fn();
    expect(parseInfoCapabilities({ contracts: { 'order.create': [1], register: [1, 2, 3] } }, warn))
      .toStrictEqual({ orderCreate: 1, register: 3 });
    expect(warn).not.toHaveBeenCalled();
  });

  it.each([
    [null], [[]], [500], [true], [{}], [{ thresholdMinor: -1 }], [{ thresholdMinor: 0.5 }],
    [{ thresholdMinor: '500' }], [{ thresholdMinor: Number.MAX_SAFE_INTEGER + 1 }], [{ thresholdMinor: NaN }],
  ])('keeps other capabilities and warns once for malformed registerApproval %j', (registerApproval) => {
    const warn = vi.fn();
    expect(parseInfoCapabilities({ contracts: { 'order.create': [1], register: [1, 2, 3] }, registerApproval }, warn))
      .toStrictEqual({ orderCreate: 1, register: 3 });
    expect(warn).toHaveBeenCalledExactlyOnceWith('ignoring a malformed registerApproval');
  });
});

describe('parseInfoCapabilities coupons (#709)', () => {
  it('reads coupons: true', () => {
    const warn = vi.fn();
    expect(parseInfoCapabilities({ contracts: { 'order.create': [1, 2, 3, 4, 5, 6] }, coupons: true }, warn))
      .toStrictEqual({ orderCreate: 6, coupons: true });
    expect(warn).not.toHaveBeenCalled();
  });

  it.each([[false], ['true'], [1], [undefined]])('gives no coupons key, without warning, for %j', (coupons) => {
    const warn = vi.fn();
    const body = { contracts: { 'order.create': [1, 2, 3, 4, 5, 6] }, ...(coupons !== undefined ? { coupons } : {}) };
    expect(parseInfoCapabilities(body, warn)).toStrictEqual({ orderCreate: 6 });
    expect(warn).not.toHaveBeenCalled();
  });
});

describe('parseInfoCapabilities moneyUnits (Amendment 2 R9)', () => {
  it.each([[{ moneyUnits: 'store' }, { moneyUnits: 'store' }], [{}, {}]])('reads %j without warning', (body, expected) => {
    const warn = vi.fn();
    expect(parseInfoCapabilities(body, warn)).toStrictEqual({ orderCreate: 1, ...expected });
    expect(warn).not.toHaveBeenCalled();
  });

  it.each(['iso', true, {}, null])('ignores malformed moneyUnits %j', moneyUnits => {
    const warn = vi.fn();
    expect(parseInfoCapabilities({ moneyUnits }, warn)).toStrictEqual({ orderCreate: 1 });
    expect(warn).toHaveBeenCalledExactlyOnceWith('ignoring a malformed moneyUnits');
  });
});

describe('parseInfoCapabilities paymentWithoutSession (ADR-107)', () => {
  it.each([['NS9 keeps', { paymentWithoutSession: 1 }], ['NS11 has no key without', {}]])('%s %j, without warning', (_, body) => {
    const warn = vi.fn();
    expect(parseInfoCapabilities(body, warn)).toStrictEqual({ orderCreate: 1, ...body });
    expect(warn).not.toHaveBeenCalled();
  });

  it.each([true, 2, '1', { v: 1 }])('NS10 leaves out a malformed paymentWithoutSession %j and warns once', (paymentWithoutSession) => {
    const warn = vi.fn();
    expect(parseInfoCapabilities({ paymentWithoutSession }, warn)).toStrictEqual({ orderCreate: 1 });
    expect(warn).toHaveBeenCalledExactlyOnceWith('ignoring a malformed paymentWithoutSession');
  });
});

describe('parseInfoCapabilities paymentSession', () => {
  it.each([{ paymentSession: 1 }, {}])('keeps %j as it is, without warning', (body) => {
    const warn = vi.fn();
    expect(parseInfoCapabilities(body, warn)).toStrictEqual({ orderCreate: 1, ...body });
    expect(warn).not.toHaveBeenCalled();
  });

  it.each([true, 2, '1', { v: 1 }])('leaves out a malformed paymentSession %j and warns once', (paymentSession) => {
    const warn = vi.fn();
    expect(parseInfoCapabilities({ paymentSession }, warn)).toStrictEqual({ orderCreate: 1 });
    expect(warn).toHaveBeenCalledExactlyOnceWith('ignoring a malformed paymentSession');
  });
});

describe('parseInfoCapabilities receiptEmail (vendurepos 12.1b)', () => {
  const base = { contracts: { 'order.create': [1], register: [1, 2, 3] }, coupons: true };

  it.each([[{ v: 1 }, 1], [{ v: 2, extra: true }, 2]])('reads receiptEmail %j as version %s', (receiptEmail, version) => {
    const warn = vi.fn();
    expect(parseInfoCapabilities({ ...base, receiptEmail }, warn))
      .toStrictEqual({ orderCreate: 1, register: 3, coupons: true, receiptEmail: version });
    expect(warn).not.toHaveBeenCalled();
  });

  it('omits absent receiptEmail without warning', () => {
    const warn = vi.fn();
    const caps = parseInfoCapabilities(base, warn);
    expect(caps).toStrictEqual({ orderCreate: 1, register: 3, coupons: true });
    expect(caps).not.toHaveProperty('receiptEmail');
    expect(warn).not.toHaveBeenCalled();
  });

  it.each([
    [null], [[]], [true], [1], ['1'], [{}], [{ v: 0 }], [{ v: -1 }], [{ v: 1.5 }], [{ v: '1' }], [{ v: NaN }],
    [{ v: Number.MAX_SAFE_INTEGER + 1 }],
  ])('keeps other capabilities and warns once for malformed receiptEmail %j', (receiptEmail) => {
    const warn = vi.fn();
    expect(parseInfoCapabilities({ ...base, receiptEmail }, warn))
      .toStrictEqual({ orderCreate: 1, register: 3, coupons: true });
    expect(warn).toHaveBeenCalledExactlyOnceWith('ignoring a malformed receiptEmail');
  });

  it('warns for a malformed receiptEmail independently of a malformed lineTax', () => {
    const warn = vi.fn();
    expect(parseInfoCapabilities({ ...base, lineTax: true, receiptEmail: { v: 0 } }, warn))
      .toStrictEqual({ orderCreate: 1, register: 3, coupons: true });
    expect(warn).toHaveBeenCalledTimes(2);
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/malformed lineTax/));
    expect(warn).toHaveBeenCalledWith('ignoring a malformed receiptEmail');
  });
});

describe('parseInfoCapabilities pluginContract (#1114)', () => {
  const base = { contracts: { 'order.create': [1], register: [1, 2, 3] }, coupons: true };

  it('reads pluginContract 3', () => {
    const warn = vi.fn();
    expect(parseInfoCapabilities({ ...base, pluginContract: 3 }, warn))
      .toStrictEqual({ orderCreate: 1, register: 3, coupons: true, pluginContract: 3 });
    expect(warn).not.toHaveBeenCalled();
  });

  it('omits absent pluginContract without warning', () => {
    const warn = vi.fn();
    const caps = parseInfoCapabilities(base, warn);
    expect(caps).not.toHaveProperty('pluginContract');
    expect(warn).not.toHaveBeenCalled();
  });

  it.each([['3'], [0], [-1], [1.5], [null]])('leaves out and warns once for malformed pluginContract %j', (pluginContract) => {
    const warn = vi.fn();
    expect(parseInfoCapabilities({ ...base, pluginContract }, warn))
      .toStrictEqual({ orderCreate: 1, register: 3, coupons: true });
    expect(warn).toHaveBeenCalledExactlyOnceWith(`malformed pluginContract: ${JSON.stringify(pluginContract)}`);
  });
});

describe('parseInfoCapabilities C1–C4 customLineFacts (ADR-099)', () => {
  const base = { contracts: { 'order.create': [1], register: [1, 2, 3] }, coupons: true };

  it('C1 keeps { virtual: true }', () => {
    const warn = vi.fn();
    expect(parseInfoCapabilities({ ...base, customLineFacts: { virtual: true } }, warn))
      .toStrictEqual({ orderCreate: 1, register: 3, coupons: true, customLineFacts: { virtual: true } });
    expect(parseInfoCapabilities({ ...base, customLineFacts: { virtual: true, downloadable: true } }, warn))
      .toStrictEqual({ orderCreate: 1, register: 3, coupons: true, customLineFacts: { virtual: true, downloadable: true } });
    expect(warn).not.toHaveBeenCalled();
  });

  it.each([[{ virtual: 'yes' }], [{ virtual: false }], [true], [null], [[]]])('C2 warns once and drops %j', (customLineFacts) => {
    const warn = vi.fn();
    expect(parseInfoCapabilities({ ...base, customLineFacts }, warn))
      .toStrictEqual({ orderCreate: 1, register: 3, coupons: true });
    expect(warn).toHaveBeenCalledExactlyOnceWith('customLineFacts: expected an object of true flags');
  });

  it('C3 drops {} without a warning, and an absent trait gives no key', () => {
    const warn = vi.fn();
    expect(parseInfoCapabilities({ ...base, customLineFacts: {} }, warn)).toStrictEqual({ orderCreate: 1, register: 3, coupons: true });
    expect(parseInfoCapabilities(base, warn)).not.toHaveProperty('customLineFacts');
    expect(warn).not.toHaveBeenCalled();
  });

  it('C4 warns once and drops { virtual: true, other: true }', () => {
    const warn = vi.fn();
    expect(parseInfoCapabilities({ ...base, customLineFacts: { virtual: true, other: true } }, warn))
      .toStrictEqual({ orderCreate: 1, register: 3, coupons: true });
    expect(warn).toHaveBeenCalledExactlyOnceWith('customLineFacts: expected an object of true flags');
  });
});

describe('parseInfoCapabilities decimalQuantity (ADR-091)', () => {
  it('ignores decimalQuantity without warning', () => {
    const warn = vi.fn();
    expect(parseInfoCapabilities({ contracts: { 'order.create': [1, 14] }, decimalQuantity: 1 }, warn)).not.toHaveProperty('decimalQuantity');
    expect(warn).not.toHaveBeenCalled();
  });
});
