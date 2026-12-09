import type { ServerCapabilities, StoreSettings, TaxRounding } from '@tallyui/core';
import type { Order, OrderBuilder } from '../order';

/** applyCoupon's refusal when the store cannot take coupons (ADR-077 R2, R3). */
export const COUPONS_UNSUPPORTED = "This store's plugin does not support coupons yet";
/** A store-priced code's transient refusal (TallyUI#710): the store could not be asked, so the code was neither priced nor refused. */
export const COUPONS_NEED_CONNECTION = 'Coupons need a connection to the store';

/**
 * A coupon refusal (ADR-102): `refusal` is the English sentence, unchanged; `code` and `params` let a UI translate it,
 * and a UI that does not know the code shows `refusal`.
 */
export type CouponRefusal = { refusal: string; code?: string; params?: Readonly<Record<string, string | number>> };

/** A refusal string as an uncoded CouponRefusal; a CouponRefusal as it is. */
export function asCouponRefusal(refusal: string | CouponRefusal): CouponRefusal {
  return typeof refusal === 'string' ? { refusal } : refusal;
}

/** What a platform's discount codes see of the sale (ADR-077 amendment 3). */
export interface SaleDiscountState<Accepted> {
  /** The sale as it stands. */
  order: Order;
  /** The codes on the sale, in the order applied, each with what `find` gave for it: a copy taken for this call, so codes accepted later do not appear in it. */
  accepted: ReadonlyMap<string, Accepted>;
  /** The categories the sale knows for each numeric product id; `beforeResume` may add to it. */
  categories: Map<number, { id: number }[]>;
  settings: Pick<StoreSettings, 'calcDiscountsSequentially'>;
}

/**
 * A platform's discount codes, as `useSale` takes them (ADR-077 amendment 3; Paul, 2026-10-07: each platform its own way).
 * The platform's side decides what a code is, which rules it must pass, how it reaches the order and how a refusal is worded;
 * `useSale` normalizes the code, keeps the accepted codes in order, and refuses a code whose sale changed during `find`.
 */
export interface SaleDiscountCodes<Accepted = unknown> {
  /** Whether this store can take codes in this tax context; `useSale` also requires `capabilities.coupons` and `orderCreate >= 6`. */
  supports(store: { capabilities?: ServerCapabilities; rounding?: TaxRounding }): boolean;
  /**
   * Looks up a trimmed, lower-case code: what was found, or the refusal to show. `transient: true` means the store
   * could not be asked (no connection, say), not that it refused the code; the WooCommerce codes never set it.
   */
  find(code: string, sale: SaleDiscountState<Accepted>): Promise<{ found: Accepted } | (CouponRefusal & { transient?: true })>;
  /** Checks a found code against the sale; the refusal to show (a string, or a coded CouponRefusal), or null when it may be applied. */
  check(code: string, found: Accepted, sale: SaleDiscountState<Accepted>): string | CouponRefusal | null;
  /** Puts `sale.accepted`'s codes, in order, on the builder; throws an Error whose message is the refusal. */
  apply(builder: OrderBuilder, sale: SaleDiscountState<Accepted>): void;
  /** Called once, before a parked sale's codes are looked up again by `resume()`. */
  beforeResume?(sale: SaleDiscountState<Accepted>): Promise<void>;
}
