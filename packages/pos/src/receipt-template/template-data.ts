import { formatMoney } from '@tallyui/core';
import { escposMoney, resolveCodePage } from '../print/escpos/code-page';
import { changeLeftMinor } from '../receipt/cash-tender';
import type { ReceiptData } from '../receipt/types';

export interface ReceiptTemplateRow { label: string; amount: string }
export interface ReceiptTemplateLine {
  name: string;
  /** The item's SKU; empty when it has none. */
  sku?: string;
  /** `Name: value` per variant option, in `attributes` order. */
  options: { text: string }[];
  /** `<quantity> × <unit price>`. */
  detail: string;
  /** displayAmountMinor, before any discount. */
  amount: string;
  savings?: { regularPrice: string; saved: string };
  /** The line's own displayDiscounts; amount carries a leading `−`. */
  discounts: ReceiptTemplateRow[];
}
export interface ReceiptTemplateData {
  store: { name: string; addressLines: { line: string }[] };
  document: { title: string; isReprint: boolean; reprintCount: number };
  order: { number: string; date: string };
  cashier: string;
  /** The label of the `cashier` row: 'Till' when `header.cashierKind` is 'till', else 'Cashier'. */
  cashierLabel: string;
  register: string;
  customer: string;
  customerTaxIds?: { label: string; value: string }[];
  lines: ReceiptTemplateLine[];
  subtotal: string;
  lineDiscount: string;
  orderDiscount: string;
  charges: ReceiptTemplateRow[];
  /** The tax total row ('Total tax', or 'incl. Tax' on tax-inclusive prices); present when taxMinor is non-zero and the charged (non-zero) rate rows alone do not already show it (any count other than one charged rate equal to taxMinor). The default HTML template prints it above the rate rows and indents them as its breakdown. */
  taxTotal?: ReceiptTemplateRow;
  taxes: ReceiptTemplateRow[];
  total: string;
  totalSaved?: string;
  payments: { method: string; amount: string; reference: string; tender?: { paid: string; tendered: string; change: string } }[];
  change: string;
  changeInLegs?: { left: string };
  /** uvp: one row per leg a reopened unknown_variant sale paid back ("Cash returned", or "Refund owed to <method>"); present only when the sale paid back. */
  paidBack?: ReceiptTemplateRow[];
  /** What the store owes back on a reopened sale (ADR-090), present when above 0. Never shown as change. The default templates hide it when paidBack is present (paidBack names the same money per leg); kept for templates that predate paidBack. */
  refundDue?: string;
  refundParts?: ReceiptTemplateRow[];
  note: string;
  qrPayload: string;
}
export interface ReceiptTemplateOptions {
  /** Default: formatMoney({ amount: minor, currency }) ?? ''. */
  formatMoney?: (minor: number, currency: string) => string;
  /** Set when the data is for `encodeThermalTemplate`: the code page it prints on (as `RenderEscposOptions.codePage`; an unknown name is cp437).
   * The default money format then prints the ISO code where the page cannot print the currency symbol, as `encodeEscPos` does.
   * A `formatMoney` you pass is used as given. */
  escposCodePage?: string;
  /** Locale for the default formatDate (`en_US` or `en-US`); an invalid or absent one uses the device default. */
  locale?: string;
  /** Default: Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' });
   * an unparseable date is returned as given. */
  formatDate?: (iso: string) => string;
  /** Called with each leg's `method`; its return is the label. Default: 'cash' → 'Cash', 'external' → 'Card terminal', then the leg's
   * `methodTitle` when set, then an id-shaped method (lower-case letters and digits, single '-' or '_' separators) humanised ('-' and '_' to
   * spaces, first letter upper-cased: 'tally-pos' → 'Tally pos', 'card' → 'Card'); any other method prints exactly as given ('iDEAL'). */
  paymentLabel?: (method: string) => string;
}

export function receiptTemplateData(receipt: ReceiptData, options: ReceiptTemplateOptions = {}): ReceiptTemplateData {
  const formatter = options.formatMoney ?? (options.escposCodePage !== undefined ? escposMoney(resolveCodePage(options.escposCodePage)) : undefined);
  const money = (minor: number) => formatter ? formatter(minor, receipt.currency) : formatMoney({ amount: minor, currency: receipt.currency }) ?? '';
  let dateFormatter: Intl.DateTimeFormat;
  if (!options.formatDate) {
    const styles = { dateStyle: 'medium', timeStyle: 'short' } as const;
    try {
      dateFormatter = new Intl.DateTimeFormat(options.locale?.replace(/_/g, '-'), styles);
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
      dateFormatter = new Intl.DateTimeFormat(undefined, styles);
    }
  }
  const date = options.formatDate ?? ((iso: string) => {
    const parsed = new Date(iso);
    return Number.isNaN(parsed.getTime()) ? iso
      : dateFormatter.format(parsed);
  });
  const humanise = (method: string) => { if (!/^[a-z0-9]+(?:[-_][a-z0-9]+)*$/.test(method)) return method; const text = method.replace(/[-_]/g, ' '); return text.charAt(0).toUpperCase() + text.slice(1); };
  const paymentLabel = (payment: ReceiptData['payments'][number]) => options.paymentLabel ? options.paymentLabel(payment.method)
    : payment.method === 'cash' ? 'Cash' : payment.method === 'external' ? 'Card terminal'
      : payment.methodTitle || humanise(payment.method);
  const titles = {
    sale: 'Receipt', refund: 'Refund', void: 'Void', cancellation: 'Cancellation', closure: 'Z report', x_report: 'X report',
  };
  const { header, fiscal, totals } = receipt;
  const refundParts = (receipt.refundsOwed ?? []).map((entry) => ({
    label: `Refund owed to ${entry.methodTitle ?? 'this payment method'}`, amount: money(entry.amountMinor),
  }));
  if (receipt.refundsUnconfirmedMinor) refundParts.push({ label: 'Refund not confirmed', amount: money(receipt.refundsUnconfirmedMinor) });
  const left = changeLeftMinor(receipt);
  const lineDiscountMinor = totals.discountMinor - receipt.orderDiscountMinor;
  const exempt = totals.taxExempt === true && totals.taxMinor === 0;
  const charged = totals.taxLines.filter((tax) => tax.amountMinor !== 0);
  const taxShown = charged.length === 1 && charged[0]!.amountMinor === totals.taxMinor;
  return {
    store: {
      name: header.storeName,
      addressLines: (header.storeAddress ?? '').split('\n').map((line) => line.trim())
        .filter((line) => line !== '').map((line) => ({ line })),
    },
    document: { title: titles[fiscal.document_type], isReprint: fiscal.is_reprint, reprintCount: fiscal.reprint_count },
    order: { number: header.orderNumber, date: date(header.date) },
    cashier: header.cashier ?? '',
    cashierLabel: header.cashierKind === 'till' ? 'Till' : 'Cashier',
    register: receipt.register.name,
    customer: header.customer ?? '',
    customerTaxIds: (header.customerTaxIds ?? []).map(({ label, value }) => ({ label, value })),
    lines: receipt.lineItems.map((line) => ({
      name: line.name,
      sku: line.sku,
      options: Object.entries(line.attributes ?? {}).map(([name, value]) => ({ text: `${name}: ${value}` })),
      detail: `${line.quantity} × ${money(line.unitPriceMinor)}`,
      amount: money(line.displayAmountMinor),
      ...(line.savings && { savings: {
        regularPrice: money(line.savings.regularUnitPriceMinor), saved: `−${money(line.savings.savedMinor)}`,
      } }),
      discounts: line.displayDiscounts.map((discount) => ({
        label: discount.label, amount: `−${money(discount.amountMinor)}`,
      })),
    })),
    subtotal: money(totals.subtotalMinor),
    lineDiscount: lineDiscountMinor > 0 ? `−${money(lineDiscountMinor)}` : '',
    orderDiscount: receipt.orderDiscountMinor > 0 ? `−${money(receipt.orderDiscountMinor)}` : '',
    charges: [...receipt.fees, ...receipt.shipping, ...(receipt.rounding ? [receipt.rounding] : [])].map((charge) => ({
      label: charge.name, amount: money(charge.amountMinor),
    })),
    ...(totals.taxMinor !== 0 && !taxShown ? { taxTotal: { label: totals.taxInclusive ? 'incl. Tax' : 'Total tax', amount: money(totals.taxMinor) } } : {}),
    taxes: exempt ? [{ label: 'Tax exempt', amount: money(0) }] : totals.taxLines.map((tax) => ({
      label: (totals.taxInclusive ? 'incl. ' : '') + tax.label, amount: money(tax.amountMinor),
    })),
    total: money(totals.totalMinor),
    ...(totals.totalSavedMinor && { totalSaved: money(totals.totalSavedMinor) }),
    payments: receipt.payments.map((payment) => ({
      method: paymentLabel(payment), amount: money(payment.amountMinor), reference: payment.reference ?? '',
      ...(payment.tender && { tender: {
        paid: money(payment.tender.paidMinor), tendered: money(payment.tender.tenderedMinor),
        change: payment.tender.changeMinor > 0 ? money(payment.tender.changeMinor) : '',
      } }),
    })),
    change: receipt.changeDueMinor > 0 ? money(receipt.changeDueMinor) : '',
    ...(receipt.payments.some((p) => p.tender) && { changeInLegs: { left: left > 0 ? money(left) : '' } }),
    ...(receipt.paidBack?.length ? { paidBack: receipt.paidBack.map((entry) => ({
      label: entry.kind === 'cash_returned' ? 'Cash returned' : `Refund owed to ${entry.methodTitle ?? 'this payment method'}`,
      amount: money(entry.amountMinor),
    })) } : {}),
    ...(receipt.refundDueMinor && receipt.refundDueMinor > 0 ? { refundDue: money(receipt.refundDueMinor) } : {}),
    ...(refundParts.length ? { refundParts } : {}),
    note: receipt.footer.note ?? '',
    qrPayload: fiscal.qr_payload,
  };
}
