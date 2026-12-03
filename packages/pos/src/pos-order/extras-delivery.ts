import { editedSku, sendableMeta, sendableTaxIds } from './command';
import type { PosOrder } from './types';

export interface ExtrasNotSent { taxIds: boolean; meta: boolean; skuLineIds: string[]; virtualLineIds: string[]; downloadableLineIds: string[] }

/** ADR-092 condition 1: which of a sale's tax ids, meta and edited SKUs went below order.create 12, so the store never got them;
 * and (ADR-099) which custom lines' virtual and downloadable facts went below 14. */
export function extrasNotSent(order: Pick<PosOrder, 'customer' | 'meta' | 'lines' | 'sentVersion'>): ExtrasNotSent {
  if (order.sentVersion === undefined || order.sentVersion >= 14) {
    return { taxIds: false, meta: false, skuLineIds: [], virtualLineIds: [], downloadableLineIds: [] };
  }
  const below12 = order.sentVersion < 12;
  return {
    taxIds: below12 && sendableTaxIds(order.customer?.taxIds).length > 0,
    meta: below12 && sendableMeta(order.meta).length > 0,
    skuLineIds: below12 ? order.lines.filter(editedSku).map((line) => line.id) : [],
    virtualLineIds: order.lines.filter((line) => line.custom?.virtual === true).map((line) => line.id),
    downloadableLineIds: order.lines.filter((line) => line.custom?.downloadable === true).map((line) => line.id),
  };
}
