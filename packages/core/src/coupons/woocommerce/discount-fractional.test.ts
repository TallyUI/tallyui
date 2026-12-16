// WooCommerce coupon parity on fractional quantities (ADR-091). Every expected figure is a live
// WooCommerce 11.3.1 store's own, from the vet rows named by id (2026-12-15 vets, rows R*, X*, Y*, CTL*).
import { describe, expect, it } from 'vitest';

import { applyCouponsFractional } from './discount-fractional';
import { calculateOrderTotals } from './order-totals';
import { recalculateCoupons } from './recalculate';

import type { CouponDiscountConfig } from './discount';
import type { RecalculateInput } from './recalculate';

type Product = 'P' | 'Q' | 'C' | 'E' | 'T2' | 'T1' | 'Z';
/** Unit price; Z is taxable on a class with no rate. */
const PRICE: Record<Product, number> = { P: 3.33, Q: 3.33, C: 1.11, E: 5.55, T2: 2, T1: 0.01, Z: 3.33 };
const PRODUCT_ID: Record<Product, number> = { P: 11, Q: 12, C: 13, E: 14, T2: 15, T1: 16, Z: 17 };
/** Inclusive rows send these exact figures (spec): net and every tax figure. */
const INCL: Partial<Record<Product, [string, string]>> = {
	P: ['4.545455', '0.454545'],
	C: ['2.018182', '0.201818'],
};

/** [product, quantity, sent net in cents (default unit price × quantity)] */
type Line = [Product, number, number?];
type Coupon = Pick<CouponDiscountConfig, 'discount_type' | 'amount' | 'limit_usage_to_x_items'>;
const pct = (amount: number, limit: number | null = null): Coupon => ({
	discount_type: 'percent',
	amount: String(amount),
	limit_usage_to_x_items: limit,
});
const fc = (amount: number, limit: number | null = null): Coupon => ({ ...pct(amount, limit), discount_type: 'fixed_cart' });
const fp = (amount: number, limit: number | null = null): Coupon => ({ ...pct(amount, limit), discount_type: 'fixed_product' });

interface Row {
	id: string;
	lines: Line[];
	coupons: Coupon[];
	/** Each line's 6-dp `total`, in input order. */
	totals: number[];
	order: number;
	/** Each coupon's raw `discount` (excl rows only). */
	discounts?: number[];
	incl?: boolean;
	seq?: boolean;
}

function replay(row: Pick<Row, 'lines' | 'coupons' | 'incl' | 'seq'>) {
	const lineItems = row.lines.map(([product, quantity, sentCents], index) => {
		const net = sentCents != null ? sentCents / 100 : PRICE[product] * quantity;
		const [subtotal, tax] =
			row.incl && INCL[product] ? INCL[product] : [net.toFixed(6), (product === 'Z' ? 0 : net * 0.1).toFixed(6)];
		return {
			product_id: PRODUCT_ID[product],
			quantity,
			tax_class: `line-${index}`,
			subtotal,
			total: subtotal,
			taxes: product === 'Z' ? [] : [{ id: 1, subtotal: tax, total: tax }],
			subtotal_tax: tax,
			total_tax: tax,
		};
	});
	const taxRates = row.lines.flatMap(([product], index) =>
		product === 'Z'
			? []
			: [{ id: 1, rate: '10.0000', compound: false, order: 1, priority: 1, class: `line-${index}` }]
	);
	const codes = row.coupons.map((_, index) => `c${index}`);
	const input: RecalculateInput = {
		lineItems,
		couponLines: codes.map((code) => ({ code })),
		couponConfigs: new Map(
			row.coupons.map((coupon, index) => [
				codes[index],
				{
					...coupon,
					product_ids: [],
					excluded_product_ids: [],
					product_categories: [],
					excluded_product_categories: [],
					exclude_sale_items: false,
				},
			])
		),
		pricesIncludeTax: row.incl ?? false,
		calcDiscountsSequentially: row.seq ?? false,
		taxRates,
		productCategories: new Map(),
		taxRoundAtSubtotal: false,
		dp: 2,
	};
	const result = recalculateCoupons(input);
	const totals = calculateOrderTotals({
		lineItems: result.lineItems,
		couponLines: result.couponLines,
		taxRates,
		taxRoundAtSubtotal: false,
		dp: 2,
		pricesIncludeTax: row.incl ?? false,
	});
	return { result, orderTotal: Number(totals.total) };
}

const ROUND_1: Row[] = [
	{ id: 'R5s', lines: [['P', 1.5, 500]], coupons: [pct(10)], totals: [4.5], discounts: [0.5], order: 4.95 },
	{ id: 'R6s', incl: true, lines: [['P', 1.5]], coupons: [pct(10)], totals: [4.09091], order: 4.5 },
	{ id: 'R7s', lines: [['P', 1.5, 500]], coupons: [pct(10, 1)], totals: [4.67], discounts: [0.33], order: 5.14 },
	{ id: 'R7bs', lines: [['P', 1.5, 500]], coupons: [pct(10, 2)], totals: [4.5], discounts: [0.5], order: 4.95 },
	{ id: 'R7is', incl: true, lines: [['P', 1.5]], coupons: [pct(10, 1)], totals: [4.245455], order: 4.67 },
	{ id: 'R7bis', incl: true, lines: [['P', 1.5]], coupons: [pct(10, 2)], totals: [4.09091], order: 4.5 },
	{ id: 'R7cs', lines: [['P', 2.5, 833], ['C', 1]], coupons: [pct(10, 1)], totals: [8, 1.11], discounts: [0.33], order: 10.02 },
	{ id: 'R7ds', lines: [['P', 2.5, 833], ['C', 2]], coupons: [pct(10, 3)], totals: [7.49, 2.17], discounts: [0.89], order: 10.63 },
	{ id: 'R7es', lines: [['E', 1], ['P', 1.5, 500]], coupons: [pct(10, 2)], totals: [4.99, 4.67], discounts: [0.89], order: 10.63 },
	{ id: 'R7fs', lines: [['P', 0.5, 167], ['C', 2]], coupons: [pct(10, 1)], totals: [1.5, 2.17], discounts: [0.22], order: 4.04 },
	{ id: 'X1s', lines: [['P', 0.3, 100], ['C', 2]], coupons: [pct(10, 1)], totals: [1, 2.11], discounts: [0.11], order: 3.42 },
	{ id: 'X1r', lines: [['C', 2], ['P', 0.3, 100]], coupons: [pct(10, 1)], totals: [2.11, 1], discounts: [0.11], order: 3.42 },
	{ id: 'R8s', lines: [['P', 1.5, 500], ['C', 2]], coupons: [fc(1)], totals: [4.56, 1.66], discounts: [1], order: 6.85 },
	{ id: 'R8bs', lines: [['P', 1.5, 500], ['C', 2]], coupons: [fc(0.01)], totals: [4.99, 2.22], discounts: [0.01], order: 7.93 },
	{ id: 'R8cs', lines: [['P', 1.5, 500], ['C', 2]], coupons: [fc(0.05)], totals: [4.965, 2.2], discounts: [0.055], order: 7.89 },
	{ id: 'R8ds', lines: [['P', 1.5, 500]], coupons: [fc(1)], totals: [4], discounts: [1], order: 4.4 },
	{ id: 'R8es', lines: [['P', 1.5, 500]], coupons: [fc(9.99)], totals: [0], discounts: [5], order: 0 },
	{ id: 'R8fs', lines: [['P', 0.5, 167], ['C', 0.5, 56]], coupons: [fc(0.05)], totals: [1.645, 0.535], discounts: [0.05], order: 2.4 },
	{ id: 'R8is', incl: true, lines: [['P', 1.5], ['C', 2]], coupons: [fc(1)], totals: [4.145455, 1.509091], order: 6.22 },
	{ id: 'X5s', lines: [['P', 1.5, 500], ['C', 0.3, 33]], coupons: [fc(1)], totals: [4.165, 0.165], discounts: [1], order: 4.78 },
	{ id: 'X6s', lines: [['P', 1.5, 500], ['C', 2]], coupons: [fc(1, 1)], totals: [4.01, 2.21], discounts: [1], order: 6.84 },
	{ id: 'R9s', lines: [['P', 1.5, 500]], coupons: [fp(0.5)], totals: [4.25], discounts: [0.75], order: 4.68 },
	{ id: 'R9bs', lines: [['P', 1.5, 500]], coupons: [fp(0.5, 1)], totals: [4.5], discounts: [0.5], order: 4.95 },
	{ id: 'R9cs', lines: [['P', 1.5, 500]], coupons: [fp(4)], totals: [0], discounts: [5], order: 0 },
	{ id: 'R9is', incl: true, lines: [['P', 1.5]], coupons: [fp(0.5)], totals: [3.863637], order: 4.25 },
	{ id: 'X3s', lines: [['P', 1.5, 500]], coupons: [fp(0.33)], totals: [4.505], discounts: [0.495], order: 4.96 },
	{ id: 'X3is', incl: true, lines: [['P', 1.5]], coupons: [fp(0.33)], totals: [4.095455], order: 4.51 },
	{ id: 'X4s', lines: [['P', 1.5, 500]], coupons: [fp(0.33, 1)], totals: [4.67], discounts: [0.33], order: 5.14 },
	{ id: 'X9s', lines: [['P', 2.5, 833]], coupons: [fp(0.33)], totals: [7.505], discounts: [0.825], order: 8.26 },
	{ id: 'R10s', lines: [['P', 1.5, 500]], coupons: [pct(10), fc(1)], totals: [3.5], discounts: [0.5, 1], order: 3.85 },
	{ id: 'X8s', lines: [['P', 1.5, 500], ['C', 2]], coupons: [pct(10), fc(0.05)], totals: [4.465, 1.98], discounts: [0.72, 0.055], order: 7.1 },
	{ id: 'R12s', lines: [['Z', 1.5, 500]], coupons: [pct(10)], totals: [4.5], discounts: [0.5], order: 4.5 },
	{ id: 'R13s', lines: [['P', 0.000001, 0]], coupons: [pct(10)], totals: [0], discounts: [0], order: 0 },
	{ id: 'R13bs', lines: [['P', 0.000001, 0], ['C', 1]], coupons: [fc(0.05)], totals: [0, 1.06], discounts: [0.05], order: 1.17 },
	{ id: 'R15s', lines: [['P', 1.5, 500]], coupons: [pct(33)], totals: [3.35], discounts: [1.65], order: 3.69 },
	{ id: 'R15is', incl: true, lines: [['P', 1.5]], coupons: [pct(33)], totals: [3.045455], order: 3.35 },
];

const Y3_LINES: Record<string, Line> = { Q: ['Q', 5, 1665], P1: ['P', 1, 333], P15: ['P', 1.5, 500] };
const ROUND_2: Row[] = [
	{ id: 'Y1', lines: [['P', 1.5, 500], ['C', 1]], coupons: [fp(0.33, 2)], totals: [4.505, 0.945], discounts: [0.66], order: 6 },
	{
		id: 'Y2',
		lines: [['P', 1.5, 500], ['T2', 1, 200], ['T1', 1, 1]],
		coupons: [fc(1)],
		totals: [4.395, 1.61, 0],
		discounts: [1.005],
		order: 6.61,
	},
	{ id: 'Y3a', lines: [Y3_LINES.Q, Y3_LINES.P1, Y3_LINES.P15], coupons: [pct(10, 1)], totals: [16.65, 3.33, 4.67], discounts: [0.33], order: 27.12 },
	{ id: 'Y3b', lines: [Y3_LINES.P1, Y3_LINES.Q, Y3_LINES.P15], coupons: [pct(10, 1)], totals: [3.33, 16.65, 4.67], discounts: [0.33], order: 27.12 },
	{ id: 'Y3c', lines: [Y3_LINES.P15, Y3_LINES.P1, Y3_LINES.Q], coupons: [pct(10, 1)], totals: [4.67, 3.33, 16.65], discounts: [0.33], order: 27.12 },
	{
		id: 'Y3d',
		lines: [Y3_LINES.Q, Y3_LINES.P1, ['C', 1.5, 167]],
		coupons: [pct(10, 1)],
		totals: [16.32, 3.33, 1.67],
		discounts: [0.33],
		order: 23.45,
	},
	{
		id: 'Y3e',
		lines: [Y3_LINES.P1, Y3_LINES.Q, ['C', 1.5, 167]],
		coupons: [pct(10, 1)],
		totals: [3, 16.65, 1.67],
		discounts: [0.33],
		order: 23.46,
	},
	{ id: 'Y4', seq: true, lines: [['P', 1.5, 500], ['C', 2]], coupons: [pct(10), pct(10)], totals: [4.05, 1.8], discounts: [0.72, 0.65], order: 6.44 },
	{ id: 'Y4n', lines: [['P', 1.5, 500], ['C', 2]], coupons: [pct(10), pct(10)], totals: [4, 1.78], discounts: [0.72, 0.72], order: 6.36 },
	{ id: 'Y4b', seq: true, lines: [['P', 1.5, 500]], coupons: [fp(0.33), pct(10)], totals: [4.055], discounts: [0.495, 0.45], order: 4.47 },
	{ id: 'Y4bn', lines: [['P', 1.5, 500]], coupons: [fp(0.33), pct(10)], totals: [4.005], discounts: [0.495, 0.5], order: 4.41 },
	{ id: 'Y5', seq: true, lines: [['P', 1.5, 500], ['C', 2]], coupons: [pct(10, 1), fc(0.05)], totals: [4.635, 2.2], discounts: [0.33, 0.055], order: 7.52 },
	{ id: 'Y5n', lines: [['P', 1.5, 500], ['C', 2]], coupons: [pct(10, 1), fc(0.05)], totals: [4.635, 2.2], discounts: [0.33, 0.055], order: 7.52 },
	{ id: 'Y5b', seq: true, lines: [['P', 1.5, 500], ['C', 2]], coupons: [fc(0.05), pct(10, 2)], totals: [4.465, 2.15], discounts: [0.055, 0.55], order: 7.29 },
	{ id: 'Y5bn', lines: [['P', 1.5, 500], ['C', 2]], coupons: [fc(0.05), pct(10, 2)], totals: [4.455, 2.15], discounts: [0.055, 0.56], order: 7.28 },
	{ id: 'Y6', incl: true, lines: [['P', 1.5], ['C', 2]], coupons: [pct(10)], totals: [4.09091, 1.818182], order: 6.5 },
	{ id: 'Y7', incl: true, lines: [['P', 1.5]], coupons: [fc(0.05)], totals: [4.495455], order: 4.95 },
	{
		id: 'Y8',
		lines: [['P', 0.5, 167], ['C', 0.5, 56], ['E', 1.5, 833]],
		coupons: [pct(33, 1)],
		totals: [1.67, 0.56, 6.5],
		discounts: [1.83],
		order: 9.61,
	},
	{ id: 'Y9', lines: [['P', 1.5, 500]], coupons: [fp(3.33)], totals: [0.005], discounts: [4.995], order: 0.01 },
	{ id: 'Y9b', lines: [['P', 1.5, 500]], coupons: [fp(3.33), fc(0.01)], totals: [0], discounts: [4.995, 0.01], order: 0 },
	{ id: 'Y9c', lines: [['T1', 1.5, 2]], coupons: [fc(0.02)], totals: [0], discounts: [0.025], order: 0 },
];

describe('recalculateCoupons on a fractional sale: the WC_Discounts port', () => {
	it.each([...ROUND_1, ...ROUND_2])('$id matches the live store', (row) => {
		const { result, orderTotal } = replay(row);
		row.totals.forEach((total, index) => {
			expect(Number(result.lineItems[index].total)).toBeCloseTo(total, 6);
		});
		expect(orderTotal).toBeCloseTo(row.order, 2);
		row.discounts?.forEach((discount, index) => {
			expect(Number(result.couponLines[index].discount)).toBeCloseTo(discount, 6);
		});
	});
});

describe('recalculateCoupons routing', () => {
	it.each([
		{ id: 'CTLl1', lines: [['P', 2, 666]] as Line[], coupons: [pct(10, 1)], order: 6.96 },
		{ id: 'CTLfc', lines: [['P', 2, 666], ['C', 2]] as Line[], coupons: [fc(1)], order: 8.67 },
		{ id: 'X7s', lines: [['P', 1], ['C', 1]] as Line[], coupons: [pct(10, 1)], order: 4.52 },
		// Y3w: WooCommerce gives 21.61; 21.62 is today's whole-number gap (TallyUI#2438 item 1).
		// The fractional path would give 21.61, so this proves the sale stayed on today's path.
		{ id: 'Y3w', lines: [Y3_LINES.Q, Y3_LINES.P1], coupons: [pct(10, 1)], order: 21.62 },
	])('$id, a whole-number sale, keeps today\'s path', (row) => {
		expect(replay(row).orderTotal).toBeCloseTo(row.order, 2);
	});
});

describe('applyCouponsFractional edges derived from the PHP', () => {
	const percent = (amount: string): CouponDiscountConfig => ({
		discount_type: 'percent',
		amount,
		limit_usage_to_x_items: null,
		product_ids: [],
		excluded_product_ids: [],
		product_categories: [],
		excluded_product_categories: [],
		exclude_sale_items: false,
	});
	const one = (price: number, cents: number, amount: string) =>
		applyCouponsFractional(
			[percent(amount)],
			[{ lineIndex: 0, product_id: 1, quantity: 1, price, subtotal: String(price), total: String(price), categories: [], on_sale: false }],
			new Map([[0, cents]]),
			false,
			2
		);

	it('E1: the percent target normalises before it rounds half down', () => {
		// Derived from the PHP (NumberUtil.php:33, :55): floor(3.5000000000000004) is 3; the target normalises to 3.5 and rounds half down to 3.
		const result = one(0.5, 50, '7');
		expect(result).toHaveLength(1);
		expect(result[0]).toHaveLength(1);
		expect(result[0][0]).toMatchObject({ product_id: 1, lineIndex: 0 });
		expect(result[0][0].discount).toBeCloseTo(0.03, 6);
	});

	it('E2: the percent target rounds half down', () => {
		// Derived from the PHP (class-wc-discounts.php:410, WC_DISCOUNT_ROUNDING_MODE): floor(50.5) is 50; wc_round_discount(50.5, 0) is 50.
		const result = one(5.05, 505, '10');
		expect(result[0]).toHaveLength(1);
		expect(result[0][0].discount).toBeCloseTo(0.5, 6);
	});

	it('E3: the inclusive price base uses the line-rounded subtotal tax', () => {
		// Derived from the PHP (class-wc-discounts.php:117-121, :449): min(1000, 499.5455 / 1.5) is 333.0303 cents, 4.545455 - 3.027548.
		const { result } = replay({ incl: true, lines: [['P', 1.5]], coupons: [fp(10, 1)] });
		expect(Number(result.lineItems[0].total)).toBeCloseTo(1.517907, 4);
	});
});

describe('the inclusive price base is WC’s stored subtotal tax', () => {
	/** One inclusive line of 1.5 on class line-0; `rates` is [rate %, the line's subtotal tax at that rate]. */
	const sale = (net: string, rates: [string, string][], coupon: Coupon, taxRoundAtSubtotal = false) => {
		const taxRates = rates.map(([rate], i) => ({ id: i + 1, rate, compound: false, order: i + 1, priority: i + 1, class: 'line-0' }));
		const subtotalTax = rates.reduce((sum, [, tax]) => sum + Number(tax), 0).toFixed(6);
		const result = recalculateCoupons({
			lineItems: [
				{
					product_id: 11,
					quantity: 1.5,
					tax_class: 'line-0',
					subtotal: net,
					total: net,
					taxes: rates.map(([, tax], i) => ({ id: i + 1, subtotal: tax, total: tax })),
					subtotal_tax: subtotalTax,
					total_tax: subtotalTax,
				},
			],
			couponLines: [{ code: 'c0' }],
			couponConfigs: new Map([
				[
					'c0',
					{
						...coupon,
						product_ids: [],
						excluded_product_ids: [],
						product_categories: [],
						excluded_product_categories: [],
						exclude_sale_items: false,
					},
				],
			]),
			pricesIncludeTax: true,
			calcDiscountsSequentially: false,
			taxRates,
			productCategories: new Map(),
			taxRoundAtSubtotal,
			dp: 2,
		});
		return Number(result.lineItems[0].total);
	};

	it('T1: a half-cent tie rounds half down', () => {
		// Derived from the PHP (wc-core-functions.php:1894-1899): 125 + wc_round_tax_total(12.5) = 137 cents, 1.25 - 1.37 / 1.1.
		expect(sale('1.250000', [['10.0000', '0.125000']], fp(5))).toBeCloseTo(0.004545, 4);
	});

	it('T2: each rate rounds on its own before the sum', () => {
		// Derived from the PHP (class-wc-order-item-product.php:230-235): 130 + 6 + 9 = 145 cents, 1.30 - 1.45 / 1.12.
		expect(sale('1.300000', [['5.0000', '0.065000'], ['7.0000', '0.091000']], fp(5))).toBeCloseTo(0.005357, 4);
	});

	it('T3: round at subtotal keeps the raw tax sum', () => {
		// Derived from the PHP (class-wc-order-item-product.php:230-235, class-wc-discounts.php:410): 135.63 cents, 10% is 14 cents, 1.233 - 0.14 / 1.1.
		expect(sale('1.233000', [['10.0000', '0.123300']], pct(10), true)).toBeCloseTo(1.105727, 4);
	});
});

describe('inclusive combinations derived from the PHP', () => {
	const lineTotals = (row: Pick<Row, 'lines' | 'coupons' | 'incl' | 'seq'>) =>
		replay(row).result.lineItems.map((line) => Number(line.total));

	it('IC1: fixed_product with a limit discounts one unit of the inclusive price', () => {
		// Derived from the PHP (class-wc-discounts.php), not a live row
		const [p] = lineTotals({ incl: true, lines: [['P', 1.5]], coupons: [fp(0.5, 1)] });
		expect(p).toBeCloseTo(4.09091, 4);
	});

	it('IC2: two stacked percent coupons, not sequential, each work on the full price', () => {
		// Derived from the PHP (class-wc-discounts.php), not a live row
		const [p, c] = lineTotals({ incl: true, lines: [['P', 1.5], ['C', 2]], coupons: [pct(10), pct(10)] });
		expect(p).toBeCloseTo(3.636364, 4);
		expect(c).toBeCloseTo(1.618182, 4);
	});

	it('IC3: two stacked percent coupons, sequential, the second works on what is left', () => {
		// Derived from the PHP (class-wc-discounts.php), not a live row
		const [p, c] = lineTotals({ incl: true, seq: true, lines: [['P', 1.5], ['C', 2]], coupons: [pct(10), pct(10)] });
		expect(p).toBeCloseTo(3.681819, 4);
		expect(c).toBeCloseTo(1.636364, 4);
	});
});
