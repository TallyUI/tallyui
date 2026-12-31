/**
 * The register's closure and X-report documents (ADR-032): WCPOS's receipt-template envelope, so
 * its shipped templates and renderer can be copied in later (ADR-032, backlog 48). Port
 * provenance (ADR-032 amendment 1): WCPOS `next` `3b5331b5c` `closure-document.ts`.
 *
 * Neutral changes: money is a2's integer minor units on input, from `Closure`'s/`RegisterSession`'s
 * own fields AND from `breakdowns` (`writeClosure` freezes `payment_methods`, `opening_float`,
 * `movements` and `tax_rates` in the same minor-unit convention as the closure row itself — it is
 * not an opaque, already-decimal blob). `buildClosureDocument` converts every `*_minor`/`amountMinor`
 * breakdown field to the decimal strings the envelope carries with `minorToDecimal` at
 * `ClosureContext.exponent` (b1's `exportCsv` does the same); `number` is a2's `Closure.number`
 * (`printed_number`/`server_number` don't exist); `store_id` is sourced from a2's `store_key`;
 * date-fns/`@date-fns/tz` become `Intl`, following a2's `businessDayOf`; a cashier id stays a2's
 * string id (not WCPOS's numeric one).
 */
import { minorUnitDigits } from '@tallyui/core';
import { DEFAULT_SOFTWARE_NAME } from '../receipt/types';
import { closureFigures, type ClosureFigures } from './closure-figures';
import type { PaymentMethodTotals } from './closure-payment-methods';
import { ENGLISH_CLOSURE_LABELS } from './document-labels';
import { minorToDecimal, formatDecimalMoney } from './money';
import type { Closure, RegisterSession } from './schemas';

type Values = Record<string, unknown>;

/**
 * The Z report's line when a session's sales used more than one tax rounding (#287; wording approved by the Front
 * desk, 2026-09-30). The closure template lives in the apps, so the document carries it ready to print.
 */
export const TAX_ROUNDING_MIXED_NOTE = "This register's sales used more than one tax rounding method. Each sale's tax is as its receipt showed.";
/** The Z report's line when the session holds a reopened sale: its tax rates are the whole order's (ADR-090 ruling 38). */
export const TAX_STORE_PAID_NOTE = 'Tax rates include tax on amounts paid earlier in the store.';
/** The Z report's line when refund tax is not all by rate (ADR-097; wording approved by the Front desk, 29 Nov, replacing batch 8). */
export const REFUND_TAX_NOTE = 'Refund tax is shown by rate for returned items and shipping. Refund tax with no recorded rate is listed separately; adjustment refunds and older refunds are in the refund total only.';
/**
 * The Z report's line when late refunds were paid out from this drawer (#1537).
 */
export const LATE_REFUND_NOTE = "Late refunds were made in an earlier session and paid out from this drawer. Their tax and rounding are listed with them, not in this report's tax and rounding totals.";
export const LATE_CARD_PAYMENTS_NOTE = "These payments belong to earlier sessions. They are not in this report's sales, takings or tax.";
export function lateCardUnknownNote(closureNumber: number): string {
  return `Session #${closureNumber} was closed by an earlier version, so this till can't tell whether its report counted this payment.`;
}
export function notedLateRefundNote(rows: unknown): string {
  const note = 'These refunds were made in an earlier session and are in no figure of this report.';
  const cash = Array.isArray(rows) ? rows.filter(row => Number.isFinite(row?.by_method?.cash) && row.by_method.cash > 0) : [];
  if (!cash.length) return note;
  const shortage = ' Cash paid out before this session opened can show as a shortage where the drawer was next counted: ';
  return note + shortage + (cash.some(row => !Number.isFinite(row.closure_number))
    ? 'at an earlier close, at this opening, or on another till that took the register over.'
    : 'at an earlier close, or at this opening.');
}
/** `writeClosure`'s own `breakdowns.movements` shape (session-store.ts): every entry carries at
 * least a string `id` and `reason`, so callers can read them without a cast. */
type BreakdownMovement = Values & { id: string; reason: string };

export type ClosureContext = {
  store: Values;
  /** The `software.name` closure and report documents carry; absent means `DEFAULT_SOFTWARE_NAME`. */
  softwareName?: string;
  currency: string;
  timezone: string;
  locale: string;
  printedAt: string;
  /** Minor-unit decimal places for every money field the envelope carries. */
  exponent: number;
  formatMoney: (value: string) => string;
  i18n: Record<string, string>;
  /** Overrides an X-report's `server_expected` tender map, in minor units. */
  expected?: Record<string, number>;
  /** Method id → the till's display name, for tender sections and payment-method rows (#2461). */
  tenderLabels?: Record<string, string>;
  /**
   * `buildXReportDocument`'s own breakdowns merge only (unlike `buildClosureDocument`'s frozen
   * `Closure.breakdowns`): its money fields are still expected as decimal strings, not minor
   * units. Job c's X-report caller, once it exists, converts them before passing this in.
   */
  breakdowns?: Values;
  /**
   * `useRegisterSession().paymentMethods`, in minor units: an X report's payment lines, used in place of
   * `breakdowns.payment_methods`. `buildClosureDocument` ignores it: a Z prints what it froze. These are takings, so a
   * host leaves it out of an X report printed for a blind cashier.
   */
  paymentMethods?: PaymentMethodTotals;
};

export type CreateClosureContextOptions = {
  currency: string;
  store: Record<string, unknown>;
  softwareName?: string;
  /** Defaults to minorUnitDigits(currency) from @tallyui/core. */
  exponent?: number;
  /** Defaults to the runtime's Intl locale. */
  locale?: string;
  /** Defaults to 'device' (formatClosureDate then uses the runtime's zone). */
  timezone?: string;
  /** Defaults to new Date().toISOString(). */
  printedAt?: string;
  /** Merged over ENGLISH_CLOSURE_LABELS; extra keys pass through to i18n. */
  labels?: Record<string, string>;
  expected?: Record<string, number>;
  /** Method id → the till's display name, for tender sections and payment-method rows (#2461). */
  tenderLabels?: Record<string, string>;
  breakdowns?: Record<string, unknown>;
  /** An X report's payment lines, in minor units (`ClosureContext.paymentMethods`). */
  paymentMethods?: PaymentMethodTotals;
};

export function createClosureContext(options: CreateClosureContextOptions): ClosureContext {
  const currency = options.currency.toUpperCase();
  const exponent = options.exponent ?? minorUnitDigits(currency);
  const locale = options.locale ?? new Intl.NumberFormat().resolvedOptions().locale;
  return {
    store: options.store, currency, exponent, locale,
    timezone: options.timezone ?? 'device',
    printedAt: options.printedAt ?? new Date().toISOString(),
    formatMoney: (v) => formatDecimalMoney(v, { currency, exponent, locale }),
    i18n: { ...ENGLISH_CLOSURE_LABELS, ...options.labels },
    ...(options.softwareName !== undefined ? { softwareName: options.softwareName } : {}),
    ...(options.expected !== undefined ? { expected: options.expected } : {}),
    ...(options.tenderLabels !== undefined ? { tenderLabels: options.tenderLabels } : {}),
    ...(options.breakdowns !== undefined ? { breakdowns: options.breakdowns } : {}),
    ...(options.paymentMethods !== undefined ? { paymentMethods: options.paymentMethods } : {}),
  };
}

const decimalMap = (minor: Record<string, number>, exponent: number): Record<string, string> =>
  Object.fromEntries(Object.entries(minor).map(([key, value]) => [key, minorToDecimal(value, exponent)]));

/** `writeClosure`'s frozen minor-unit breakdown money (`payment_methods`, `tax_rates`,
 * `opening_float`, `movements[].amountMinor`) → the decimal strings the envelope carries. */
function decimalizeBreakdowns(breakdowns: Values, exponent: number): Values {
  const dec = (m: unknown) => (typeof m === 'number' ? minorToDecimal(m, exponent) : m);
  const group = (key: string, pairs: [string, string][]) => {
    const source = breakdowns[key] as Record<string, Values> | undefined;
    return (
      source &&
      Object.fromEntries(
        Object.entries(source).map(([id, entry]) => [
          id,
          { ...entry, ...Object.fromEntries(pairs.map(([from, to]) => [to, dec(entry[from])])) },
        ]),
      )
    );
  };
  // The float's figures through closureFigures; an unknown one stays `null`, as writeClosure writes it.
  const float = closureFigures({ breakdowns }).openingFloat;
  const decOrNull = (m: number | undefined) => (m === undefined ? null : minorToDecimal(m, exponent));
  return {
    ...breakdowns,
    ...(breakdowns.payment_methods
      ? { payment_methods: group('payment_methods', [['sales_minor', 'sales'], ['refunds_minor', 'refunds']]) }
      : {}),
    ...(breakdowns.tax_rates
      ? { tax_rates: group('tax_rates', [['net_minor', 'net'], ['tax_minor', 'tax'], ['gross_minor', 'gross']]) }
      : {}),
    ...(breakdowns.opening_float
      ? {
          opening_float: {
            expected_minor: float.expectedMinor ?? null, counted_minor: float.countedMinor ?? null,
            variance_minor: float.varianceMinor ?? null, expected: decOrNull(float.expectedMinor),
            counted: decOrNull(float.countedMinor), variance: decOrNull(float.varianceMinor),
            ...(float.drawerCountMinor !== undefined && { drawer_count: dec(float.drawerCountMinor) }),
            ...(float.heldMinor !== undefined && { held: dec(float.heldMinor) }),
          },
        }
      : {}),
    ...(breakdowns.movements
      ? { movements: (breakdowns.movements as BreakdownMovement[]).map((m) => ({ ...m, amount: dec(m.amountMinor) })) }
      : {}),
    ...(breakdowns.cash_rounding_minor !== undefined ? { cash_rounding: dec(breakdowns.cash_rounding_minor) } : {}),
    // #1537: each late refund's money, with its own tax by rate and rounding.
    ...Object.fromEntries(['late_refunds', 'noted_late_refunds'].filter((key) => Array.isArray(breakdowns[key]))
      .map((key) => [key, (breakdowns[key] as Values[]).map((entry) => ({
          ...entry, amount: dec(entry.amount_minor),
          ...(entry.by_method && typeof entry.by_method === 'object'
            ? { by_method: Object.fromEntries(Object.entries(entry.by_method as Values).map(([method, minor]) => [method, dec(minor)])) }
            : {}),
          ...(entry.tax_minor !== undefined ? { tax: dec(entry.tax_minor) } : {}),
          ...(entry.cash_rounding_minor !== undefined ? { cash_rounding: dec(entry.cash_rounding_minor) } : {}),
          ...(entry.tax_unassigned_minor !== undefined ? { tax_unassigned: dec(entry.tax_unassigned_minor) } : {}),
          ...(Array.isArray(entry.tax_rates)
            ? { tax_rates: (entry.tax_rates as Values[]).map((rate) => ({ ...rate, net: dec(rate.net_minor), tax: dec(rate.tax_minor) })) }
            : {}),
        }))])),
    ...(breakdowns.refunds_tax_minor !== undefined ? { refunds_tax: dec(breakdowns.refunds_tax_minor) } : {}),
    ...(breakdowns.refunds_tax_unassigned_minor !== undefined ? { refunds_tax_unassigned: dec(breakdowns.refunds_tax_unassigned_minor) } : {}),
  };
}

// Server Receipt_Date_Formatter keys; absent dates remain empty, not today's date.
export function formatClosureDate(
  value: string | null | undefined,
  context: Pick<ClosureContext, 'timezone' | 'locale'>,
) {
  const date = value
    ? new Date(/[Zz]|[+-]\d\d:\d\d$/.test(value) ? value : `${value.replace(' ', 'T')}Z`)
    : null;
  const timeZone = context.timezone === 'device' ? undefined : context.timezone;
  const display = (settings: Intl.DateTimeFormatOptions) =>
    date ? new Intl.DateTimeFormat(context.locale, { timeZone, ...settings, hour12: false }).format(date) : '';
  const result: Record<string, string> = {
    datetime: display({ dateStyle: 'medium', timeStyle: 'short' }),
    date: display({ dateStyle: 'medium' }),
    time: display({ timeStyle: 'short' }),
  };
  for (const style of ['short', 'long', 'full'] as const) {
    result[`datetime_${style}`] = display({ dateStyle: style, timeStyle: style === 'short' ? 'short' : style });
    result[`date_${style}`] = display({ dateStyle: style });
  }
  const parts = date
    ? Object.fromEntries(
        new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' })
          .formatToParts(date)
          .map(({ type, value: v }) => [type, v]),
      )
    : ({} as Record<string, string>);
  result.date_ymd = date ? `${parts.year}-${parts.month}-${parts.day}` : '';
  result.date_dmy = date ? `${parts.day}/${parts.month}/${parts.year}` : '';
  result.date_mdy = date ? `${parts.month}/${parts.day}/${parts.year}` : '';
  result.day = date ? parts.day : '';
  result.month = date ? parts.month : '';
  result.year = date ? parts.year : '';
  for (const style of ['short', 'long'] as const) {
    result[`weekday_${style}`] = display({ weekday: style });
    result[`month_${style}`] = display({ month: style });
  }
  return result;
}

// Generic over the row so its own literal fields (e.g. `Closure`'s `unsynced_count: number`)
// survive the `money(row, [...])` spread below into the return type, instead of widening to
// `Values`'s `unknown` — the same reason `BreakdownMovement` types the movements mapping.
function envelope<R extends Values>(row: R, context: ClosureContext, xreport = false, storedNoted?: unknown) {
  const money = <T extends Values, K extends string>(values: T, fields: K[]) =>
    Object.assign(
      {},
      values,
      Object.fromEntries(fields.map((key) => [`${key}_display`, context.formatMoney(String(values[key] ?? ''))])),
    ) as T & Record<`${K}_display`, string>;
  const breakdowns = (row.breakdowns ?? {}) as Values;
  const { cardsToCheck, lateCardPayments: late, terminalRefundsOwed, heldCashNotInSales, heldOutSales, varianceNote, cashiers, discardedParkedSales, takenOutsideSession,
    tenderCorrections, tenderCorrectionsUnconfirmed } = closureFigures({ breakdowns });
  const dec = (minor: number) => minorToDecimal(minor, context.exponent);
  const cardRow = (card: NonNullable<typeof late>['lines'][number]) => money({
    order_id: card.orderId, payment_id: card.paymentId, state: card.state,
    name: card.state === 'captured' ? context.i18n.late_card_confirmed
      : card.holdOpen ? context.i18n.late_card_hold_open : context.i18n.late_card_not_taken,
    closure_number: card.closureNumber, closed_at: formatClosureDate(card.closedAt, context), amount: dec(card.amountMinor),
    ...(card.saleCount !== undefined && { sale_count: card.saleCount }),
  }, ['amount']);
  const held_out_sales = heldOutSales.map((sale) => money({
    name: context.i18n.held_out_sale, sale_id: sale.saleId, store_order_id: sale.storeOrderId ?? '',
    amount: minorToDecimal(sale.amountMinor, context.exponent), cash: minorToDecimal(sale.cashMinor, context.exponent),
    confirmed_by_name: sale.confirmedByName || sale.confirmedBy || '', confirmed_at: formatClosureDate(sale.confirmedAt, context),
  }, ['amount', 'cash']));
  const note = [varianceNote, ...held_out_sales.map(({ amount_display, store_order_id, confirmed_by_name, confirmed_at }) => {
    const order = store_order_id ? ` (store order ${store_order_id})` : '';
    const by = confirmed_by_name ? ` by ${confirmed_by_name},` : '';
    return `One sale of ${amount_display}${order}, paid on the store's page, was held out of this close because it could not be added to this session. ` +
      `Confirmed${by} ${confirmed_at.datetime}. It is added to the next session.`;
  })].filter(Boolean).join(' ');
  const labels: Values = {
    opened_by_name: '', closed_by_name: '', approved_by_name: '',
    ...Object.fromEntries(Object.entries(breakdowns).filter(([key]) => key.endsWith('_name'))),
    ...(breakdowns.labels as Values),
  };
  const rows = (key: string, fields: string[]) =>
    Object.entries((breakdowns[key] ?? {}) as Record<string, Values>).map(([entryKey, value]) =>
      money({ ...value, name: value.name ?? value.method ?? value.rate ?? entryKey }, fields),
    );
  const methods = (breakdowns.payment_methods ?? {}) as Record<string, Values>;
  const noted = !xreport && Array.isArray(breakdowns.noted_late_refunds) ? breakdowns.noted_late_refunds as Values[] : [];
  const lateRefunds = Array.isArray(breakdowns.late_refunds) ? (breakdowns.late_refunds as Values[]) : [];
  const counted = (row.counted ?? {}) as Record<string, string>;
  const expected = (row.expected ?? {}) as Record<string, string>;
  const variances = (row.variance ?? {}) as Record<string, string>;
  const own = <V>(map: Record<string, V>, key: string): V | undefined => (Object.hasOwn(map, key) ? map[key] : undefined);
  const methodLabel = (name: string) => {
    const method = Object.values(methods).find((m) => m.method === name) ?? own(methods, name);
    const label = own(context.tenderLabels ?? {}, name);
    return typeof label === 'string' && label ? label : method?.name || name.charAt(0).toUpperCase() + name.slice(1);
  };
  const tenderChange = ({ paymentId, orderId, sale, from, to, by, byName, approvedBy, approvedByName, at, amountMinor, currency }: ClosureFigures['tenderCorrections'][number]) => {
    const amount = minorToDecimal(amountMinor, currency === undefined ? context.exponent : minorUnitDigits(currency));
    // Two methods of one kind have one label for the kind, so their ids tell them apart.
    const tenderName = ({ method, methodId }: typeof from) => (methodId && own(context.tenderLabels ?? {}, methodId))
      || (from.method === to.method && methodId) || methodLabel(method);
    const approver = approvedByName || approvedBy;
    return { payment_id: paymentId, order_id: orderId, sale, name: `${context.i18n.tender_correction_sale} ${sale}`,
      from_name: tenderName(from), to_name: tenderName(to), by: byName || by, ...(approver ? { approver } : {}), changed_at: formatClosureDate(at, context),
      currency: currency ?? context.currency, amount, amount_display: currency === undefined ? context.formatMoney(amount) : `${amount} ${currency}` };
  };
  const tenders = [...new Set([...Object.keys(counted), ...Object.keys(expected)])].map((name) => {
    const variance = own(variances, name) ?? '';
    return money(
      {
        name,
        label: methodLabel(name),
        expected: own(expected, name) ?? '', counted: own(counted, name) ?? '', variance,
        has_variance: Number(variance || 0) !== 0,
        variance_label:
          variance === '' ? '' : context.i18n[Number(variance) > 0 ? 'over' : Number(variance) < 0 ? 'short' : 'exact'],
        variance_absolute_display: context.formatMoney(variance.replace('-', '')),
      },
      ['expected', 'counted', 'variance'],
    );
  });
  return {
    closure: {
      has_sales:
        Number(breakdowns.transaction_count ?? 0) > 0 || Number(row.period_sales_total || 0) !== 0 || Number(row.period_refunds_total || 0) !== 0,
      has_perpetual: row.perpetual_sales_total != null || row.perpetual_refunds_total != null,
      ...Object.fromEntries(
        ['payment_methods', 'tax_rates', 'movements'].map((key) => [`has_${key}`, Object.keys((breakdowns[key] as Values) ?? {}).length > 0]),
      ),
      has_cash_rounding: breakdowns.cash_rounding !== undefined,
      ...(breakdowns.tax_rounding_mixed === true ? { tax_rounding_note: TAX_ROUNDING_MIXED_NOTE } : {}),
      ...(breakdowns.tax_includes_store_paid === true ? { tax_store_paid_note: TAX_STORE_PAID_NOTE } : {}),
      ...(breakdowns.refunds_tax_partial === true ? { refund_tax_note: REFUND_TAX_NOTE } : {}),
      ...money(row, ['period_sales_total', 'period_refunds_total', 'perpetual_sales_total', 'perpetual_refunds_total', 'unsynced_total']),
      ...(held_out_sales.length ? { has_held_out_sales: true, held_out_sales } : {}),
      ...(note ? { has_variance_note: true } : {}),
      ...(breakdowns.cash_rounding !== undefined
        ? { cash_rounding: money({ name: context.i18n.cash_rounding, amount: breakdowns.cash_rounding }, ['amount']) } : {}),
      ...(breakdowns.refunds_tax_unassigned !== undefined
        ? { refund_tax_unassigned: money({ name: context.i18n.refund_tax_unassigned, amount: breakdowns.refunds_tax_unassigned }, ['amount']) } : {}),
      ...(cardsToCheck ? {
        has_cards_to_check: true,
        cards_to_check: money({ name: context.i18n.cards_to_check, count: cardsToCheck.count,
          ...(!xreport && cardsToCheck.carried.length > 0 && { carried: cardsToCheck.carried.map(card => money({
            order_id: card.orderId, payment_id: card.paymentId, closure_number: card.closureNumber ?? null,
            closed_at: formatClosureDate(card.closedAt, context), amount: dec(card.amountMinor),
          }, ['amount'])) }),
          amount: minorToDecimal(cardsToCheck.amountMinor, context.exponent) }, ['amount']),
      } : {}),
      ...(!xreport && late ? { has_late_card_payments: true, late_card_payments: {
        name: context.i18n.late_card_payments, note: LATE_CARD_PAYMENTS_NOTE,
        lines: late.lines.map(cardRow),
        unknown: late.unknown.map(card => ({ ...cardRow(card), note: lateCardUnknownNote(card.closureNumber) })),
        ...(late.inMinor !== undefined && money({ in: dec(late.inMinor) }, ['in'])),
        ...(late.outMinor !== undefined && money({ out: dec(late.outMinor) }, ['out'])),
        ...(late.netMinor !== undefined && money({ net: dec(late.netMinor) }, ['net'])),
        ...(late.saleCount !== undefined && { sale_count: late.saleCount }),
        tax_rates: late.taxRates.map(rate => money({
          rate: String(rate.ratePpm / 10000), ...(rate.code !== undefined && { code: rate.code }),
          net: dec(rate.netMinor), tax: dec(rate.taxMinor),
        }, ['net', 'tax'])),
      } } : {}),
      ...(terminalRefundsOwed ? { has_terminal_refunds_owed: true,
        terminal_refunds_owed: money({ name: context.i18n.terminal_refunds_owed, count: terminalRefundsOwed.count,
          amount: minorToDecimal(terminalRefundsOwed.amountMinor, context.exponent) }, ['amount']),
      } : {}),
      ...(heldCashNotInSales ? { has_held_cash_not_in_sales: true,
        held_cash_not_in_sales: money({ name: context.i18n.held_cash_not_in_sales, order_ids: heldCashNotInSales.orderIds,
          amount: minorToDecimal(heldCashNotInSales.amountMinor, context.exponent) }, ['amount']),
      } : {}),
      // #1537: late refunds paid out from this drawer, each its own line, and the note saying why they stand apart.
      ...(lateRefunds.length > 0 ? {
        has_late_refunds: true,
        // #1537: `cash` is the cash that left this drawer, beside the refund's total `amount`.
        late_refunds: lateRefunds.map((entry) => {
          const cash = (entry.by_method as Values | undefined)?.cash;
          return cash === undefined
            ? money({ ...entry, name: context.i18n.late_refund }, ['amount', 'tax', 'cash_rounding'])
            : money({ ...entry, name: context.i18n.late_refund, cash }, ['amount', 'cash', 'tax', 'cash_rounding']);
        }),
        late_refund_note: LATE_REFUND_NOTE,
      } : {}),
      ...(noted.length ? {
        has_noted_late_refunds: true,
        noted_late_refunds: noted.map((entry) => {
          const name = entry.answer === 'paid_out' ? context.i18n.late_refund_paid_before : context.i18n.late_refund_no_cash;
          const cash = (entry.by_method as Values | undefined)?.cash;
          return cash === undefined
            ? money({ ...entry, name }, ['amount', 'tax', 'cash_rounding'])
            : money({ ...entry, name, cash }, ['amount', 'cash', 'tax', 'cash_rounding']);
        }),
        noted_late_refund_note: notedLateRefundNote(storedNoted),
      } : {}),
      ...(discardedParkedSales.length ? {
        has_discarded_parked_sales: true,
        discarded_parked_sales: discardedParkedSales.map(({ draftId, customer, approvedBy, approvedByName, discardedAt, unreadable, currency, totalMinor, byMethod, cashGivenBackMinor, cashKeptMinor }) => {
          const minor = unreadable ? totalMinor : Object.keys(byMethod).length === 0 ? undefined : Object.values(byMethod).reduce((sum, value) => sum + value, 0);
          const exponent = currency === undefined ? context.exponent : minorUnitDigits(currency);
          const amount = minor === undefined ? null : minorToDecimal(minor, exponent);
          const notes = unreadable ? [context.i18n.discarded_unreadable] : [];
          const cash: { cash_given_back?: string; cash_kept?: string } = {};
          if (cashGivenBackMinor !== undefined) {
            cash.cash_given_back = minorToDecimal(cashGivenBackMinor, exponent);
            notes.push(`${context.i18n.discarded_cash_given_back} ${currency === undefined ? context.formatMoney(cash.cash_given_back) : `${cash.cash_given_back} ${currency}`}`);
          }
          if (cashKeptMinor !== undefined) {
            cash.cash_kept = minorToDecimal(cashKeptMinor, exponent);
            notes.push(`${context.i18n.discarded_cash_kept} ${currency === undefined ? context.formatMoney(cash.cash_kept) : `${cash.cash_kept} ${currency}`}`);
          }
          return { draft_id: draftId, name: `${context.i18n.discarded_parked_sale} ${draftId}`, customer: customer ?? '',
            approved_by: approvedBy ?? '', approved_by_name: approvedByName ?? approvedBy ?? '', discarded_at: formatClosureDate(discardedAt, context),
            unreadable, note: notes.join('; '), ...cash, currency: currency ?? context.currency,
            amount, amount_display: amount === null ? '' : currency === undefined ? context.formatMoney(amount) : `${amount} ${currency}` };
        }),
      } : {}),
      ...(takenOutsideSession.length ? {
        has_taken_outside_session: true,
        taken_outside_session: takenOutsideSession.map(({ paymentId, saleId, method, amountMinor, takenAt, counted, inSales, discarded, currency }) => {
          const { i18n } = context, amount = minorToDecimal(amountMinor, currency === undefined ? context.exponent : minorUnitDigits(currency));
          return { payment_id: paymentId, sale_id: saleId, name: `${method === 'cash' ? i18n.outside_session_cash : i18n.outside_session_payment} ${saleId}`,
            method, method_name: methodLabel(method), taken_at: formatClosureDate(takenAt, context), counted, discarded,
            note: [counted ? i18n.outside_session_counted : i18n.outside_session_not_counted,
              ...(inSales ? [i18n.outside_session_in_sales] : []), ...(discarded ? [i18n.outside_session_discarded] : [])].join('; '),
            currency: currency ?? context.currency, amount, amount_display: currency === undefined ? context.formatMoney(amount) : `${amount} ${currency}` };
        }),
      } : {}),
      ...(tenderCorrections.length ? { has_tender_corrections: true, tender_corrections: tenderCorrections.map(tenderChange) } : {}),
      ...(tenderCorrectionsUnconfirmed.length ? { has_tender_corrections_unconfirmed: true,
        tender_corrections_unconfirmed: tenderCorrectionsUnconfirmed.map(tenderChange) } : {}),
      opened_at_gmt: row.opened_at,
      opened_by: breakdowns.opened_by ?? null,
      closed_by: row.closed_by ?? null,
      approved_by: breakdowns.approved_by ?? null,
      closed_at_gmt: row.closed_at,
      opened_at: formatClosureDate(row.opened_at as string, context),
      closed_at: formatClosureDate(row.closed_at as string, context),
      tenders,
      breakdowns: {
        ...breakdowns,
        ...(note ? { variance_note: note } : {}),
        labels,
        payment_methods: Object.entries(methods).map(([entryKey, value]) => {
          const method = value.method ?? entryKey;
          const label = own(context.tenderLabels ?? {}, String(method));
          const name = typeof label === 'string' && label ? label : value.name ?? method;
          return money({ ...value, method, name }, ['sales', 'refunds']);
        }),
        tax_rates: rows('tax_rates', ['net', 'tax', 'gross']),
        opening_float: money((breakdowns.opening_float ?? {}) as Values, ['expected', 'counted', 'variance']),
        movements: ((breakdowns.movements ?? []) as BreakdownMovement[]).map((m) => ({
          ...money(m, ['amount']),
          created_at: formatClosureDate((m.created_at_gmt ?? m.created_at) as string, context),
          type_label: context.i18n[String(m.type)] ?? m.type,
          voided: !!m.voided_by,
        })),
        cashiers,
      },
    },
    store: context.store,
    register: { id: row.register_id, name: labels.register_name ?? '' },
    software: { name: context.softwareName ?? DEFAULT_SOFTWARE_NAME, plugin_version: row.software_version ?? '' },
    order: { currency: context.currency, printed: formatClosureDate(context.printedAt, context) },
    fiscal: {
      immutable_id: '', hash: '', qr_payload: '', tax_agency_code: '', signature_excerpt: '',
      document_label: '', sequence: null, signed_at: null, extra_fields: [],
      document_type: xreport ? 'xreport' : 'closure',
      receipt_number: xreport ? '' : String(row.number),
      is_sale_document: false, is_refund_document: false, is_closure_document: true,
      is_x_report: xreport,
      is_reprint: !xreport && !!row.print_count,
      reprint_count: xreport ? 0 : ((row.print_count as number) ?? 0),
    },
    i18n: context.i18n,
  };
}

export function buildClosureDocument(row: Closure, context: ClosureContext) {
  const { exponent } = context;
  const dec = (m: number) => minorToDecimal(m, exponent);
  const {
    store_key, till_expected, expected, counted, variance, period_sales_total_minor, period_refunds_total_minor,
    perpetual_sales_total_minor, perpetual_refunds_total_minor, unsynced_total_minor, ...rest
  } = row;
  return envelope(
    {
      ...rest,
      breakdowns: decimalizeBreakdowns(rest.breakdowns, exponent),
      store_id: store_key,
      till_expected: decimalMap(till_expected, exponent),
      expected: decimalMap(expected, exponent),
      counted: decimalMap(counted, exponent),
      variance: decimalMap(variance, exponent),
      period_sales_total: dec(period_sales_total_minor),
      period_refunds_total: dec(period_refunds_total_minor),
      perpetual_sales_total: dec(perpetual_sales_total_minor),
      perpetual_refunds_total: dec(perpetual_refunds_total_minor),
      unsynced_total: dec(unsynced_total_minor),
    },
    context,
    false,
    row.breakdowns.noted_late_refunds,
  );
}

export function buildXReportDocument(session: RegisterSession, context: ClosureContext) {
  const { exponent } = context;
  const dec = (m: number | null | undefined) => (m == null ? undefined : minorToDecimal(m, exponent));
  const expectedMinor = context.expected ?? session.server_expected ?? {};
  const countedMinor = session.counted ?? {};
  const varianceMinor = Object.fromEntries(
    Object.entries(countedMinor).map(([key, value]) => [key, value - (expectedMinor[key] ?? 0)]),
  );
  return envelope(
    {
      id: session.id,
      register_id: session.register_id,
      store_id: session.store_key,
      opened_at: session.opened_at_gmt,
      expected: decimalMap(expectedMinor, exponent),
      counted: decimalMap(countedMinor, exponent),
      variance: decimalMap(varianceMinor, exponent),
      breakdowns: {
        ...context.breakdowns,
        ...(context.paymentMethods !== undefined ? decimalizeBreakdowns({ payment_methods: context.paymentMethods }, exponent) : {}),
        opening_float: {
          expected: dec(session.expected_float_minor), counted: dec(session.counted_float_minor),
          variance: dec(session.opening_variance_minor),
          ...(session.opening_counted_minor != null && { drawer_count: dec(session.opening_counted_minor) }),
          ...(session.opening_held_minor != null && { held: dec(session.opening_held_minor) }),
        },
      },
    },
    context,
    true,
  );
}
