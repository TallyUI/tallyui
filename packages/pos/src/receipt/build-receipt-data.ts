import type { PaymentMethodDescriptor } from '@tallyui/core';
import type { Discount, Order, SentOrder } from '../order/types';
import type { PosOrder } from '../pos-order/types';
import { payBackDescriptor, sentPayments } from '../pos-order/pay-back';
import { lockedRefundDueMinor, terminalRefundOwedMinor } from '../pos-order/refund-due';
import { roundMicrosToMinor, taxLinesByRate } from '../tax/exact';
import { storedCharges, taxedLinesFor } from '../tax/taxed-lines';
import { carriedRows } from './carried-rows';
import { cashTenders } from './cash-tender';
import { receiptCustomerTaxIds } from './customer-tax-ids';
import { receiptCustomerName } from './receipt-customer';
import { receiptSavings } from './savings';
import type { ReceiptConfig, ReceiptData } from './types';
import { DEFAULT_SOFTWARE_NAME, RECEIPT_SCHEMA_VERSION } from './types';

/** ADR-094: the receipt's Rounding row, the sum of the order's cash roundings; none when the sum is 0. */
export function receiptRounding(order: Pick<Order, 'cashRoundings'>): Pick<ReceiptData, 'rounding'> {
  const amountMinor = (order.cashRoundings ?? []).reduce((sum, entry) => sum + entry.minor, 0);
  return amountMinor !== 0 ? { rounding: { name: 'Rounding', amountMinor } } : {};
}

/** uvp: finalize added this cash leg's cut to its changeMinor (it had a tendered amount), so tenderedMinor is still what was handed over. */
export function cutInChange(leg: PosOrder['payments'][number]): boolean {
  return leg.method === 'cash' && leg.paidBackKind === 'cash_returned' && leg.tenderedMinor !== undefined && leg.tenderedMinor > leg.amountMinor;
}

/** #1834 (desk Q1, 5 Dec 2026): a pay-back sale's legs as the customer handed them over, for every receipt model.
 *  A `cash_returned` cash leg shows its full tender (a leg cut to 0 included) and its changeMinor counts the returned cash; every other leg is as sent. */
export function handedOverLegs(payments: readonly PosOrder['payments'][number][]): PosOrder['payments'][number][] {
  return payments.flatMap((leg) => {
    if (leg.method !== 'cash' || leg.paidBackKind !== 'cash_returned') return sentPayments([leg]);
    if (cutInChange(leg)) return [{ ...leg, amountMinor: leg.tenderedMinor! }];
    const handedOver = (leg.tenderedMinor ?? leg.amountMinor) + leg.paidBackMinor!;
    return [{ ...leg, amountMinor: handedOver, tenderedMinor: handedOver, changeMinor: (leg.changeMinor ?? 0) + leg.paidBackMinor! }];
  });
}

/** #2052: the leg's method name from the till's descriptors, matched by id === (methodId ?? method); never for cash or external legs. */
export function receiptMethodTitle(methods: readonly PaymentMethodDescriptor[] | undefined, leg: { method: string; methodId?: string }): string | undefined {
  if (leg.method === 'cash' || leg.method === 'external' || !methods) return undefined;
  return methods.find((m) => m.id === (leg.methodId ?? leg.method))?.title?.trim() || undefined;
}

export function receiptPayBack(stored: Pick<PosOrder, 'payments'>, config: ReceiptConfig) {
  const cuts = stored.payments.filter((leg) => (leg.paidBackMinor ?? 0) > 0);
  if (!cuts.length) return undefined;
  const payments = handedOverLegs(stored.payments).map((leg) => leg.method === 'cash' && leg.paidBackKind === 'cash_returned' ? { ...leg, changeMinor: (leg.changeMinor ?? 0) - leg.paidBackMinor! } : leg);
  const changeDueMinor = stored.payments.reduce((total, leg) => total + (leg.changeMinor ?? 0) - (cutInChange(leg) ? leg.paidBackMinor ?? 0 : 0), 0);
  const paidBack = cuts.map((leg) => {
    // #3215: a method the till no longer has is named by its id, so a person can find the payment to refund.
    const descriptor = config.paymentMethods && payBackDescriptor(config.paymentMethods, leg);
    const title = leg.paidBackKind === 'terminal_refund_owed' && config.paymentMethods ? (descriptor ? descriptor.title?.trim() : leg.methodId ?? leg.method) : undefined;
    return { method: leg.method, amountMinor: leg.paidBackMinor!, kind: leg.paidBackKind!, ...(title ? { methodTitle: title } : {}) };
  });
  return { payments, changeDueMinor, paidBack, refundDueMinor: terminalRefundOwedMinor(stored) };
}

/** @param stored the stored sale; when it paid money back (uvp), its legs replace the draft's */
export function buildReceiptData(order: SentOrder, config: ReceiptConfig, stored?: Pick<PosOrder, 'payments'> & Partial<Pick<PosOrder, 'serverRefs'>>): ReceiptData {
  // Drops the shared helper's `netMinor` (the Z report's own use): the receipt's tax summary
  // never showed it, and an exact-shape test elsewhere in this package pins that.
  const taxedLines = taxedLinesFor(order.lineItems, storedCharges([...(order.fees ?? []), ...(order.shipping ?? [])]), order.pricesIncludeTax, order.taxRounding);
  const taxLines = taxLinesByRate(taxedLines, order.taxMinor, config.taxLabels, order.taxRounding).map(
    ({ label, code, ratePpm, amountMinor }) => ({ label, code, ratePpm, amountMinor }),
  );

  // Every receipt line is shown in the order's mode. A line whose price had the other mode is
  // converted by its tax share as the order total rounds it: the rounded running tax sum,
  // started from the exclusive lines the order already rounds, so the shares add up exactly.
  let taxSoFar = order.lineItems.reduce(
    (sum, li) => li.taxInclusive || li.priceTaxModeConverted ? sum : sum + BigInt(li.taxMicros), 0n);
  const lineTotals = order.lineItems.map((li) => {
    if (order.taxRounding?.granularity === 'woocommerce' && li.netMicros !== undefined) return order.pricesIncludeTax ? li.totalMinor! : li.netMinor;
    if (!li.priceTaxModeConverted) return li.netMinor;
    const share = roundMicrosToMinor(taxSoFar + BigInt(li.taxMicros)) - roundMicrosToMinor(taxSoFar);
    taxSoFar += BigInt(li.taxMicros);
    return li.taxInclusive ? li.netMinor - share : li.netMinor + share;
  });
  const label = (d: Discount) => d.label ?? d.couponCode ?? `${d.type} discount`;
  const customer = receiptCustomerName(order.customer, order.addresses ?? order.customer);
  const customerTaxIds = receiptCustomerTaxIds(order.customer?.taxIds);
  const payBack = stored?.payments && receiptPayBack(stored, config);
  const refundDueMinor = payBack?.refundDueMinor ?? lockedRefundDueMinor(order);
  const unrecordedChangeMinor = order.changeDueMinor - refundDueMinor;
  const tenders = payBack ? [] : cashTenders(order.payments, unrecordedChangeMinor);
  const exempt = order.taxExempt === true && order.display.taxMinor === 0;
  const { lineSavings, totalSavedMinor } = receiptSavings(
    order.lineItems.map((li) => ({ ...li, converted: !!li.priceTaxModeConverted })), order.display.discountMinor);

  return {
    schemaVersion: RECEIPT_SCHEMA_VERSION,
    software: {
      name: DEFAULT_SOFTWARE_NAME, plugin_version: '', app_version: '', app_build: '', platform: '', ...config.software,
    },
    register: { id: config.register ?? '', name: config.registerName ?? '' },
    fiscal: {
      document_type: 'sale', is_reprint: false, reprint_count: 0, qr_payload: '', ...config.fiscal,
    },
    header: {
      storeName: config.storeName,
      storeAddress: config.storeAddress,
      orderNumber: config.orderNumber?.trim() || stored?.serverRefs?.displayId?.trim() || order.id,
      date: order.createdAt,
      cashier: config.cashier,
      ...(config.cashierKind === 'till' ? { cashierKind: 'till' as const } : {}),
      ...(customer ? { customer } : {}),
      ...(customerTaxIds ? { customerTaxIds } : {}),
      register: config.register,
    },
    lineItems: order.lineItems.map((li, index) => ({
      name: li.name,
      ...(li.attributes && Object.keys(li.attributes).length ? { attributes: { ...li.attributes } } : {}),
      sku: li.sku,
      quantity: li.quantity,
      unitPriceMinor: li.unitPriceMinor,
      ...(lineSavings[index] && { savings: lineSavings[index] }),
      lineTotalMinor: lineTotals[index],
      // Line plus allocated order discounts, in the line's own mode; lineTotalMinor is already after it (ADR-062).
      ...(li.discountMinor > 0 ? { discountMinor: li.discountMinor } : {}),
      displayAmountMinor: order.display.lines[index].amountMinor,
      displayDiscounts: [...order.display.lines[index].discounts.map((row, i) => ({ label: label(li.discounts[i]), amountMinor: row.amountMinor })),
        ...carriedRows(order.coupons, li.id, (id) => order.lineItems.find((line) => line.id === id)?.taxInclusive ?? order.display.taxInclusive,
          order.display.taxInclusive, order.display.coupons)],
    })),
    discounts: order.discounts.map((d) => ({
      label: label(d),
      amountMinor: d.amountMinor,
    })),
    fees: (order.display.fees ?? []).map(({ name, amountMinor }) => ({ name, amountMinor })),
    shipping: (order.display.shipping ?? []).map(({ name, amountMinor }) => ({ name, amountMinor })),
    ...receiptRounding(order),
    orderDiscountMinor: order.display.orderDiscountMinor,
    totals: {
      ...(exempt ? { taxExempt: true as const } : {}),
      taxInclusive: order.display.taxInclusive,
      subtotalMinor: order.display.subtotalMinor,
      discountMinor: order.display.discountMinor,
      taxLines,
      taxMinor: order.display.taxMinor,
      totalMinor: order.display.totalMinor,
      ...(totalSavedMinor && { totalSavedMinor }),
    },
    payments: (payBack?.payments ?? order.payments).map((p, i) => {
      const title = receiptMethodTitle(config.paymentMethods, p);
      return {
        method: p.method,
        amountMinor: p.tenderedMinor ?? p.amountMinor,
        ...(tenders[i] && { tender: tenders[i] }),
        ...(p.changeMinor !== undefined ? { changeMinor: p.changeMinor } : {}),
        reference: p.reference,
        ...(title ? { methodTitle: title } : {}),
      };
    }),
    changeDueMinor: payBack?.changeDueMinor ?? unrecordedChangeMinor + order.payments.reduce((sum, p) => sum + (p.changeMinor ?? 0), 0),
    ...(payBack && { paidBack: payBack.paidBack }),
    ...(refundDueMinor > 0 ? { refundDueMinor } : {}),
    footer: {
      note: order.note || undefined,
      barcode: order.id,
    },
    currency: order.currency,
    ...(config.awaitingStore === true ? { awaitingStore: true as const } : {}),
  };
}
