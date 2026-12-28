import type { CustomerTaxId, StoreOrder } from '@tallyui/core';
import { noteDelivery } from '../pos-order/note-delivery';
import { refundDueOf } from '../pos-order/refund-due';
import type { PosOrder } from '../pos-order/types';
import { refundPartsOf } from '../refund/refund-parts';
import { roundMicrosToMinor, taxLinesByRate } from '../tax/exact';
import { recordedTaxByRate, storedCharges, taxedLinesFor } from '../tax/taxed-lines';
import { asSold } from './as-sold';
import { receiptMethodTitle, receiptPayBack, receiptRounding } from './build-receipt-data';
import { carriedRows } from './carried-rows';
import { cashTenders } from './cash-tender';
import { receiptCustomerTaxIds } from './customer-tax-ids';
import { type ReceiptAddresses, receiptCustomerName } from './receipt-customer';
import { receiptSavings } from './savings';
import type { ReceiptConfig, ReceiptData, ReceiptLineItem } from './types';
import { DEFAULT_SOFTWARE_NAME, RECEIPT_SCHEMA_VERSION } from './types';
import { wooGrossMinor } from './woo-gross';

/**
 * The blocks every reprint shares with `buildReceiptData`. `fiscal.reprint_count` is this reprint's ordinal, starting
 * at 1: the app passes `fiscal: { reprint_count: n }` for its n-th reprint.
 */
function reprintBlocks(config: ReceiptConfig, customer: { name?: string; email?: string; taxIds?: readonly CustomerTaxId[] } | null,
  addresses: ReceiptAddresses | null | undefined, orderId: string | undefined) {
  const name = receiptCustomerName(customer, addresses);
  const customerTaxIds = receiptCustomerTaxIds(customer?.taxIds);
  const parts = config.refunds && orderId ? refundPartsOf(config.refunds, orderId) : undefined;
  return {
    ...(parts?.owed.length ? { refundsOwed: parts.owed.map(({ methodId, amountMinor }) => {
      const methodTitle = config.paymentMethods?.find((method) => method.id === methodId)?.title?.trim();
      return { method: methodId, amountMinor, ...(methodTitle ? { methodTitle } : {}) };
    }) } : {}),
    ...(parts?.unconfirmedMinor ? { refundsUnconfirmedMinor: parts.unconfirmedMinor } : {}),
    schemaVersion: RECEIPT_SCHEMA_VERSION,
    ...(config.awaitingStore === true ? { awaitingStore: true as const } : {}),
    software: { name: DEFAULT_SOFTWARE_NAME, plugin_version: '', app_version: '', app_build: '', platform: '', ...config.software },
    register: { id: config.register ?? '', name: config.registerName ?? '' },
    fiscal: { document_type: 'sale' as const, is_reprint: true, reprint_count: 1, qr_payload: '', ...config.fiscal },
    header: {
      storeName: config.storeName, storeAddress: config.storeAddress, cashier: config.cashier,
      ...(config.cashierKind === 'till' ? { cashierKind: 'till' as const } : {}),
      ...(name ? { customer: name } : {}), ...(customerTaxIds ? { customerTaxIds } : {}), register: config.register,
    },
  };
}

const sum = (amounts: number[]) => amounts.reduce((total, amount) => total + amount, 0);

/**
 * Receipt data for reprinting the till's own stored order (ADR-081). A stored order keeps no discount labels: the order discount
 * is one row, `Order discount`, in the display mode when lines were converted. Without `display`, a converted line's discount is in its own mode.
 */
export function buildReceiptDataFromPosOrder(order: PosOrder, config: ReceiptConfig): ReceiptData {
  const { header, ...blocks } = reprintBlocks(config, order.customer, order.customer, order.serverRefs?.orderId);
  const { display, taxRounding: rounding } = order;
  const discountMinor = display ? display.discountMinor : sum(order.lines.map((line) => line.discountMinor));
  const { lineSavings, totalSavedMinor } = receiptSavings(
    order.lines.map((line) => ({ ...line, converted: line.taxInclusive !== undefined })), discountMinor);
  const exempt = order.taxExempt === true && (display ? display.taxMinor : order.taxMinor) === 0;
  const payBack = receiptPayBack(order, config);
  const tenders = payBack ? [] : cashTenders(order.payments);
  const refundDueMinor = payBack?.refundDueMinor ?? refundDueOf(order);
  const lineTaxMicros = (line: PosOrder['lines'][number]) => line.taxLines.reduce((total, row) => total + BigInt(row.taxMicros), 0n);
  let taxSoFar = order.pricesIncludeTax ? 0n : order.lines.reduce((total, line) => line.taxInclusive === undefined ? total + lineTaxMicros(line) : total, 0n);
  const lineTotals = order.lines.map((line) => {
    if (rounding.granularity === 'woocommerce' && line.netMicros !== undefined) return order.pricesIncludeTax ? wooGrossMinor(line, order, rounding.roundAtSubtotal) : line.netMinor;
    if (line.taxInclusive === undefined) return line.netMinor;
    const share = roundMicrosToMinor(taxSoFar + lineTaxMicros(line)) - roundMicrosToMinor(taxSoFar);
    taxSoFar += lineTaxMicros(line);
    return line.taxInclusive ? line.netMinor - share : line.netMinor + share;
  });
  const lineItems = order.lines.map((line, index): ReceiptLineItem => {
    const displayLine = display?.lines.find((row) => row.lineId === line.id);
    const displayAmountMinor = display ? displayLine?.amountMinor ?? 0 : line.taxInclusive !== undefined ? lineTotals[index]! + line.discountMinor : line.unitPriceMinor * line.quantity;
    const displayDiscounts = [...display
      ? (displayLine?.discounts ?? []).map((d) => ({ label: d.label ?? 'Discount', amountMinor: d.amountMinor }))
      : line.discountMinor > 0 ? [{ label: 'Discount', amountMinor: line.discountMinor }] : [],
    ...carriedRows(order.coupons, line.id, (id) => { const other = order.lines.find((row) => row.id === id);
      return other ? other.taxInclusive ?? order.pricesIncludeTax : display ? display.taxInclusive : order.pricesIncludeTax; },
    display ? display.taxInclusive : order.pricesIncludeTax, display?.coupons)];
    return {
      name: line.name,
      ...(line.attributes && Object.keys(line.attributes).length ? { attributes: { ...line.attributes } } : {}),
      sku: line.sku,
      quantity: line.quantity,
      unitPriceMinor: line.unitPriceMinor,
      ...(lineSavings[index] && { savings: lineSavings[index] }),
      lineTotalMinor: lineTotals[index]!,
      ...(line.discountMinor > 0 ? { discountMinor: line.discountMinor } : {}),
      displayAmountMinor,
      displayDiscounts,
    };
  });
  // Use a stored split unless recordedTaxByRate refuses it; otherwise compute it as buildReceiptData does.
  const taxedLines = taxedLinesFor(order.lines, storedCharges([...(order.fees ?? []), ...(order.shipping ?? [])]), order.pricesIncludeTax, order.taxRounding);
  const recorded = recordedTaxByRate(order);
  const taxLines = recorded ? recorded.map((row) => ({
    label: config.taxLabels?.[row.ratePpm] ?? row.label ?? `Tax ${row.ratePpm / 10000}%`, code: row.code, ratePpm: row.ratePpm, amountMinor: row.amountMinor,
  })) : taxLinesByRate(taxedLines, order.taxMinor, config.taxLabels, order.taxRounding)
    .map(({ label, code, ratePpm, amountMinor }) => ({ label, code, ratePpm, amountMinor }));
  const charges = (rows: Array<{ name: string; amountMinor: number }> | undefined) =>
    (rows ?? []).map(({ name, amountMinor }) => ({ name, amountMinor }));

  return {
    ...blocks,
    header: { ...header, orderNumber: order.serverRefs?.displayId || order.id, date: order.createdAt },
    lineItems,
    discounts: display && display.orderDiscountMinor > 0 ? [{ label: 'Order discount', amountMinor: display.orderDiscountMinor }] : [],
    fees: charges(display ? display.fees : order.fees),
    shipping: charges(display ? display.shipping : order.shipping),
    ...receiptRounding(order),
    orderDiscountMinor: display ? display.orderDiscountMinor : 0,
    totals: display
      ? {
        ...(exempt ? { taxExempt: true as const } : {}),
        taxInclusive: display.taxInclusive, subtotalMinor: display.subtotalMinor, discountMinor,
        ...(totalSavedMinor && { totalSavedMinor }),
        taxLines, taxMinor: display.taxMinor, totalMinor: display.totalMinor,
      }
      : {
        ...(exempt ? { taxExempt: true as const } : {}),
        taxInclusive: order.pricesIncludeTax,
        subtotalMinor: sum(lineItems.map((line) => line.displayAmountMinor)),
        discountMinor,
        ...(totalSavedMinor && { totalSavedMinor }),
        taxLines, taxMinor: order.taxMinor, totalMinor: order.totalMinor,
      },
    payments: (payBack?.payments ?? order.payments).map((p, i) => {
      const title = receiptMethodTitle(config.paymentMethods, p);
      return { method: p.method, amountMinor: p.tenderedMinor ?? p.amountMinor, reference: p.reference,
        ...(tenders[i] && { tender: tenders[i] }), ...(title ? { methodTitle: title } : {}) };
    }),
    changeDueMinor: payBack?.changeDueMinor ?? sum(order.payments.map((p) => p.changeMinor ?? 0)),
    ...(payBack && { paidBack: payBack.paidBack }),
    ...(refundDueMinor > 0 ? { refundDueMinor } : {}),
    footer: { note: order.note || undefined, ...(noteDelivery(order) === 'not_sent' ? { noteNotSent: true as const } : {}), barcode: order.id },
    currency: order.currency,
  };
}

/** Receipt data for reprinting an order read from the store with `getOrders`/`listOrders` (ADR-081). */
export function buildReceiptDataFromStoreOrder(order: StoreOrder, config: ReceiptConfig): ReceiptData {
  order = asSold(order);
  const { header, ...blocks } = reprintBlocks(config, order.customer, {
    billing: order.billingAddress, shipping: order.shippingAddress,
  }, order.id);
  const exempt = order.taxExempt === true && order.taxMinor === 0 && order.taxLines.every((line) => line.amountMinor === 0);
  const gross = (net: number, tax: number) => order.pricesIncludeTax ? net + tax : net;
  const lineItems = order.lines.map((line): ReceiptLineItem => {
    const displayAmountMinor = gross(line.subtotalMinor, line.subtotalTaxMinor);
    const lineTotalMinor = gross(line.totalMinor, line.taxMinor);
    const discount = displayAmountMinor - lineTotalMinor;
    return {
      name: line.name,
      sku: line.sku ?? '',
      quantity: line.quantity,
      unitPriceMinor: line.quantity === 0 ? 0 : Math.round(displayAmountMinor / line.quantity),
      lineTotalMinor,
      ...(discount > 0 ? { discountMinor: discount } : {}),
      displayAmountMinor,
      displayDiscounts: discount > 0 ? [{ label: 'Discount', amountMinor: discount }] : [],
    };
  });
  const charges = (rows: StoreOrder['fees']) => rows.map(({ name, totalMinor, taxMinor }) => ({ name, amountMinor: gross(totalMinor, taxMinor) }));

  return {
    ...blocks,
    header: { ...header, orderNumber: order.reference, date: order.placedAt },
    lineItems,
    discounts: order.coupons.map(({ code, discountMinor, discountTaxMinor }) => ({ label: code, amountMinor: gross(discountMinor, discountTaxMinor) })),
    fees: charges(order.fees),
    shipping: charges(order.shipping),
    ...(order.cashRoundingMinor ? { rounding: { name: 'Rounding', amountMinor: order.cashRoundingMinor } } : {}),
    orderDiscountMinor: 0,
    totals: {
      ...(exempt ? { taxExempt: true as const } : {}),
      taxInclusive: order.pricesIncludeTax,
      subtotalMinor: sum(lineItems.map((line) => line.displayAmountMinor)),
      discountMinor: sum(lineItems.map((line) => line.discountMinor ?? 0)),
      taxLines: order.taxLines.map(({ label, code, ratePpm, amountMinor }) => ({ label, ...(code !== undefined ? { code } : {}), ratePpm, amountMinor })),
      taxMinor: order.taxMinor, totalMinor: order.totalMinor,
    },
    payments: order.payments.map((p) => ({
      method: p.printTitle && p.title ? p.title : p.kind ?? p.title ?? p.method, amountMinor: p.amountMinor,
    })),
    changeDueMinor: 0,
    footer: { barcode: order.reference },
    currency: order.currency,
  };
}
