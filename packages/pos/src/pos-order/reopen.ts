import { defaultPaymentMethods, type PaymentMethodDescriptor, type ServerCapabilities } from '@tallyui/core';
import type { RxCollection } from 'rxdb';
import { couponPricingBasis, createOrderBuilder, type StorePricedCoupon } from '../order/order-builder';
import { discardedRecord, isCartCopy, writeOrderDraft } from '../order/order-drafts';
import { lineGrossMinor } from '../order/quantity';
import { isTakenAt } from '../order/taken-at';
import type { Order, SaleTaxInput } from '../order/types';
import { readSession, type ClosureCollection, type RegisterSessionCollection } from '../register/session-store';
import { readFresh } from '../rxdb';
import { isLeft, mountedSales, runningCompletions } from '../sale/mounted-sales';
import type { TaxContext } from '../tax/types';
import { customerRefusal } from './command';
import { sameCharges, sameTaxes } from './finalize';
import { reworkCashRounding } from './pay-back';
import { countedSessionOf } from './till-payments';
import type { PosOrder } from './types';
import { isUuid } from './uuidv7';

export const REOPENABLE_CODES: readonly string[] = ['coupon_invalid', 'total_mismatch', 'unknown_variant'];
export type ReopenRefusal = 'not_found' | 'store_order' | 'not_rejected' | 'code_not_reopenable' | 'already_replaced' | 'session_closed'
  | 'coupon_carry_inexact' | 'carried_draft_exists' | 'discarded_draft' | 'paid_back' | 'open_in_cart' | 'returned_line';
export class ReopenRefusedOrderError extends Error {
  /** `toCollectMinor` and `toGiveBackMinor`: what the sale is short of its total without its coupons, or holds beyond it. */
  constructor(readonly orderId: string, readonly reason: ReopenRefusal, readonly toCollectMinor?: number, readonly toGiveBackMinor?: number) {
    super(`Cannot reopen order ${orderId}: ${reason}`);
    this.name = 'ReopenRefusedOrderError';
  }
}

/** The carried draft has the stored order's figures exactly: every line, fee and shipping line, its total and its tax. */
function sameFigures(draft: Order, order: PosOrder): boolean {
  return draft.couponPricesStale !== true && draft.lineItems.length === order.lines.length
    && draft.lineItems.every((line, i) => line.netMinor === order.lines[i].netMinor
      && (order.lines[i].netMicros === undefined || line.netMicros === order.lines[i].netMicros) && sameTaxes(line, order.lines[i]))
    && sameCharges(draft.fees, order.fees) && sameCharges(draft.shipping, order.shipping)
    && draft.totalMinor === order.totalMinor && draft.taxMinor === order.taxMinor;
}

/**
 * Reopens a refused sale as a draft; a coupon sale reopens with its coupons carried at the amounts the store charged.
 * When that carry is not exact it refuses `coupon_carry_inexact`, with `toCollectMinor` the amount still to collect without them,
 * or `toGiveBackMinor` what was paid beyond the total without them.
 * `{ withoutCoupons: true }` is the explicit drop: the sale reopens without its coupons and the cashier collects the difference.
 * It refuses `carried_draft_exists` when the parked draft already carries a coupon, rather than return that draft.
 * It refuses `discarded_draft` when this till discarded its parked draft with approval: a fresh draft would drop its taken money from the Z.
 * It refuses `open_in_cart`, whatever the options, while a mounted `useSale` holds the sale: a second copy could be completed too.
 * It refuses `returned_line` when the order holds a returned line (a quantity below 0), which no reopened draft can carry.
 */
export async function reopenRefusedOrder(orderId: string, deps: {
  orders: RxCollection<PosOrder>;
  drafts: RxCollection;
  sessions: RegisterSessionCollection;
  taxContext: TaxContext;
  /** The sale's per-address tax context; pass the same function as useSale's `taxContextFor`. Absent: `taxContext` is used, as before. */
  taxContextFor?: (input: SaleTaxInput) => { taxContext: TaxContext };
  /** The product's tax class from the catalogue (ProductTraits.getTaxClass); undefined falls back to 'standard'. */
  taxClassOf?: (productId: string, variantId?: string) => string | undefined;
  /** The stock pool (StockLevel.poolId) of the line's variant in the catalogue; carried on the reopened catalogue line so the
   * till's stock guard counts it with its pool when stockFor has no record of it. Absent or undefined: the line carries none. */
  stockPoolOf?: (productId: string, variantId?: string) => string | undefined;
  /** Reopen of an unknown_variant refusal only: true when the catalogue definitely no longer sells the line's variant
   * (deleted or disabled; a simple product is asked with its product id and no variantId). That line comes back marked
   * `unavailable`, and complete() refuses until it is removed. Answer false while unsure (catalogue not loaded): a wrong
   * true blocks the sale until the line is taken off. Absent, or false for every line: no line is marked, and removal and completion are as before #1816. While a line is marked, only a marked line can be removed (REOPEN_LINE_STILL_SOLD). A draft already reopened is returned as it is: the catalogue is not asked again. */
  variantGone?: (productId: string, variantId?: string) => boolean;
  now?: () => Date;
  /** The store's capabilities: a coupon carry needs `orderCreate` 4 or more; absent counts as 1, as in finalize. */
  capabilities?: ServerCapabilities;
  /** The methods the till offers; pass the same as useSale's `paymentMethods`. Their cash rounding re-works the rounding of a sale
   * that comes back cheaper than it was paid. Absent is defaultPaymentMethods(). */
  paymentMethods?: readonly PaymentMethodDescriptor[];
  /** The frozen closures: a carried sale whose closed session's closure lists it reopens after close (ADR-077, Front desk 2026-11-21). */
  closures?: ClosureCollection;
}, options?: { withoutCoupons?: true }): Promise<string> {
  const [order] = await readFresh(deps.orders, { selector: { id: orderId } });
  if (!order) throw new ReopenRefusedOrderError(orderId, 'not_found');
  // A reopened store order returns as order.update; a redo would send order.create without its store ids (ADR-090 gate 6).
  if (order.storeOrderId !== undefined) throw new ReopenRefusedOrderError(orderId, 'store_order');
  if (order.syncStatus !== 'rejected') throw new ReopenRefusedOrderError(orderId, 'not_rejected');
  if (!REOPENABLE_CODES.includes(order.error?.code ?? '')) throw new ReopenRefusedOrderError(orderId, 'code_not_reopenable');
  if (order.payments.some((p) => (p.paidBackMinor ?? 0) > 0 || (p.holdCancelledMinor ?? 0) > 0)) throw new ReopenRefusedOrderError(orderId, 'paid_back');
  const successors = await readFresh(deps.orders, { selector: { saleId: orderId } });
  if (successors.some((successor) => successor.id !== orderId)) throw new ReopenRefusedOrderError(orderId, 'already_replaced');
  const refuseOpenInCart = () => { if (mountedSales.has(orderId) || runningCompletions(orderId).length) throw new ReopenRefusedOrderError(orderId, 'open_in_cart'); };
  refuseOpenInCart();
  // A successor already counted in a frozen closure: a manager settles it in Needs attention (ADR-077).
  if (order.countedInClosureOf !== undefined) throw new ReopenRefusedOrderError(orderId, 'session_closed');
  if (order.lines.some((line) => line.quantity < 0)) throw new ReopenRefusedOrderError(orderId, 'returned_line');
  let afterClose: Order['afterClose'];
  if (order.sessionId) {
    const session = await readSession(deps.sessions, order.sessionId);
    // Its closure counted this sale's money: only the exact carry may re-send it, outside every session.
    const counted = session?.status === 'closed' && !!order.coupons?.length && !options?.withoutCoupons && deps.closures
      && !!(await deps.closures.storageInstance.findDocumentsById([session.id], false))[0]?.order_ids.includes(order.id);
    if (counted) {
      afterClose = { sessionId: order.sessionId, createdAt: order.createdAt, ...(order.registerId !== undefined ? { registerId: order.registerId } : {}),
        payments: order.payments.map(({ id, method, amountMinor }) => ({ id, method, amountMinor })), taxMinor: order.taxMinor,
        fees: (order.fees ?? []).map(({ totalMinor, taxLines }) => ({ totalMinor, taxLines })),
        shipping: (order.shipping ?? []).map(({ totalMinor, taxLines }) => ({ totalMinor, taxLines })) };
    } else if (!session || session.status !== 'open') throw new ReopenRefusedOrderError(orderId, 'session_closed');
  }
  const found = await deps.drafts.findOne(orderId).exec();
  // A copy that a finished sale or newSale() left only waits for its removal: it counts as no copy, and the draft written below takes its place.
  const existing = found && isCartCopy(found.data) && isLeft(deps.drafts, orderId) ? null : found;
  if (existing && discardedRecord(existing.data)) throw new ReopenRefusedOrderError(orderId, 'discarded_draft');
  const parked = existing && (afterClose || options?.withoutCoupons) ? JSON.parse(String(existing.data)) as Order : undefined;
  // Parked while the session was open, its money is in the closed closure: reopen refuses it after close (resume is not gated).
  if (afterClose && parked && !parked.afterClose) throw new ReopenRefusedOrderError(orderId, 'session_closed');
  if (parked && options?.withoutCoupons && parked.coupons?.some((coupon) => coupon.carried)) {
    throw new ReopenRefusedOrderError(orderId, 'carried_draft_exists');
  }
  if (!existing) {
    const { billing, shipping } = order.customer ?? {};
    const addresses = billing || shipping ? { ...(billing ? { billing } : {}), ...(shipping ? { shipping } : {}) } : null;
    const customer = order.customer?.id && order.customer.name && customerRefusal(order.customer) === null
      ? { id: order.customer.id, name: order.customer.name,
        ...(order.customer.email !== undefined ? { email: order.customer.email } : {}), ...addresses,
        ...(order.customer.taxIds?.length ? { taxIds: order.customer.taxIds.map((taxId) => ({ ...taxId })) } : {}),
        ...(order.customer.taxIdSource ? { taxIdSource: order.customer.taxIdSource } : {}) } : null;
    const taxContext = deps.taxContextFor ? deps.taxContextFor(customer ?? addresses).taxContext : deps.taxContext;
    const builder = createOrderBuilder({ currency: order.currency, taxContext, id: order.id, ...(afterClose ? { afterClose } : {}),
      ...(order.error?.code === 'unknown_variant' ? { reopenedFor: 'unknown_variant' } : {}) });
    const converted = order.lines.some((line) => line.taxInclusive !== undefined && line.taxInclusive !== order.pricesIncludeTax);
    const display = order.display && !converted ? order.display : undefined;
    const carry = !!order.coupons?.length && !options?.withoutCoupons;
    const lineIds: string[] = [];
    for (const [i, line] of order.lines.entries()) {
      const stockPoolId = !line.custom && line.variantId ? deps.stockPoolOf?.(line.productId, line.variantId) : undefined;
      const lineId = builder.addLine({
        productId: line.productId, variantId: line.variantId, name: line.name, sku: (line.custom ? undefined : line.catalogueSku) ?? line.sku,
        ...(stockPoolId !== undefined ? { stockPoolId } : {}),
        ...(order.error?.code === 'unknown_variant' && !line.custom && deps.variantGone?.(line.productId, line.variantId) ? { unavailable: true } : {}),
        unitPrice: { amount: line.unitPriceMinor, currency: order.currency, taxInclusive: line.taxInclusive },
        ...(line.typedPrice ? { typedPrice: true as const } : {}), // resume() keeps it (ADR-110)
        ...(line.regularUnitPriceMinor !== undefined ? { regularUnitPriceMinor: line.regularUnitPriceMinor } : {}),
        ...(line.attributes !== undefined ? { attributes: line.attributes } : {}),
        ...(line.anyAttributes !== undefined ? { anyAttributes: line.anyAttributes } : {}),
        quantity: line.quantity,
        ...(!order.taxExempt ? { taxRates: line.taxLines.map(({ code, ratePpm }) => ({ code, ratePpm })) }
          : line.taxedRates ? { taxRates: line.taxedRates.map(({ code, ratePpm }) => ({ ...(code !== undefined ? { code } : {}), ratePpm })) } : {}),
        ...(line.custom ? { custom: true, taxClass: line.custom.taxClass, taxStatus: line.custom.taxStatus,
          ...(line.custom.virtual === true ? { virtual: true as const } : {}), ...(line.custom.downloadable === true ? { downloadable: true as const } : {}) }
          : { taxClass: deps.taxClassOf?.(line.productId, line.variantId) ?? 'standard', taxStatus: line.taxStatus }),
        // Keep each stored line as it was sold and paid for. For coupons, this also keeps the carry mapped
        // by index and makes the drop the same rebuild it previews.
        separate: true,
      });
      lineIds.push(lineId);
      // A catalogue line comes back with its catalogue SKU, then its edit, as restoreOrderDraft does (ADR-092 6b).
      if (line.catalogueSku !== undefined && !line.custom) builder.updateLine(lineId, { sku: line.sku });
      if (display) {
        for (const row of display.lines[i].discounts) builder.applyLineDiscount(lineId, {
          type: 'fixed', value: row.amountMinor, ...(row.label !== undefined ? { label: row.label } : {}),
        });
      } else if (line.discountMinor > 0) {
        builder.applyLineDiscount(lineId, { type: 'fixed', value: line.discountMinor, label: 'Discount' });
      }
    }
    if (display && display.orderDiscountMinor > 0) {
      builder.applyOrderDiscount({ type: 'fixed', value: display.orderDiscountMinor, label: 'Discount', basisMinor: builder.orderDiscountBase() });
    }
    for (const fee of order.fees ?? []) builder.addFee({
      name: fee.name, amountMinor: fee.taxedEntry?.amountMinor ?? fee.entered?.amountMinor ?? fee.amountMinor,
      amountIncludesTax: fee.taxedEntry?.amountIncludesTax ?? fee.entered?.amountIncludesTax,
      ...(fee.taxedEntry && order.taxExempt && !deps.taxContext.pricesIncludeTax ? { exemptMinor: fee.amountMinor } : {}),
      ...(fee.taxClass !== undefined ? { taxClass: fee.taxClass } : {}),
      ...(fee.taxStatus !== undefined ? { taxStatus: fee.taxStatus } : {}),
    });
    for (const shipping of order.shipping ?? []) builder.addShipping({
      name: shipping.name, amountMinor: shipping.taxedEntry?.amountMinor ?? shipping.entered?.amountMinor ?? shipping.amountMinor,
      amountIncludesTax: shipping.taxedEntry?.amountIncludesTax ?? shipping.entered?.amountIncludesTax,
      ...(shipping.taxedEntry && order.taxExempt && !deps.taxContext.pricesIncludeTax ? { exemptMinor: shipping.amountMinor } : {}),
      ...(shipping.taxClass !== undefined ? { taxClass: shipping.taxClass } : {}),
      ...(shipping.taxStatus !== undefined ? { taxStatus: shipping.taxStatus } : {}),
      ...(shipping.methodId !== undefined ? { methodId: shipping.methodId } : {}),
    });
    const refusedSession = order.sessionId ?? order.lateSessionId;
    const soldIn = (ids: readonly string[] = []) => refusedSession === undefined || ids.includes(refusedSession) ? [...ids] : [...ids, refusedSession];
    const legIds = new Map<string, string>();
    for (const payment of order.payments) legIds.set(payment.id, builder.addPayment({
      // Keep payment UUIDs and any id a closure counted. A server leg also keeps its id, mode and intent: the store captures the intent held under that id (desk ruling A).
      ...(afterClose || payment.captureMode === 'server' || isUuid(payment.id) ? { id: payment.id } : {}), method: payment.method, amountMinor: payment.amountMinor, reopened: true,
      ...(payment.captureMode === 'server' ? { captureMode: 'server', ...(payment.paymentIntentId !== undefined ? { paymentIntentId: payment.paymentIntentId } : {}) } : {}),
      ...(payment.reference !== undefined ? { reference: payment.reference } : {}),
      ...(payment.methodId !== undefined ? { methodId: payment.methodId } : {}),
      ...(isTakenAt(payment.takenAt) ? { takenAt: payment.takenAt } : {}),
      // A payment without its own session was taken in the order's, so the copy keeps it there whatever session finishes it.
      // One sent without a session gets none and keeps that fact: its order's session may already have reported it so.
      ...(countedSessionOf(order, payment) ? { sessionId: countedSessionOf(order, payment) } : {}),
      ...(payment.noSessionRegisterId !== undefined ? { noSessionRegisterId: payment.noSessionRegisterId } : {}),
      ...(payment.sentWithoutSession ? { sentWithoutSession: true } : {}),
      // It keeps every session that completed the sale: any of them may have sold the payment, so all must be the open one to pay it back.
      ...(payment.sentWithoutSession && soldIn(payment.soldInSessionIds).length ? { soldInSessionIds: soldIn(payment.soldInSessionIds) } : {}),
    }));
    // ADR-094: each entry follows its leg's new id; an entry whose stored leg is not found is dropped.
    for (const entry of order.cashRoundings ?? []) {
      const paymentId = legIds.get(entry.paymentId);
      if (paymentId) builder.addCashRounding({ paymentId, minor: entry.minor });
    }
    if (customer) builder.setCustomer(customer);
    else if (addresses) builder.setAddresses(addresses, 'entered');
    // ADR-083 condition 1: the note holds only the cashier's own note, since order.create 7 sends it. The refusal stays
    // on this refused row (`error`), the till's record of it; the draft's id is this row's id.
    if (order.note) builder.setNote(order.note);
    if (order.taxExempt && !deps.taxContext.pricesIncludeTax) {
      builder.setTaxExempt(true);
      if (order.taxExemptReason) builder.setTaxExemptReason(order.taxExemptReason);
    }
    const notice = order.taxExempt && deps.taxContext.pricesIncludeTax ? { taxExemptDropped: true as const } : {};
    const dropped = builder.getSnapshot();
    // A cash rounding of the old total must not decide a lower one. A refused re-work keeps the entries, and complete() refuses the sale.
    const reworked = order.error?.code !== 'unknown_variant' && !afterClose && dropped.paidMinor > dropped.totalMinor
      ? reworkCashRounding(dropped, deps.paymentMethods ?? defaultPaymentMethods(), deps.capabilities?.cashRounding === true) : undefined;
    const rounding = reworked && 'entries' in reworked ? reworked : undefined;
    if (carry) {
      const coupons = order.coupons!;
      const overMinor = order.payments.reduce((sum, payment) => sum + payment.amountMinor, 0) - (rounding?.totalMinor ?? dropped.totalMinor);
      // After close no drop is offered: an inexact carry stays refused for a manager (Front desk, 2026-11-21).
      const inexact = () => afterClose ? new ReopenRefusedOrderError(orderId, 'session_closed')
        : new ReopenRefusedOrderError(orderId, 'coupon_carry_inexact', Math.max(0, -overMinor), Math.max(0, overMinor));
      const index = new Map(order.lines.map((line, i) => [line.id, i]));
      if ((deps.capabilities?.orderCreate ?? 1) < 4 || coupons.some((coupon) => !coupon.lines
        || coupon.lines.some(({ lineId }) => !index.has(lineId)))) throw inexact();
      // Shares split ex-tax and tax separately, so on an inclusive line their sum can be a unit off the price; a line one
      // coupon priced holds the exact total, else the shares in the line's own mode serve. The equality guard proves it.
      const exact = (i: number) => {
        const line = order.lines[i], total = lineGrossMinor(line.unitPriceMinor, line.quantity) - line.discountMinor - line.netMinor;
        return coupons.filter((coupon) => coupon.lines!.some(({ lineId }) => lineId === line.id)).length === 1
          && order.taxRounding?.granularity !== 'woocommerce' && total >= 0 ? total : undefined;
      };
      const priced = new Map<string, StorePricedCoupon>(coupons.map((coupon) => [coupon.code, { couponId: coupon.couponId,
        lines: coupon.lines!.map((share) => {
          const i = index.get(share.lineId)!, inclusive = order.lines[i].taxInclusive ?? order.pricesIncludeTax;
          return { lineId: lineIds[i],
            amountMinor: share.amountMinor ?? exact(i) ?? share.discountMinor + (inclusive ? share.discountTaxMinor : 0) };
        }) }]));
      builder.setCoupons(coupons.map((coupon) => coupon.code), { kind: 'store-priced', carried: true, priced, basis: couponPricingBasis(dropped) });
      const carried = builder.getSnapshot();
      if (!sameFigures(carried, order)) throw inexact();
      refuseOpenInCart(); // again, with no await before the write: a cart may have taken the sale during the reads
      await writeOrderDraft(deps.drafts, { ...carried, ...notice });
    } else {
      if (rounding) builder.setCashRoundings(rounding.entries);
      refuseOpenInCart(); // again, with no await before the write: a cart may have taken the sale during the reads
      await writeOrderDraft(deps.drafts, { ...builder.getSnapshot(), ...notice });
    }
  }
  const document = await deps.orders.findOne(orderId).exec();
  await document!.incrementalModify((data) => {
    if (data.syncStatus === 'rejected' && !data.reopenedAt) {
      data.reopenedAt = data.updatedAt = (deps.now?.() ?? new Date()).toISOString();
    }
    return data;
  });
  return orderId;
}
