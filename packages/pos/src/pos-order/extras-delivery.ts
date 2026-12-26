import { editedSku, sendableMeta, taxIdsToSend } from './command';
import type { PosOrder } from './types';

export interface ExtrasNotSent { taxIds: boolean; taxIdsRemoval: boolean; meta: boolean; skuLineIds: string[]; virtualLineIds: string[]; downloadableLineIds: string[] }

/** ADR-092 condition 1: which of a sale's tax ids, meta and edited SKUs went below order.create 12, so the store never got them;
 * and (ADR-099) which custom lines' virtual and downloadable facts went below 14. `taxIdsRemoval`: the sale removed its customer's ids,
 * and the store, which copies them to the order, was not told. The version alone does not say it: a part-quantity sale goes at 16 also
 * with a coupon that has no `lines`, and then without any of these (`redeemable` and `couponLines` in command.ts's createEnvelope). */
export function extrasNotSent(order: Pick<PosOrder, 'customer' | 'meta' | 'lines' | 'coupons' | 'sentVersion'>): ExtrasNotSent {
  const { sentVersion } = order, codeOnly = order.coupons?.some((coupon) => !coupon.carried && !coupon.lines);
  const sentAs = sentVersion !== undefined && codeOnly ? 0 : sentVersion;
  if (sentAs === undefined || sentAs >= 14) {
    return { taxIds: false, taxIdsRemoval: false, meta: false, skuLineIds: [], virtualLineIds: [], downloadableLineIds: [] };
  }
  const below12 = sentAs < 12, { taxIds, removed } = taxIdsToSend(order.customer);
  return {
    taxIds: below12 && taxIds.length > 0,
    taxIdsRemoval: below12 && removed,
    meta: below12 && sendableMeta(order.meta).length > 0,
    skuLineIds: below12 ? order.lines.filter(editedSku).map((line) => line.id) : [],
    virtualLineIds: order.lines.filter((line) => line.custom?.virtual === true).map((line) => line.id),
    downloadableLineIds: order.lines.filter((line) => line.custom?.downloadable === true).map((line) => line.id),
  };
}
