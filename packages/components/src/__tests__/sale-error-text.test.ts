import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createElement, type ReactElement } from 'react';
import { cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import * as pos from '@tallyui/pos';
import { CASH_NOT_PAYABLE, CASH_PICK_LIMIT, CASH_SETTLE_LIMIT, CASH_WAITS_FOR_PAYMENT, VOID_LATER_CASH_FIRST, discardLegNotRefundable, parkedTotalChanged, reopenLegNotRefundable } from '@tallyui/pos';
import { ChargeForm } from '../sale/charge-form';
import { saleErrorText } from '../sale/sale-error-text';
import { I18nProvider, useT } from '../i18n';
import en from '../i18n/locales/en/components.json';

const t = ((key: string) => `T:${key}`) as never;
const catalogue = en as Record<string, string>;
it('S1 translates the part-quantity coupon refusal with the catalogue key', () => {
  expect(saleErrorText(t, pos.PART_QUANTITY_COUPONS)).toBe('T:pos_sale.part_quantity_coupons');
  expect(catalogue['pos_sale.part_quantity_coupons']).toBe(pos.PART_QUANTITY_COUPONS);
});
it('translates the sentences for a copy that another order finished, with their catalogue English', () => {
  expect(saleErrorText(t, pos.PARKED_SALE_UNCHECKED)).toBe('T:pos_sale.parked_sale_unchecked');
  expect(catalogue['pos_sale.parked_sale_unchecked']).toBe("The till couldn't check whether this sale was already finished, so it was not opened. Try again.");
  expect(saleErrorText(t, pos.SALE_UNCHECKED)).toBe('T:pos_sale.sale_unchecked');
  expect(catalogue['pos_sale.sale_unchecked']).toBe("The till couldn't check whether this sale was already finished, so it was not completed. Try again.");
  expect(saleErrorText(t, pos.SALE_FINISHED_ELSEWHERE)).toBe('T:pos_sale.finished_elsewhere');
  expect(catalogue['pos_sale.finished_elsewhere']).toBe('This sale was already finished as another order, which holds its payment. This copy was cleared.');
  expect(saleErrorText(t, pos.SALE_FINISHED_ELSEWHERE_PAID)).toBe('T:pos_sale.finished_elsewhere_paid');
  expect(catalogue['pos_sale.finished_elsewhere_paid']).toBe('This sale was already finished as another order. Give back the payment taken here, then park this sale and resume it to clear it.');
  expect(saleErrorText(t, pos.SALE_FINISHED_ELSEWHERE_READER)).toBe('T:pos_sale.finished_elsewhere_reader');
  expect(catalogue['pos_sale.finished_elsewhere_reader']).toBe("This sale was already finished as another order. The payment taken here on the card reader can't be given back on this till. Park this sale and ask a manager.");
  expect(saleErrorText(t, pos.SALE_FINISHED_ELSEWHERE_IN_MOTION)).toBe('T:pos_sale.finished_elsewhere_in_motion');
  expect(catalogue['pos_sale.finished_elsewhere_in_motion']).toBe("This sale was already finished as another order, so don't finish the payment in progress: the customer would pay twice. Void it, then park this sale and resume it to clear it.");
  expect(saleErrorText(t, pos.SALE_FINISHED_ELSEWHERE_OPEN)).toBe('T:pos_sale.finished_elsewhere_open');
  expect(saleErrorText(t, pos.SALE_FINISHED_ELSEWHERE_NOT_TAKEN)).toBe('T:pos_sale.finished_elsewhere_not_taken');
  expect(saleErrorText(t, pos.SALE_FINISHED_ELSEWHERE_STORE_ORDER)).toBe('T:pos_sale.sale_finished_elsewhere_store_order');
  expect(catalogue['pos_sale.sale_finished_elsewhere_store_order']).toBe('This sale was already finished, and it holds a payment the finished order does not have. Ask a manager to discard it and give that payment back.');
  expect(catalogue['pos_sale.finished_elsewhere_open']).toBe('This sale was already finished as another order, so take no payment here. Park this sale and resume it to clear it.');
});
it('B3 B5 B7: translates the manager release refusals, sharing the identical restart sentence', () => {
  expect(saleErrorText(t, pos.PAYMENT_NOT_RELEASABLE)).toBe('T:pos_sale.payment_not_releasable');
  expect(saleErrorText(t, pos.RELEASE_NEEDS_REASON)).toBe('T:pos_sale.release_needs_reason');
  expect(saleErrorText(t, pos.PAYMENT_RELEASE_NOT_RECORDED)).toBe('T:pos_sale.restart_release_not_recorded');
});
it('PW57: translates the pay-back refusal for a payment taken without a register session', () => {
  expect(saleErrorText(t, pos.REOPEN_PAYMENT_NO_SESSION)).toBe('T:pos_sale.reopen_payment_no_session');
  expect(catalogue['pos_sale.reopen_payment_no_session'])
    .toBe("A payment on this sale was taken without a register session, so part of the sale can't be paid back here. Ask a manager.");
});
const exported = pos as unknown as Record<string, unknown>;
const posSource = (path: string) => readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../../../pos/src', path), 'utf8');
// `export const NAME = '…'`, "…" or `…`, optionally `: string`, the value maybe on the next line; or the leg refusal (value undefined).
const constants = (source: string) => [...source.matchAll(
  /^export const ([A-Z][A-Z0-9_]*)(?:\s*:\s*string)?\s*=\s*(?:(['"`])((?:\\.|(?!\2)[^\\])*)\2|reopenLegNotRefundable\()/gm,
)].map((match) => ({ name: match[1], value: match[3] }));
const keyFailures = (name: string): string[] => {
  const refusal = exported[name];
  if (typeof refusal !== 'string') return [`${name}: not exported from @tallyui/pos`];
  const shown = saleErrorText(t, refusal);
  if (shown === refusal || !shown.startsWith('T:')) return [`${name}: no key`];
  const key = shown.slice('T:'.length);
  if (!(key in catalogue)) return [`${name}: ${key} is not in components.json`];
  return catalogue[key] === refusal ? [] : [`${name}: ${key} English differs from the constant`];
};

describe('every refusal use-sale.ts exports has a catalogue key (ADR-102 points 3, 6, 7)', () => {
  // A refusal is a constant whose source value is a string literal or the leg refusal; numbers and loggers are not.
  const refusals = constants(posSource('sale/use-sale.ts')).map(({ name }) => name);

  it('finds every refusal in the source', () => {
    expect(refusals.length).toBeGreaterThanOrEqual(65);
  });

  it('maps each refusal to a catalogue key whose English is the refusal', () => {
    expect(refusals.flatMap(keyFailures)).toEqual([]);
  });

  it('maps the method-labelled leg refusal to its key with the method', () => {
    const withOptions = ((key: string, options?: object) => ({ key, options })) as never;
    expect(saleErrorText(withOptions, reopenLegNotRefundable('Visa'))).toEqual({
      key: 'pos_sale.reopen_leg_not_refundable_method',
      options: { method: 'Visa' },
    });
    const { result } = renderHook(() => useT());
    expect(saleErrorText(result.current, reopenLegNotRefundable('Visa'))).toBe(reopenLegNotRefundable('Visa'));
  });
});

describe('every sentence refusal the other pos files export has a catalogue key (ADR-102 point 3, slice 2b1)', () => {
  const OTHER_REFUSAL_FILES = [
    'order/order-builder.ts', 'order/order-drafts.ts', 'order/tax-ids.ts', 'pos-order/finalize.ts', 'pos-order/needs-attention.ts',
    'reopen/reopen-entry.ts', 'reopen/reopen-store-order.ts', 'sale/address-zone.ts', 'sale/discount-codes.ts',
  ];
  // A sentence: starts with an upper-case letter and has a space (not a code such as `update_unsendable`).
  const sentences = OTHER_REFUSAL_FILES.flatMap((path) => constants(posSource(path)))
    .filter(({ value }) => value !== undefined && /^[A-Z]/.test(value) && value.includes(' '))
    // LOCKED_PAYMENT is internal to the order builder: @tallyui/pos does not export it, so no screen shows it.
    .filter(({ name }) => !(name === 'LOCKED_PAYMENT' && typeof exported[name] !== 'string'));

  it('finds every sentence refusal in the source', () => {
    expect(sentences.length).toBeGreaterThanOrEqual(13);
  });

  it('maps each to a catalogue key whose English is the refusal', () => {
    expect(sentences.flatMap(({ name }) => keyFailures(name))).toEqual([]);
  });

  it('a form showing a mapped refusal renders it through its key, in the same English', () => {
    const show = (wrap?: (node: ReactElement) => ReactElement) => {
      cleanup();
      const form = createElement(ChargeForm, { currency: 'EUR', onApply: () => pos.ADDRESS_ZONE_UNKNOWN, onClose: () => {} });
      render(wrap ? wrap(form) : form);
      fireEvent.change(screen.getByRole('textbox', { name: 'Fee Name' }), { target: { value: 'Bag' } });
      fireEvent.change(screen.getByRole('textbox', { name: 'Amount' }), { target: { value: '1' } });
      fireEvent.click(screen.getByRole('button', { name: 'Add to Cart' }));
      return screen.getByRole('alert').textContent;
    };
    expect(show()).toBe(pos.ADDRESS_ZONE_UNKNOWN);
    const fr = { fr: { 'pos_sale.address_zone_unknown': 'Zone fiscale inconnue.' } };
    expect(show((form) => createElement(I18nProvider, { locale: 'fr', resources: fr, children: form }))).toBe('Zone fiscale inconnue.');
    cleanup();
  });
});

describe('the discard pay-back leg refusal has catalogue keys (#1982 fix1)', () => {
  const withOptions = ((key: string, options?: object) => ({ key, options })) as never;

  it('(a) maps the no-label refusal to its key, whose English is the refusal', () => {
    expect(saleErrorText(t, discardLegNotRefundable())).toBe('T:pos_sale.discard_leg_not_refundable');
    expect(catalogue['pos_sale.discard_leg_not_refundable']).toBe(discardLegNotRefundable());
  });

  it('(b) renders the method-labelled refusal in the same English under the real catalogue', () => {
    expect(saleErrorText(withOptions, discardLegNotRefundable('Visa'))).toEqual({
      key: 'pos_sale.discard_leg_not_refundable_method',
      options: { method: 'Visa' },
    });
    const { result } = renderHook(() => useT());
    expect(saleErrorText(result.current, discardLegNotRefundable('Visa'))).toBe(discardLegNotRefundable('Visa'));
  });

  it('(c) renders the method-labelled refusal in French with the method in it', () => {
    const fr = { fr: { 'pos_sale.discard_leg_not_refundable_method': '{method} ne peut pas être remboursé depuis la caisse.' } };
    const { result } = renderHook(() => useT(), {
      wrapper: ({ children }) => createElement(I18nProvider, { locale: 'fr', resources: fr, children }),
    });
    expect(saleErrorText(result.current, discardLegNotRefundable('Visa'))).toBe('Visa ne peut pas être remboursé depuis la caisse.');
  });

  it('(d) the reopen leg refusal still maps to the reopen keys, not the discard ones', () => {
    expect(saleErrorText(withOptions, reopenLegNotRefundable('Visa'))).toEqual({
      key: 'pos_sale.reopen_leg_not_refundable_method',
      options: { method: 'Visa' },
    });
    expect(saleErrorText(t, reopenLegNotRefundable())).toBe('T:pos_sale.reopen_leg_not_refundable');
  });
});

describe('the overpaid refusals of a cheaper reopened sale have catalogue keys (#3215)', () => {
  const withOptions = ((key: string, options?: object) => ({ key, options })) as never;
  it.each([
    [pos.overpaidOnReader('€2.82'), 'pos_sale.overpaid_on_reader', { amount: '€2.82' }],
    [pos.overpaidSessionClosed('€2.82'), 'pos_sale.overpaid_session_closed', { amount: '€2.82' }],
    [pos.overpaidLateSale('€2.82'), 'pos_sale.overpaid_late_sale', { amount: '€2.82' }],
    [pos.overpaidCaptured('€2.82'), 'pos_sale.overpaid_captured', { amount: '€2.82' }],
    [pos.overpaidNewPayment('€2.82'), 'pos_sale.overpaid_new_payment', { amount: '€2.82' }],
    [pos.overpaidNotRefundable('€2.82'), 'pos_sale.overpaid_not_refundable', { amount: '€2.82' }],
    [pos.overpaidNotRefundable('2,82 €', 'Visa'), 'pos_sale.overpaid_not_refundable_method', { amount: '2,82 €', method: 'Visa' }],
  ])('%s', (sentence, key, options) => {
    expect(saleErrorText(withOptions, sentence)).toEqual({ key, options });
    const { result } = renderHook(() => useT());
    expect(saleErrorText(result.current, sentence)).toBe(sentence);
  });
  it('leaves another text that starts the same as given', () => {
    expect(saleErrorText(t, 'The new total is wrong.')).toBe('The new total is wrong.');
  });
});

describe('entered payment sentences (#3249)', () => {
  it.each([
    ['C1', pos.enteredNotCompleted, 'pos_sale.entered_not_completed'],
    ['C2', pos.enteredMoreThanDue, 'pos_sale.entered_more_than_due'],
  ] as const)('%s, C4, C5 translates only the whole sentence with its amount', (_, sentence, key) => {
    const withOptions = ((key: string, options?: object) => ({ key, options })) as never;
    const amount = '€10.00', text = sentence(amount);
    expect(saleErrorText(withOptions, text)).toEqual({ key, options: { amount } });
    expect(catalogue[key]).toBe(sentence('{amount}'));
    const { result } = renderHook(() => useT());
    expect(saleErrorText(result.current, text)).toBe(text);
    for (const other of [`${text.slice(0, -1)}?`, `${pos.TAX_EXEMPT_REMOVED} ${text}`]) {
      expect(saleErrorText(t, other)).toBe(other);
    }
  });

  it('C3, C4 translates the parked sale refusal with its catalogue English', () => {
    expect(saleErrorText(t, pos.PARKED_PAYMENT_ENTERED)).toBe('T:pos_sale.parked_payment_entered');
    expect(catalogue['pos_sale.parked_payment_entered']).toBe(pos.PARKED_PAYMENT_ENTERED);
  });
});

it.each([
  [pos.PARKED_SALE_GONE, 'pos_sale.parked_sale_gone', 'La vente en attente a été reprise ou supprimée.'],
  [pos.PARKED_CASH_PARTLY, 'pos_sale.parked_cash_partly', 'Seule une partie du remboursement en espèces a été enregistrée.'],
  [pos.PARKED_CASH_ALREADY_RECORDED, 'pos_sale.parked_cash_already_recorded', 'Le remboursement en espèces est déjà enregistré.'],
] as const)('R24 AR8 translates %s through %s in French', (refusal, key, french) => {
  const resources = { fr: { [key]: french } };
  const { result } = renderHook(() => useT(), {
    wrapper: ({ children }) => createElement(I18nProvider, { locale: 'fr', resources, children }),
  });
  expect(catalogue[key]).toBe(refusal);
  expect(saleErrorText(result.current, refusal)).toBe(french);
});

describe('the moved total of a resumed parked sale has a catalogue key (#3203)', () => {
  const moved = parkedTotalChanged('€23.80', '€21.90');

  it('maps to its key with the two amounts', () => {
    const withOptions = ((key: string, options?: object) => ({ key, options })) as never;
    expect(moved).toBe('The total of this sale was €23.80 when it was parked. It is now €21.90.');
    expect(saleErrorText(withOptions, moved)).toEqual({ key: 'pos_sale.parked_total_changed', options: { from: '€23.80', to: '€21.90' } });
  });

  it('the catalogue English is the core sentence', () => {
    expect(catalogue['pos_sale.parked_total_changed']).toBe(parkedTotalChanged('{from}', '{to}'));
    const { result } = renderHook(() => useT());
    expect(saleErrorText(result.current, moved)).toBe(moved);
  });

  it('behind another message it shows as given', () => {
    const joined = `${pos.TAX_EXEMPT_REMOVED} ${moved}`;
    expect(saleErrorText(t, joined)).toBe(joined);
  });
});

describe('saleErrorText', () => {
  it('translates the cash waiting refusal through its matching English catalogue key', () => {
    expect(saleErrorText(t, CASH_WAITS_FOR_PAYMENT)).toBe('T:pos_checkout.cash_waits_for_payment');
    expect((en as Record<string, string>)['pos_checkout.cash_waits_for_payment']).toBe(CASH_WAITS_FOR_PAYMENT);
  });
  it('translates the cash payable refusal through its matching English catalogue key', () => {
    const english = (en as Record<string, string>)['pos_checkout.cash_not_payable_typed'];
    expect(english).toBeTypeOf('string');
    expect(english).toBe(CASH_NOT_PAYABLE);
    expect(saleErrorText(t, CASH_NOT_PAYABLE)).toBe('T:pos_checkout.cash_not_payable_typed');
  });
  it('translates the cash pick limit through its matching English catalogue key', () => {
    expect(saleErrorText(t, CASH_PICK_LIMIT)).toBe('T:pos_checkout.cash_pick_limit');
    expect((en as Record<string, string>)['pos_checkout.cash_pick_limit']).toBe(CASH_PICK_LIMIT);
  });
  it('translates the cash settle limit through its matching English catalogue key', () => {
    expect(saleErrorText(t, CASH_SETTLE_LIMIT)).toBe('T:pos_checkout.cash_settle_limit');
    expect((en as Record<string, string>)['pos_checkout.cash_settle_limit']).toBe(CASH_SETTLE_LIMIT);
  });
  it('translates the core void refusal through its catalogue key', () => {
    expect(saleErrorText(t, VOID_LATER_CASH_FIRST)).toBe('T:pos_checkout.void_later_cash_first');
  });
  it('shows any other sale error as given', () => {
    expect(saleErrorText(t, 'Something else.')).toBe('Something else.');
  });
  it('the catalogue English is the core string', () => {
    expect((en as Record<string, string>)['pos_checkout.void_later_cash_first']).toBe(VOID_LATER_CASH_FIRST);
  });
});

describe('applyCoupon\'s own refusals (ADR-102 slice 2b2)', () => {
  it.each([
    [pos.COUPON_CODE_EMPTY, 'pos_sale.coupon_code_empty'],
    [pos.COUPON_SALE_CHANGED, 'pos_sale.coupon_sale_changed'],
  ])('C5: maps %j to %s, whose English is the constant', (refusal, key) => {
    expect(saleErrorText(t, refusal)).toBe(`T:${key}`);
    expect(catalogue[key]).toBe(refusal);
  });
});
