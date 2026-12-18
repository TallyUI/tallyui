import type { CustomerAddress } from '@tallyui/core';
import type { Order, SaleAddresses } from './types';

export function addressPersonName(address: CustomerAddress | undefined): string | undefined {
  return [address?.firstName, address?.lastName]
    .map(part => typeof part === 'string' ? part.trim() : undefined)
    .filter(Boolean).join(' ') || undefined;
}

/** The addresses a sale is taxed, stored and sent with: `order.addresses` when present, else the customer's own (no undefined keys). */
export function saleAddresses(order: Pick<Order, 'customer' | 'addresses'>): SaleAddresses {
  const { billing, shipping } = order.customer ?? {};
  return order.addresses ?? { ...(billing ? { billing } : {}), ...(shipping ? { shipping } : {}) };
}

/** True when both sides hold the same billing and the same shipping: each absent on both sides, or the same keys with the same values. */
export function sameAddresses(a: SaleAddresses, b: SaleAddresses): boolean {
  return (['billing', 'shipping'] as const).every(side => {
    const left = a[side], right = b[side];
    return left === right || !!(left && right && Object.keys(left).length === Object.keys(right).length
      && (Object.keys(left) as (keyof typeof left)[]).every(key => Object.hasOwn(right, key) && left[key] === right[key]));
  });
}
