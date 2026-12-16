// WooCommerce coupon parity (ADR-076, ADR-091): a literal port of WC 11.3.1 WC_Discounts
// (includes/class-wc-discounts.php) for a sale with a fractional line quantity. Cents are plain
// JS numbers in PHP's order of operations; keep the arithmetic as written.
import {
	addNumberPrecision,
	removeNumberPrecision,
	roundHalfDown,
	roundHalfUp,
} from '../../tax/woocommerce/precision';
import { getEligibleItems } from './helpers';

import type { CouponDiscountConfig, PerItemDiscount } from './discount';
import type { CouponLineItem } from './helpers';

/** NumberUtil::round: normalise to WC_ROUNDING_PRECISION 6, then round (NumberUtil.php:23-56). */
const wcRound = (value: number, precision: number, half: 'up' | 'down') =>
	(half === 'up' ? roundHalfUp : roundHalfDown)(roundHalfUp(value, 6), precision);

/**
 * Apply each coupon in order, as WC_Discounts::apply_coupon does; one result per config.
 * `priceCents` maps a line's `lineIndex` to WC's $item->price in cents (:118-122).
 */
export function applyCouponsFractional(
	configs: readonly (CouponDiscountConfig | undefined)[],
	items: readonly CouponLineItem[],
	priceCents: ReadonlyMap<number, number>,
	sequential: boolean,
	dp: number
): PerItemDiscount[][] {
	const price = (item: CouponLineItem) => priceCents.get(item.lineIndex ?? -1) ?? 0;
	// $this->discounts: one ledger per coupon, summed by get_discounts_by_item (:192-203).
	const ledgers: Map<CouponLineItem, number>[] = [];
	const spent = (item: CouponLineItem) => ledgers.reduce((sum, l) => sum + (l.get(item) ?? 0), 0);
	// get_discounted_price_in_cents (:236-238).
	const room = (item: CouponLineItem) => Math.max(0, wcRound(price(item) - spent(item), 0, 'up'));
	// sort_by_price (:294-301) via a stable uasort (:127): ties keep the order's line order.
	const key = (item: CouponLineItem) => (item.quantity > 1 ? price(item) / item.quantity : price(item));
	const sorted = [...items].sort((a, b) => key(b) - key(a) || (a.lineIndex ?? 0) - (b.lineIndex ?? 0));

	return configs.map((config) => {
		const amount = parseFloat(config?.amount ?? '') || 0;
		if (!config || amount === 0) return [];
		// The till's own rules, read as discount.ts reads them (#2438 item 9).
		const isFixedCart = config.discount_type === 'fixed_cart';
		if (isFixedCart && config.exclude_sale_items && sorted.some((item) => item.on_sale)) return [];
		const eligible = getEligibleItems(sorted, {
			product_ids: config.product_ids,
			excluded_product_ids: config.excluded_product_ids,
			product_categories: config.product_categories,
			excluded_product_categories: config.excluded_product_categories,
			exclude_sale_items: config.exclude_sale_items,
		});
		if (eligible.length === 0) return [];

		// apply_coupon (:262): this coupon's ledger starts at 0.
		const given = new Map<CouponLineItem, number>();
		ledgers.push(given);
		const record = (item: CouponLineItem, cents: number) => given.set(item, (given.get(item) ?? 0) + cents);
		// get_items_to_apply_coupon (:329-331): skip a spent or empty line.
		const toApply = (isFixedCart ? sorted : eligible).filter((i) => room(i) > 0 && i.quantity > 0);
		// :369-371, :434-436; 0 means no limit (PHP truthiness).
		const limit = config.limit_usage_to_x_items ?? 0;

		// apply_coupon_remainder (:564-593): whole cents over NumberUtil::ceil(q) passes.
		const remainder = (list: CouponLineItem[], amountCents: number) => {
			let total = 0;
			for (const item of list) {
				for (let i = 0; i < Math.ceil(roundHalfUp(item.quantity, 6)); i++) {
					const discount = Math.min(room(item), 1); // :575
					total += discount; // :578
					record(item, discount); // :581
					if (total >= amountCents) return total; // :583-589
				}
			}
			return total;
		};

		// apply_coupon_fixed_product (:428-469): no rounding.
		const fixedProduct = (list: CouponLineItem[], amountCents: number) => {
			let total = 0;
			let applied = 0;
			for (const item of list) {
				const q = item.quantity;
				const discounted = room(item); // :440
				let apply = q; // :451
				let discount = amountCents * q; // :452
				if (limit) {
					apply = Math.max(0, limit - applied < q ? limit - applied : q); // :447-448
					discount = Math.min(amountCents, price(item) / q) * apply; // :449
				}
				discount = Math.min(discounted, discount); // :460
				total = total + discount; // :461
				applied = applied + apply; // :462
				record(item, discount); // :465
			}
			return total;
		};

		// apply_coupon_fixed_cart (:479-510).
		const fixedCart = (list: CouponLineItem[], amountCents: number): number => {
			let total = 0;
			const kept = list.filter((item) => room(item) > 0); // :482
			const count = kept.reduce((sum, item) => sum + item.quantity, 0); // :483
			if (!count) return total; // :485-487
			const per = Math.trunc(Math.abs(amountCents / count)); // absint (:493)
			if (per > 0) {
				total = fixedProduct(kept, per); // :496
				if (total > 0 && total < amountCents) total += fixedCart(kept, amountCents - total); // :501-503
			} else if (amountCents > 0) {
				total += remainder(kept, amountCents); // :504-505
			}
			return total;
		};

		if (config.discount_type === 'percent') {
			// apply_coupon_percent (:362-418).
			let total = 0;
			let cartTotal = 0;
			let applied = 0;
			for (const item of toApply) {
				const q = item.quantity;
				const discounted = room(item); // :377
				let base = sequential ? discounted : wcRound(price(item), 0, 'up'); // :380
				const apply = Math.max(0, limit && limit - applied < q ? limit - applied : q); // :383-384
				base = (base / q) * apply; // :385
				let discount = Math.floor(base * (amount / 100)); // :388
				discount = wcRound(Math.min(discounted, discount), 0, 'down'); // :400
				cartTotal = cartTotal + base; // :401
				total = total + discount; // :402
				applied = applied + apply; // :403
				record(item, discount); // :406
			}
			const target = wcRound(cartTotal * (amount / 100), 0, 'down'); // :410
			if (total < target) remainder(toApply, target - total); // :412-414
		} else if (config.discount_type === 'fixed_product') {
			fixedProduct(toApply, addNumberPrecision(amount, dp)); // :430
		} else if (isFixedCart) {
			fixedCart(toApply, addNumberPrecision(amount, dp)); // :481
		}

		return sorted
			.filter((item) => (given.get(item) ?? 0) !== 0)
			.map((item) => ({
				product_id: item.product_id,
				lineIndex: item.lineIndex,
				discount: removeNumberPrecision(given.get(item) ?? 0, dp),
			}));
	});
}
