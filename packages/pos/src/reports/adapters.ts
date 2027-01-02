import type { StoreOrder } from '@tallyui/core';
import { sentPayments } from '../pos-order/pay-back';
import { captureWarnedPayments, salePayments } from '../pos-order/till-payments';
import type { PosOrder } from '../pos-order/types';
import { asSold } from '../receipt/as-sold';
import type { PosRefund } from '../refund/pos-refund';
import { pageTenderName, takingsKey } from '../register/expected';
import { roundMicrosToMinor, taxLinesByRate } from '../tax/exact';
import { recordedTaxByRate, storedCharges, taxedLinesFor } from '../tax/taxed-lines';
import type { LineJoin, ReportLine, ReportOrder, ReportRefund } from './types';

// The createdVia WooCommerce stamps on an order rung in WCPOS or pushed from a TallyUI till (v2 cards/aggregate.ts:215).
const WCPOS_CREATED_VIA = 'woocommerce-pos';

function joinedLine(line: { productId?: string; variantId?: string; quantity: number }, join?: LineJoin): Pick<ReportLine, 'costMinor' | 'category' | 'brand'> {
  const answer = join?.({
    ...(line.productId !== undefined ? { productId: line.productId } : {}),
    ...(line.variantId !== undefined ? { variantId: line.variantId } : {}),
  });
  return {
    ...(typeof answer?.unitCostMinor === 'number' && Number.isFinite(answer.unitCostMinor)
      ? { costMinor: Math.round(answer.unitCostMinor * line.quantity) } : {}),
    ...(answer?.category ? { category: answer.category } : {}),
    ...(answer?.brand ? { brand: answer.brand } : {}),
  };
}

export function reportOrderFromPosOrder(order: PosOrder, join?: LineJoin, methodTitle?: (methodId: string) => string | undefined): ReportOrder {
  const taxedLines = taxedLinesFor(order.lines, storedCharges([...(order.fees ?? []), ...(order.shipping ?? [])]), order.pricesIncludeTax, order.taxRounding);
  const taxes = recordedTaxByRate(order) ?? taxLinesByRate(taxedLines, order.taxMinor, undefined, order.taxRounding);
  const till = salePayments(order.payments);
  const { failed, uncertain } = captureWarnedPayments(order);
  const excluded = till.some(({ id }) => failed.has(id) || uncertain.has(id));
  const amountOf = (payments: readonly { amountMinor: number }[]) => payments.reduce((total, payment) => total + payment.amountMinor, 0);
  const roundingMinor = (order.cashRoundings ?? []).reduce((total, entry) => total + entry.minor, 0);
  return {
    id: order.id, at: order.sendAt ?? order.createdAt, totalMinor: order.totalMinor, taxMinor: order.taxMinor,
    discountMinor: order.discountMinor, needsPayment: excluded, refunds: [], inStore: true,
    ...(order.serverRefs?.displayId ? { reference: order.serverRefs.displayId } : {}),
    ...(order.cashierRef ? { cashierId: order.cashierRef } : {}),
    lines: order.lines.map((line) => {
      const taxMinor = roundMicrosToMinor(line.taxLines.reduce((sum, tax) => sum + BigInt(tax.taxMicros), 0n));
      return {
        key: line.variantId || line.productId || line.name, name: line.name, quantity: line.quantity,
        netMinor: order.taxRounding.granularity === 'woocommerce' && line.netMicros !== undefined
          ? line.netMinor
          : (line.taxInclusive ?? order.pricesIncludeTax) ? line.netMinor - taxMinor : line.netMinor,
        taxMinor, ...joinedLine(line, join),
      };
    }),
    // uvp, ruling Q6: a leg paid back to 0 was never sent and took nothing.
    payments: sentPayments(till.filter(({ id }) => !failed.has(id) && !uncertain.has(id))).map((payment) => {
      const method = takingsKey(payment);
      if (payment.orderPayAttemptId !== undefined) {
        return { method, ...(payment.method !== 'cash' && { label: pageTenderName(payment) }), amountMinor: payment.amountMinor };
      }
      // Look up till titles by platform id, falling back to the id itself.
      const label = payment.methodId !== undefined && payment.methodId !== payment.method ? methodTitle?.(payment.methodId) ?? payment.methodId : undefined;
      return { method, ...(label ? { label } : {}), amountMinor: payment.amountMinor };
    }),
    ...(order.storeOrderId !== undefined ? { paidEarlierMinor: amountOf(order.payments) - amountOf(till) } : {}),
    ...(roundingMinor !== 0 ? { roundingMinor } : {}),
    taxes: taxes.map((row) => ({
      ratePpm: row.ratePpm, ...(row.code !== undefined ? { code: row.code } : {}),
      label: row.label ?? `Tax ${row.ratePpm / 10000}%`, taxMinor: row.amountMinor, netMinor: row.netMinor,
    })),
  };
}

/** A store order as a report row, on its paid day (`paidAt`); an order with no `paidAt` (unpaid, or a store that records none) stays on its placed day. A sale the store lowered after a return is reported as sold when the sold amounts are known and match the payments, and `salesFigures` takes off the refund. A store order's `cashRoundingMinor` becomes `roundingMinor`. Platforms whose orders carry no `createdVia` pass their own `inStore`, for example to check for a TallyUI client id. */
export function reportOrderFromStoreOrder(order: StoreOrder, join?: LineJoin, options?: { inStore?: (order: StoreOrder) => boolean }): ReportOrder {
  const inStore = options?.inStore ? options.inStore(order) : order.createdVia === WCPOS_CREATED_VIA;
  const sold = asSold(order);
  return {
    id: order.id, at: order.paidAt ?? order.placedAt, totalMinor: sold.totalMinor, taxMinor: sold.taxMinor, discountMinor: sold.discountMinor,
    ...(order.reference ? { reference: order.reference } : {}),
    lines: sold.lines.map((line) => ({
      key: line.variantId || line.productId || line.name, name: line.name, quantity: line.quantity,
      netMinor: line.totalMinor, taxMinor: line.taxMinor, ...joinedLine(line, join),
    })),
    payments: sold.payments.map(({ method, title, amountMinor }) => ({ method, ...(title !== undefined ? { label: title } : {}), amountMinor })),
    taxes: sold.taxLines.map(({ ratePpm, code, label, amountMinor }) => ({
      ratePpm, ...(code !== undefined ? { code } : {}), label, taxMinor: amountMinor, netMinor: null,
    })),
    refunds: sold.refunds.map(({ id, amountMinor }) => ({ id, amountMinor })),
    ...(order.needsPayment !== undefined ? { needsPayment: order.needsPayment } : {}),
    ...(sold.cashRoundingMinor ? { roundingMinor: sold.cashRoundingMinor } : {}),
    ...(inStore ? { inStore: true } : {}),
    ...(order.cashierId ? { cashierId: order.cashierId } : {}),
  };
}

export function reportRefundFromPosRefund(refund: PosRefund): ReportRefund | undefined {
  if (refund.status !== 'applied') return undefined;
  const { reason } = refund.envelope.payload;
  return {
    id: refund.id, orderId: refund.orderId, at: refund.envelope.payload.createdAt || refund.createdAt,
    amountMinor: refund.result && Number.isSafeInteger(refund.result.totalMinor)
      ? refund.result.totalMinor : refund.envelope.payload.totalMinor,
    // Kept untrimmed; a blank reason leaves the key out (as useStoreRefundsInRange).
    ...(typeof reason === 'string' && reason.trim() ? { reason } : {}),
  };
}
