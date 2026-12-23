import { describe, expect, it } from 'vitest';
import { formatMoney, paymentMethodOf, type ReceiptTemplate } from '@tallyui/core';
import { createOrderBuilder } from '../order/order-builder';
import type { Order } from '../order/types';
import { finalizeOrder } from '../pos-order/finalize';
import type { PosOrder } from '../pos-order/types';
import { encodeEscPos } from '../print/escpos/encode';
import { buildReceiptData, cutInChange } from '../receipt/build-receipt-data';
import { buildReceiptDataFromPosOrder } from '../receipt/reprint';
import type { ReceiptData } from '../receipt/types';
import { DEFAULT_RECEIPT_TEMPLATES, receiptTemplateData, renderReceiptHtml, renderStoreReceiptTemplate, wcposSourceFromPosOrder, wcposSourceFromSentOrder } from './index';

const config = { storeName: 'S' };
const format = { formatMoney: (minor: number) => `USD ${(minor / 100).toFixed(2)}` };
const cash = { id: 'cash', method: 'cash', amountMinor: 70, tenderedMinor: 70, changeMinor: 0, paidBackMinor: 30, paidBackKind: 'cash_returned' } as const;
const card = { id: 'card', method: 'external', methodId: 'reader', amountMinor: 70, paidBackMinor: 30, paidBackKind: 'terminal_refund_owed' } as const;
const zeroCash = { ...cash, amountMinor: 0, tenderedMinor: 50, changeMinor: 50 };
const uncut = { id: 'cash0', method: 'cash', amountMinor: 100, tenderedMinor: 120, changeMinor: 20 } as const;
function payBackSale(payments: PosOrder['payments']) {
  const builder = createOrderBuilder({ currency: 'USD', taxContext: { getTaxRatePpm: () => 0, pricesIncludeTax: false } });
  const totalMinor = payments.reduce((sum, leg) => sum + leg.amountMinor, 0);
  builder.addLine({ productId: 'kept', name: 'Kept', unitPrice: { amount: totalMinor, currency: 'USD' } });
  for (const leg of payments) builder.addPayment({ method: leg.method, methodId: leg.methodId, reopened: true, amountMinor: leg.amountMinor + (leg.paidBackMinor ?? 0) });
  const order: Order = { ...builder.getSnapshot(), reopenedFor: 'unknown_variant' };
  const stored: PosOrder = { id: order.id, createdAt: order.createdAt, updatedAt: order.updatedAt, commandId: 'cmd', syncStatus: 'pending',
    lines: [], customer: null, currency: 'USD', pricesIncludeTax: false, taxRounding: { granularity: 'per_order', mode: 'half_away_from_zero' },
    discountMinor: 0, subtotalMinor: totalMinor, taxMinor: 0, totalMinor, payments, refundDueMinor: order.paidMinor - totalMinor };
  return { order, stored };
}

const f2t = [{ ...cash, amountMinor: 20, tenderedMinor: 50, changeMinor: 30, paidBackMinor: 10 }];
const exactZero = { ...cash, amountMinor: 0, tenderedMinor: 0 };
const v5 = [exactZero, card];
const returned = 'Cash returned';
const owed = 'Refund owed to this payment method';
const cases: [string, PosOrder['payments'], [string, number][], number, number, number[], number?, string[]?][] = [
  ['F2T', f2t, [[returned, 10]], 20, 30, [50]],
  ['uncut change, then a partly cut leg', [uncut, { ...f2t[0], id: 'cash2' }], [[returned, 10]], 40, 50, [120, 50]],
  ['F2T0', [zeroCash], [[returned, 30]], 20, 50, [50]],
  ['V1', [cash], [[returned, 30]], 0, 30, [100]],
  ['V1-0', [exactZero], [[returned, 30]], 0, 30, [30]],
  ['V3', [card], [[owed, 30]], 0, 0, [70], 30, ['external']],
  ['V5', v5, [[returned, 30], [owed, 30]], 0, 30, [30, 70], 30, ['cash', 'external']],
  ['cash part + card untouched', [cash, { ...card, paidBackMinor: undefined, paidBackKind: undefined }], [[returned, 30]], 0, 30, [100, 70]],
  ['kept reopened + newer cut partly', [{ ...cash, amountMinor: 100, tenderedMinor: 100, paidBackMinor: undefined, paidBackKind: undefined }, { ...f2t[0], id: 'cash2' }],
    [[returned, 10]], 20, 30, [100, 50]],
  ['reopened cut partly + newer cut to 0', [{ ...cash, amountMinor: 90, tenderedMinor: 90, paidBackMinor: 10 }, { ...zeroCash, id: 'cash2' }],
    [[returned, 10], [returned, 30]], 20, 60, [100, 50]],
  ['newer exact tender cut partly', [{ ...cash, amountMinor: 20, tenderedMinor: 30, changeMinor: 10, paidBackMinor: 10 }], [[returned, 10]], 0, 10, [30]],
  ['cash to 0 + card to 0', [exactZero, { ...card, amountMinor: 0, paidBackMinor: 100 }], [[returned, 30], [owed, 100]], 0, 30, [30], 100, ['cash']],
  ['newer exact tender cut to 0', [{ ...cash, amountMinor: 0, tenderedMinor: 30, changeMinor: 30, paidBackMinor: 30 }], [[returned, 30]], 0, 30, [30]],
  ['kept reopened + newer cut to 0', [{ ...cash, amountMinor: 100, tenderedMinor: 100, paidBackMinor: undefined, paidBackKind: undefined }, { ...zeroCash, id: 'cash2' }],
    [[returned, 30]], 20, 50, [100, 50]],
  ['two cards, later cut to 0', [{ ...card, paidBackMinor: 10 }, { ...card, id: 'card2', amountMinor: 0, paidBackMinor: 50 }],
    [[owed, 10], [owed, 50]], 0, 0, [70], 60, ['external']],
];

describe.each(cases)('%s', (_name, legs, cuts, change, cashBack, amounts, refund, methodIds) => {
  it('formats the pay-back and any refund due on live and reprinted receipts', () => {
    const { order, stored } = payBackSale(legs);
    for (const receipt of [buildReceiptData(order, config, stored), buildReceiptDataFromPosOrder(stored, config)]) {
      const data = receiptTemplateData(receipt, format);
      expect(data.paidBack).toStrictEqual(cuts.map(([label, amount]) => ({ label, amount: format.formatMoney(amount) })));
      expect(data.change).toBe(change ? format.formatMoney(change) : '');
      if (refund) expect(data.refundDue).toBe(format.formatMoney(refund));
      else expect(data).not.toHaveProperty('refundDue');
    }
  });

  it('balances the printed tender and all cash handed back on both WCPOS paths', () => {
    const { order, stored } = payBackSale(legs);
    for (const source of [wcposSourceFromPosOrder(stored, config), wcposSourceFromSentOrder(order, config, stored)]) {
      expect(source.changeMinor).toBe(cashBack);
      expect(source.payments.map((leg) => leg.amountMinor)).toStrictEqual(amounts);
      expect(source.payments.reduce((sum, leg) => sum + leg.amountMinor, 0) - source.changeMinor!).toBe(stored.totalMinor);
      expect(source.payments.reduce((sum, leg) => sum + (leg.changeMinor ?? 0), 0)).toBe(source.changeMinor);
      expect(source.payments.filter((leg) => leg.methodId === 'cash').map((leg) => leg.tenderedMinor! - (leg.changeMinor ?? 0)))
        .toStrictEqual(stored.payments.filter((leg) => leg.method === 'cash').map((leg) => leg.amountMinor));
      if (refund) {
        expect(source.refundDueMinor).toBe(refund);
        expect(source.payments.map((leg) => leg.methodId)).toStrictEqual(methodIds);
      } else expect(source).not.toHaveProperty('refundDueMinor');
    }
  });

  it('prints each payment as handed over on the receipt data, HTML and ESC/POS, live and reprint', () => {
    const { order, stored } = payBackSale(legs);
    const live = buildReceiptData(order, config, stored);
    const formatted = amounts.map(format.formatMoney);
    for (const receipt of [live, buildReceiptDataFromPosOrder(stored, config)]) {
      expect(receipt.payments.map((p) => p.amountMinor)).toStrictEqual(amounts);
      const paid = receipt.payments.reduce((sum, p) => sum + p.amountMinor, 0);
      const cashReturned = receipt.paidBack!.reduce((sum, cut) => sum + (cut.kind === 'cash_returned' ? cut.amountMinor : 0), 0);
      expect(paid - receipt.changeDueMinor - cashReturned).toBe(stored.totalMinor);
      if (receipt === live) expect(receipt.payments.reduce((sum, p) => sum + (p.changeMinor ?? 0), 0)).toBe(receipt.changeDueMinor);
      for (const paper of ['58mm', '80mm'] as const) {
        const payments = rows(renderReceiptHtml(receipt, { ...format, paper })).filter((row) => row.startsWith('Cash | ') || row.startsWith('Card terminal | '));
        expect(payments.map((row) => row.split(' | ').at(-1))).toStrictEqual(formatted);
      }
      const lines = textLines(bytes(receipt, 48)).filter((line) => /^(Cash|Card terminal)\s+USD /.test(line));
      expect(lines.map((line) => line.match(/USD \d+\.\d{2}$/)?.[0])).toStrictEqual(formatted);
    }
  });
});

function roundedPayBackDraft(): Order {
  const builder = createOrderBuilder({ currency: 'USD', taxContext: { getTaxRatePpm: () => 0, pricesIncludeTax: false } });
  builder.addLine({ productId: 'keep', name: 'Keep', unitPrice: { amount: 72, currency: 'USD' } });
  const removed = builder.addLine({ productId: 'gone', name: 'Gone', unitPrice: { amount: 130, currency: 'USD' } });
  const payment = { method: 'cash', amountMinor: 100, sessionId: 's-1', reopened: true } as const;
  const firstPaymentId = builder.addPayment(payment);
  builder.addPayment(payment);
  builder.removeItem(removed);
  builder.setCashRoundings([{ paymentId: firstPaymentId, minor: -2 }]);
  return { ...builder.getSnapshot(), reopenedFor: 'unknown_variant' };
}

it('T3: a pay-back sale with an ADR-094 cash rounding prints and balances the rounded total, live and reprint', () => {
  const order = roundedPayBackDraft();
  const stored = finalizeOrder(order, { capabilities: { orderCreate: 1, cashRounding: true } });
  expect(stored.totalMinor).toBe(70);
  for (const receipt of [buildReceiptData(order, config, stored), buildReceiptDataFromPosOrder(stored, config)]) {
    expect(receipt.rounding).toStrictEqual({ name: 'Rounding', amountMinor: -2 });
    expect(receipt.totals.totalMinor).toBe(70);
    const paid = receipt.payments.reduce((sum, leg) => sum + leg.amountMinor, 0);
    const cashReturned = receipt.paidBack!.reduce((sum, cut) => sum + (cut.kind === 'cash_returned' ? cut.amountMinor : 0), 0);
    const balance = paid - receipt.changeDueMinor - cashReturned;
    expect(balance).toBe(70);
    expect(balance).toBe(receipt.totals.totalMinor);
    expect(balance).toBe(72 + receipt.rounding!.amountMinor);
  }
  for (const source of [wcposSourceFromPosOrder(stored, config), wcposSourceFromSentOrder(order, config, stored)]) {
    expect(source.payments.reduce((sum, leg) => sum + leg.amountMinor, 0) - source.changeMinor!).toBe(70);
  }
});

it('prints the full tender and returned cash on the V1 payment row on both WCPOS paths', () => {
  const { order, stored } = payBackSale([cash]);
  for (const source of [wcposSourceFromPosOrder(stored, config), wcposSourceFromSentOrder(order, config, stored)]) {
    expect(source.payments).toStrictEqual([{ methodId: 'cash', methodTitle: 'Cash', amountMinor: 100, tenderedMinor: 100, changeMinor: 30 }]);
  }
});

it('distinguishes cash cuts folded into change from exact tenders and card cuts', () => {
  expect(cutInChange(f2t[0])).toBe(true);
  expect(cutInChange(zeroCash)).toBe(true);
  expect(cutInChange(cash)).toBe(false);
  expect(cutInChange(exactZero)).toBe(false);
  expect(cutInChange(card)).toBe(false);
});

it('names the reader on a V5 refund when configured', () => {
  const { order, stored } = payBackSale(v5);
  const named = { ...config, paymentMethods: [{ ...paymentMethodOf('external'), id: 'reader', title: 'Card' }] };
  for (const receipt of [buildReceiptData(order, named, stored), buildReceiptDataFromPosOrder(stored, named)]) {
    expect(receiptTemplateData(receipt, format).paidBack?.[1]?.label).toBe('Refund owed to Card');
  }
});

function rows(html: string): string[] {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  return Array.from(doc.querySelectorAll('[style*="display: flex"]')).map((row) =>
    Array.from(row.children).map((child) => (child.textContent ?? '').trim()).join(' | '));
}

it.each(['58mm', '80mm'] as const)('prints each pay-back in order on %s paper', (paper) => {
  const rendered = (legs: PosOrder['payments']) => rows(renderReceiptHtml(buildReceiptDataFromPosOrder(payBackSale(legs).stored, config), { ...format, paper }));
  const first = rendered(f2t);
  const change = first.indexOf(`Change | ${format.formatMoney(20)}`);
  expect(change).toBeGreaterThanOrEqual(0);
  expect(first[change + 1]).toBe(`${returned} | ${format.formatMoney(10)}`);
  const split = rendered(v5);
  const returnedRow = split.indexOf(`${returned} | ${format.formatMoney(30)}`);
  expect(returnedRow).toBeGreaterThanOrEqual(0);
  expect(split[returnedRow + 1]).toBe(`${owed} | ${format.formatMoney(30)}`);
  expect([...first, ...split].some((row) => row.startsWith('Refund due'))).toBe(false);
});

const LF = '\n';
const bytes = (data: ReceiptData, columns: number, extra = {}) => Array.from(encodeEscPos(data, { columns, ...format, ...extra }));
const textLines = (encoded: number[]) => String.fromCharCode(...encoded).split(LF);

it('names the owed payment by its methodId when the till does not know the method, on HTML and ESC/POS (#3215)', () => {
  const { stored } = payBackSale([card]);
  const receipt = buildReceiptDataFromPosOrder(stored, { ...config, paymentMethods: [paymentMethodOf('cash')] });
  for (const text of [renderReceiptHtml(receipt, format), textLines(bytes(receipt, 48)).join(LF)]) {
    expect(text).toContain('Refund owed to reader');
    expect(text).not.toContain(owed);
  }
});

it.each([1, 2, 9])('prints refund parts after pay-back on thermal templates and plain ESC/POS, row %i', (row) => {
  const receipt = buildReceiptDataFromPosOrder(payBackSale(f2t).stored, config);
  const expected = ['Cash returned | USD 0.10'];
  if (row !== 1) {
    receipt.refundsOwed = [{ method: 'card', amountMinor: 400, methodTitle: 'Card' }];
    expected.push('Refund owed to Card | USD 4.00');
  }
  if (row === 9) {
    receipt.refundsUnconfirmedMinor = 600;
    expected.push('Refund not confirmed | USD 6.00');
  }
  for (const paper of ['58mm', '80mm'] as const) {
    const printed = rows(renderReceiptHtml(receipt, { ...format, paper }));
    expect(printed.filter((line) => /^(Cash returned|Refund)/.test(line))).toStrictEqual(expected);
  }
  const lines = textLines(bytes(receipt, 48)).filter((line) => /^(Cash returned|Refund)/.test(line));
  expect(lines.map((line) => line.replace(/\s+USD /, ' | USD '))).toStrictEqual(expected);
});

it('keeps Refund due for older templates but prints only the per-leg refund on default receipts', () => {
  const { stored } = payBackSale(v5);
  const sale = { kind: 'pos', order: stored } as const;
  const context = { config, pricesIncludeTax: false };
  const receipt = buildReceiptDataFromPosOrder(stored, config);
  const template: ReceiptTemplate = { id: 'legacy', title: 'Receipt', kind: 'receipt', engine: 'html', dataModel: 'tallyui',
    body: '{{#refundDue}}RD {{refundDue}}{{/refundDue}}' };
  const { refundDue } = receiptTemplateData(receipt);
  expect(refundDue).toMatch(/0\.30/);
  expect(renderStoreReceiptTemplate(template, sale, context)).toContain(`RD ${refundDue}`);
  for (const paper of ['58mm', '80mm'] as const) {
    const printed = renderStoreReceiptTemplate({ ...template, engine: 'thermal', paper, body: DEFAULT_RECEIPT_TEMPLATES[paper] }, sale, context);
    expect(printed).not.toContain('Refund due');
    expect(printed).toContain('Refund owed to');
  }
  const thermal = textLines(bytes(receipt, 48)).join(LF);
  expect(thermal).not.toContain('Refund due');
  expect(thermal).toContain('Refund owed to');
});

it('prints cash returned after change on a 32-column ESC/POS receipt', () => {
  const lines = textLines(bytes(buildReceiptDataFromPosOrder(payBackSale(f2t).stored, config), 32));
  const change = lines.findIndex((line) => /Change\s+USD 0\.20$/.test(line));
  expect(change).toBeGreaterThanOrEqual(0);
  expect(lines[change + 1]).toMatch(/^Cash returned\s+USD 0\.10$/);
  expect(lines.some((line) => line.includes('Refund due'))).toBe(false);
});

it('uses the stored sale on the first print for either store template model', () => {
  const { order, stored } = payBackSale(f2t);
  const sale = { kind: 'sent', order, stored } as const;
  const context = { config, pricesIncludeTax: false };
  const template: ReceiptTemplate = { id: 't1', title: 'Receipt', kind: 'receipt', engine: 'html', dataModel: 'tallyui',
    body: '{{change}}|{{#paidBack}}{{label}}={{amount}};{{/paidBack}}' };
  const usd = (amount: number) => formatMoney({ amount, currency: 'USD' });
  expect(renderStoreReceiptTemplate(template, sale, context)).toBe(`${usd(20)}|Cash returned=${usd(10)};`);
  expect(renderStoreReceiptTemplate({ ...template, dataModel: 'wcpos', body: '[{{totals.change_total}}]' }, sale, context)).toBe('[0.3]');
  expect(renderStoreReceiptTemplate(template, { kind: 'sent', order }, context)).not.toContain(returned);
});

it('keeps ordinary sent orders and standalone Refund due unchanged', () => {
  const builder = createOrderBuilder({ currency: 'USD', taxContext: { getTaxRatePpm: () => 0, pricesIncludeTax: false } });
  builder.addLine({ productId: 'p', name: 'Item', unitPrice: { amount: 100, currency: 'USD' } });
  builder.addPayment({ method: 'cash', amountMinor: 120 });
  const order = builder.getSnapshot();
  const receipt = buildReceiptData(order, config);
  const data = receiptTemplateData(receipt, format);
  expect(data).not.toHaveProperty('paidBack');
  expect(data).not.toHaveProperty('refundDue');
  const refund = receiptTemplateData({ ...receipt, changeDueMinor: 0, refundDueMinor: 800 }, format);
  expect(refund).not.toHaveProperty('paidBack');
  expect(refund.refundDue).toBe(format.formatMoney(800));
  const expected = {
    id: order.id, number: order.id, createdAt: order.createdAt, customerNote: '', status: 'completed', currency: 'USD',
    pricesIncludeTax: false, customer: null, fees: [], shipping: [], coupons: [], totalMinor: 100, totalTaxMinor: 0,
    lines: [{ name: 'Item', sku: '', quantity: 1, subtotalMinor: 100, subtotalTaxMinor: 0, totalMinor: 100, totalTaxMinor: 0,
      meta: [], taxes: [{ rateId: '["",0]', totalMinor: 0 }] }],
    taxLines: [{ rateId: '["",0]', label: 'Tax 0%', ratePercent: 0, taxTotalMinor: 0, shippingTaxTotalMinor: 0 }],
    payments: [{ methodId: 'cash', methodTitle: 'Cash', amountMinor: 100, tenderedMinor: 120, changeMinor: 20 }], changeMinor: 20,
  };
  expect(wcposSourceFromSentOrder(order, config)).toStrictEqual(expected);
  expect(wcposSourceFromSentOrder(order, config, undefined)).toStrictEqual(expected);
  expect(wcposSourceFromSentOrder(order, config, { payments: [{ id: 'leg', method: 'cash', amountMinor: 100, tenderedMinor: 120, changeMinor: 20 }] })).toStrictEqual(expected);
});

it('balances the cash handed over on a reprint without pay-back', () => {
  const { stored } = payBackSale([{ id: 'cash', method: 'cash', amountMinor: 70, tenderedMinor: 100, changeMinor: 30 }]);
  const source = wcposSourceFromPosOrder(stored, config);
  expect(source.payments.map((leg) => leg.amountMinor)).toStrictEqual([70]);
  expect(source.changeMinor).toBe(30);
  expect(source.payments.reduce((sum, leg) => sum + leg.amountMinor, 0)).toBe(stored.totalMinor);
  expect(source).not.toHaveProperty('refundDueMinor');
});

it('keeps both cash tenders and sums their change on an ordinary WCPOS reprint', () => {
  const { stored } = payBackSale([
    { id: 'one', method: 'cash', amountMinor: 40, tenderedMinor: 50, changeMinor: 10 },
    { id: 'two', method: 'cash', amountMinor: 80, tenderedMinor: 100, changeMinor: 20 },
  ]);
  const source = wcposSourceFromPosOrder(stored, config);
  expect(source.changeMinor).toBe(30);
  expect(source.payments).toStrictEqual([
    { methodId: 'cash', methodTitle: 'Cash', amountMinor: 40, tenderedMinor: 50, changeMinor: 10 },
    { methodId: 'cash', methodTitle: 'Cash', amountMinor: 80, tenderedMinor: 100, changeMinor: 20 },
  ]);
});
