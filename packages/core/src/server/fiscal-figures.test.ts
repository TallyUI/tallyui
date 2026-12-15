// @vitest-environment node
import { expect, it } from 'vitest'
import { fiscalFiguresErrors, type OrderCreatePayloadV3 } from './fiscal-figures'

const payload: OrderCreatePayloadV3 = {
  clientOrderId: 'order_1', createdAt: '2026-09-28T10:00:00Z', currency: 'EUR', pricesIncludeTax: true,
  lines: [{ clientLineId: 'line_1', variantId: 'variant_1', quantity: 1, unitPriceMinor: 1000 }],
  subtotalMinor: 840, taxMinor: 160, totalMinor: 1000,
  payments: [{ clientPaymentId: 'payment_1', method: 'cash', amountMinor: 1000 }],
  display: {
    currency: 'EUR', exponent: 2, taxInclusive: true, subtotalMinor: 1000, discountMinor: 0,
    taxMinor: 160, totalMinor: 1000, orderDiscountMinor: 0,
    lines: [{ clientLineId: 'line_1', amountMinor: 1000, discounts: [] }],
  },
  taxByRate: [{ ratePpm: 190000, code: 'VAT', netMinor: 840, taxMinor: 160, grossMinor: 1000 }],
}

it('accepts a discount-free v3 and a discounted v3', () => {
  expect(fiscalFiguresErrors(payload)).toEqual([])
  const discounted = structuredClone(payload)
  discounted.discountMinor = discounted.lines[0].discountMinor = 100
  discounted.totalMinor = discounted.display!.totalMinor = 900
  discounted.taxMinor = discounted.display!.taxMinor = 144
  discounted.subtotalMinor = 756
  discounted.payments[0].amountMinor = 900
  discounted.display!.discountMinor = 100
  discounted.display!.lines[0].discounts = [{ discountId: 'discount_1', label: 'Sale', amountMinor: 100 }]
  discounted.taxByRate = [{ ratePpm: 190000, netMinor: 756, taxMinor: 144, grossMinor: 900 }]
  expect(fiscalFiguresErrors(discounted)).toEqual([])
})

it.each([
  ['display.lines[0].discounts[0].discountId', 'discountId'], ['display.lines[0].discounts[0].label', 'label'], ['taxByRate[0].code', 'code'],
] as const)('bounds %s at 255 characters and refuses a NUL in it', (path, key) => {
  const at = (value: string) => {
    const v3 = structuredClone(payload)
    v3.display!.lines[0].discounts = [{ discountId: 'discount_1', label: 'Sale', amountMinor: 0 }]
    if (key === 'code') v3.taxByRate![0].code = value
    else v3.display!.lines[0].discounts[0][key] = value
    return v3
  }
  expect(fiscalFiguresErrors(at('x'.repeat(255)))).toEqual([])
  expect(fiscalFiguresErrors(at('x'.repeat(256)))).toEqual([`${path}: expected at most 255 characters`])
  expect(fiscalFiguresErrors(at('a\u0000b'))).toEqual([`${path}: expected no NUL character`])
})

it('runs the string checks after the existing ones, keeping their order', () => {
  const v3 = structuredClone(payload)
  v3.taxByRate![0].code = 'x'.repeat(256)
  v3.display!.totalMinor = 999
  expect(fiscalFiguresErrors(v3)).toEqual(['display.totalMinor: expected payload.totalMinor', 'taxByRate[0].code: expected at most 255 characters'])
})

it('an unsupported currency adds no exponent error, leaving it to the planner', () => {
  expect(fiscalFiguresErrors({ ...payload, currency: 'INVALID', display: { ...payload.display!, currency: 'INVALID' } })).toEqual([])
})

it('caps its errors at 10', () => {
  const taxByRate = Array.from({ length: 12 }, () => ({ ...payload.taxByRate![0], grossMinor: 999 }))
  expect(fiscalFiguresErrors({ ...payload, taxMinor: 1920, display: { ...payload.display!, taxMinor: 1920 }, taxByRate }))
    .toEqual(Array.from({ length: 10 }, (_, index) => `taxByRate[${index}].grossMinor: expected netMinor + taxMinor`))
})

it.each([
  ['currency', 'USD', 'payload.currency'], ['totalMinor', 999, 'payload.totalMinor'],
  ['taxMinor', 159, 'payload.taxMinor'], ['exponent', 3, 'the currency decimals'],
])('rejects inconsistent display.%s', (field, value, expected) => {
  expect(fiscalFiguresErrors({ ...payload, display: { ...payload.display!, [field]: value } }))
    .toEqual([`display.${field}: expected ${expected}`])
})

it('rejects a taxByRate tax sum different from payload.taxMinor', () => {
  const taxByRate = [
    { ratePpm: 190000, netMinor: 420, taxMinor: 80, grossMinor: 500 },
    { ratePpm: 190000, netMinor: 420, taxMinor: 79, grossMinor: 499 },
  ]
  expect(fiscalFiguresErrors({ ...payload, taxByRate }))
    .toEqual(['taxByRate: expected the sum of taxMinor to equal payload.taxMinor'])
})

it('rejects grossMinor different from netMinor plus taxMinor', () => {
  expect(fiscalFiguresErrors({ ...payload, taxByRate: [{ ...payload.taxByRate![0], grossMinor: 999 }] }))
    .toEqual(['taxByRate[0].grossMinor: expected netMinor + taxMinor'])
})

it('rejects an unknown clientLineId', () => {
  const display = { ...payload.display!, lines: [{ clientLineId: 'unknown', amountMinor: 1000, discounts: [] }] }
  expect(fiscalFiguresErrors({ ...payload, display })).toEqual(['display.lines[0].clientLineId: expected a payload.lines[].clientLineId'])
})

it('rejects a duplicate clientLineId', () => {
  const display = { ...payload.display!, lines: [payload.display!.lines[0], payload.display!.lines[0]] }
  expect(fiscalFiguresErrors({ ...payload, display })).toEqual(['display.lines[1].clientLineId: expected no duplicate clientLineId'])
})

it('rejects unknown keys in display, its lines, their discounts, and taxByRate entries', () => {
  for (const path of ['display', 'display.lines[0]', 'display.lines[0].discounts[0]', 'taxByRate[0]']) {
    const input = structuredClone(payload)
    input.display!.lines[0].discounts = [{ discountId: 'discount_1', amountMinor: 0 }]
    const target = path === 'display' ? input.display! : path === 'display.lines[0]' ? input.display!.lines[0]
      : path === 'taxByRate[0]' ? input.taxByRate![0] : input.display!.lines[0].discounts[0]
    Object.assign(target, { unknown: true })
    expect(fiscalFiguresErrors(input)).toEqual([`${path}.unknown: expected no unknown key`])
  }
})

it.each([1.5, Number.MAX_SAFE_INTEGER + 1, NaN, Infinity, '100', null, undefined])('rejects non-integer and unsafe-integer money %p', value => {
  const input = structuredClone(payload)
  const display = input.display! as unknown as Record<string, unknown>
  for (const field of ['subtotalMinor', 'discountMinor', 'taxMinor', 'totalMinor', 'orderDiscountMinor']) display[field] = value
  Object.assign(input.display!.lines[0], { amountMinor: value, discounts: [{ discountId: 'd', amountMinor: value }] })
  Object.assign(input.taxByRate![0], { netMinor: value, taxMinor: value, grossMinor: value })
  expect(fiscalFiguresErrors(input)).toEqual([
    ...['subtotalMinor', 'discountMinor', 'taxMinor', 'totalMinor', 'orderDiscountMinor'].map(field => `display.${field}: expected a safe integer`),
    'display.lines[0].amountMinor: expected a safe integer', 'display.lines[0].discounts[0].amountMinor: expected a safe integer',
    ...['netMinor', 'taxMinor', 'grossMinor'].map(field => `taxByRate[0].${field}: expected a safe integer`),
  ])
})

it.each([
  ['display', null], ['display.currency', 1], ['display.exponent', -1], ['display.exponent', 1.5],
  ['display.taxInclusive', 'true'], ['display.lines', {}], ['display.lines.0', null],
  ['display.lines.0.clientLineId', 1], ['display.lines.0.discounts', null],
  ['display.lines.0.discounts.0', null], ['display.lines.0.discounts.0.discountId', 1],
  ['display.lines.0.discounts.0.label', 1], ['taxByRate', {}], ['taxByRate.0', null],
  ['taxByRate.0.ratePpm', 1.5], ['taxByRate.0.code', 1],
])('rejects invalid shape at %s (%p)', (path, value) => {
  const input = structuredClone(payload)
  input.display!.lines[0].discounts = [{ discountId: 'd', amountMinor: 0 }]
  const keys = (path as string).split('.')
  const target = keys.slice(0, -1).reduce((object, key) => object[key], input as any)
  target[keys[keys.length - 1]] = value
  expect(fiscalFiguresErrors(input)).toEqual([expect.stringContaining(`${(path as string).replace(/\.(\d+)/g, '[$1]')}: expected`)])
})

it('allows an empty taxByRate only for zero tax and uses currency-specific decimals', () => {
  expect(fiscalFiguresErrors({ ...payload, taxByRate: [] })).toContain('taxByRate: expected a non-empty array when payload.taxMinor is nonzero')
  for (const [currency, exponent] of [['JPY', 0], ['BHD', 3]] as const) {
    const input = { ...payload, currency, taxMinor: 0, taxByRate: [], display: { ...payload.display!, currency, exponent, taxMinor: 0 } }
    expect(fiscalFiguresErrors(input)).toEqual([])
    expect(fiscalFiguresErrors({ ...input, display: { ...input.display, exponent: 2 } })).toEqual(['display.exponent: expected the currency decimals'])
  }
})

// #1256, ADR-063 I1–I3: display's own figures add up. One line of `subtotal`, a line row and an order share making the discount.
const sale = (taxInclusive: boolean, subtotal: number, discount: number, tax: number, total: number, orderDiscount = 0) => {
  const v3 = structuredClone(payload)
  v3.pricesIncludeTax = taxInclusive
  v3.taxMinor = tax
  v3.totalMinor = total
  v3.display = {
    ...v3.display!, taxInclusive, subtotalMinor: subtotal, discountMinor: discount, taxMinor: tax, totalMinor: total, orderDiscountMinor: orderDiscount,
    lines: [{ clientLineId: 'line_1', amountMinor: subtotal, discounts: discount - orderDiscount ? [{ discountId: 'discount_1', amountMinor: discount - orderDiscount }] : [] }],
  }
  v3.taxByRate = [{ ratePpm: 200000, netMinor: total - tax, taxMinor: tax, grossMinor: total }]
  return v3
}
const total = (v3: OrderCreatePayloadV3, minor: number) => {
  v3.totalMinor = v3.display!.totalMinor = minor
  return v3
}
const I1 = 'display.totalMinor: expected subtotalMinor − discountMinor + fees + shipping (+ taxMinor when exclusive) + cashRoundings'
const I2 = 'display.subtotalMinor: expected the sum of display.lines[].amountMinor'
const I3 = 'display.discountMinor: expected orderDiscountMinor + the line discount rows + the coupon rows'

it('F1: refuses the issue\'s exclusive total that is not subtotal plus tax', () => {
  const v3 = sale(false, 1000, 0, 200, 9900)
  v3.taxByRate = [{ ratePpm: 200000, netMinor: 1000, taxMinor: 200, grossMinor: 1200 }]
  expect(fiscalFiguresErrors(v3)).toEqual([I1])
})

it('F2: accepts an exclusive discounted sale', () => {
  expect(fiscalFiguresErrors(sale(false, 1000, 100, 180, 1080, 40))).toEqual([])
})

it('F3: adds the tax only when exclusive', () => {
  const inclusive = sale(true, 1200, 120, 180, 1080)
  expect(fiscalFiguresErrors(inclusive)).toEqual([])
  inclusive.display!.taxInclusive = false
  expect(fiscalFiguresErrors(inclusive)).toEqual([I1])
})

it('F4: counts the fee and shipping rows in the total', () => {
  const v3 = sale(false, 1000, 100, 180, 1130)
  v3.fees = [{ clientFeeId: 'fee_1', name: 'Fee', amountMinor: 20, taxStatus: 'none', taxMinor: 0 }]
  v3.shipping = [{ clientShippingId: 'ship_1', name: 'Post', amountMinor: 30, taxStatus: 'none', taxMinor: 0 }]
  v3.display!.fees = [{ clientFeeId: 'fee_1', amountMinor: 20 }]
  v3.display!.shipping = [{ clientShippingId: 'ship_1', amountMinor: 30 }]
  expect(fiscalFiguresErrors(v3)).toEqual([])
  expect(fiscalFiguresErrors(total(v3, 1129))).toEqual([I1])
})

it('F5: counts the cash roundings in the total', () => {
  const rounded = { ...sale(false, 1000, 100, 180, 1078), cashRoundings: [{ paymentId: 'payment_1', minor: -2 }] }
  expect(fiscalFiguresErrors(rounded)).toEqual([])
  expect(fiscalFiguresErrors(total(rounded, 1080))).toEqual([I1])
})

it('F6: refuses line amounts that do not sum to the subtotal', () => {
  const v3 = sale(false, 1000, 100, 180, 1080)
  v3.display!.lines[0].amountMinor = 1001
  expect(fiscalFiguresErrors(v3)).toEqual([I2])
})

it('F7: refuses a discount above the order share plus the line rows', () => {
  const v3 = total(sale(false, 1000, 100, 180, 1080, 30), 1079)
  v3.display!.discountMinor = 101
  expect(fiscalFiguresErrors(v3)).toEqual([I3])
})

it('F8: counts the v6 coupon rows in the discount', () => {
  const v6 = total(sale(false, 1000, 100, 180, 1080), 1030)
  v6.coupons = [{ code: 'SAVE', couponId: 'coupon_1', discountMinor: 50, discountTaxMinor: 0 }]
  v6.display!.coupons = [{ code: 'SAVE', amountMinor: 50 }]
  v6.display!.discountMinor = 150
  expect(fiscalFiguresErrors(v6)).toEqual([])
  v6.display!.discountMinor = 100
  expect(fiscalFiguresErrors(total(v6, 1080))).toEqual([I3])
})

it('F10: accepts a return line beside a sold line', () => {
  const v3 = sale(false, 700, 0, 140, 840)
  v3.lines.push({ clientLineId: 'line_2', variantId: 'variant_2', quantity: 1, unitPriceMinor: -300 })
  v3.display!.lines = [{ clientLineId: 'line_1', amountMinor: 1000, discounts: [] }, { clientLineId: 'line_2', amountMinor: -300, discounts: [] }]
  expect(fiscalFiguresErrors(v3)).toEqual([])
})

const storeSale = (currency: string, exponent: number, totalMinor: number, taxMinor: number) => {
  const order = structuredClone(payload)
  Object.assign(order, { currency, totalMinor, taxMinor })
  Object.assign(order.display!, { currency, exponent })
  Object.assign(order.taxByRate![0], { netMinor: totalMinor - taxMinor, taxMinor, grossMinor: totalMinor })
  return order
}
const precisionSuffix = " at the store's precision"
const totalMismatch = 'display.totalMinor: expected payload.totalMinor'

it.each([1000, 1001])('preserves ISO checks and messages at EUR p2 for total %i', totalMinor => {
  const order = { ...payload, totalMinor }
  expect(fiscalFiguresErrors(order)).toEqual(totalMinor === 1000 ? [] : [totalMismatch])
  expect(fiscalFiguresErrors(order, { precision: 2 })).toEqual(fiscalFiguresErrors(order))
})

it('compares total and tax exactly at EUR p3 and JPY p2', () => {
  const order = storeSale('EUR', 2, 10000, 1600)
  expect(fiscalFiguresErrors(order, { precision: 3 })).toEqual([])
  expect(fiscalFiguresErrors({ ...order, totalMinor: 10001 }, { precision: 3 })).toEqual([totalMismatch + precisionSuffix])
  expect(fiscalFiguresErrors(storeSale('EUR', 2, 10000, 1601), { precision: 3 })).toEqual(['display.taxMinor: expected payload.taxMinor' + precisionSuffix])
  expect(fiscalFiguresErrors(storeSale('JPY', 0, 100000, 16000), { precision: 2 })).toEqual([])
})

it.each([1230, 1234])('compares ISO total %i exactly at KWD p2', displayTotal => {
  const order = storeSale('KWD', 3, 123, 16)
  order.display!.lines[0].amountMinor = order.display!.subtotalMinor = order.display!.totalMinor = displayTotal
  expect(fiscalFiguresErrors(order, { precision: 2 })).toEqual(displayTotal === 1230 ? [] : [totalMismatch + precisionSuffix])
})

it.each([
  ['EUR', false, 100, true], ['EUR', false, 101, false], ['EUR', true, 119, true], ['EUR', true, 120, true], ['EUR', true, 121, false],
  ['EUR', true, 118, true], ['EUR', true, 117, false],
  ['KWD', false, 1000, true], ['KWD', false, 1001, false], ['KWD', true, 1191, true], ['KWD', true, 1192, false],
  ['KWD', true, 1189, true], ['KWD', true, 1188, false],
] as const)('compares %s fees, converted=%s, display=%i', (currency, converted, amountMinor, valid) => {
  const eur = currency === 'EUR'
  const order = storeSale(currency, eur ? 2 : 3, eur ? 10000 : 100, eur ? 1600 : 16)
  order.fees = [{ clientFeeId: 'fee_1', name: 'Fee', taxStatus: 'taxable', amountMinor: eur ? 1000 : 100, taxMinor: eur ? 190 : 19,
    ...(converted ? { amountIncludesTax: false } : {}) }]
  order.display!.fees = [{ clientFeeId: 'fee_1', amountMinor }]
  expect(fiscalFiguresErrors(order, { precision: eur ? 3 : 2 }).some(error => error.startsWith('display.fees[0].amountMinor'))).toBe(!valid)
})

it.each([117, 118, 120, 121])('allows one ISO unit either side on converted EUR p3 shipping: %i', amountMinor => {
  const order = storeSale('EUR', 2, 10000, 1600)
  order.shipping = [{ clientShippingId: 'ship_1', name: 'Post', taxStatus: 'taxable', amountMinor: 1000, taxMinor: 190, amountIncludesTax: false }]
  order.display!.shipping = [{ clientShippingId: 'ship_1', amountMinor }]
  expect(fiscalFiguresErrors(order, { precision: 3 }).some(error => error.startsWith('display.shipping[0].amountMinor'))).toBe(amountMinor === 117 || amountMinor === 121)
})

const legError = (index: number) => `cashRoundings[${index}].minor: expected a whole ISO minor unit${precisionSuffix}`
it.each([
  ['JPY', [50, 50], 1001, [legError(0), legError(1)]], ['JPY', [-150], 999, [legError(0), I1 + precisionSuffix]],
  ['JPY', [-200, 100], 999, []], ['KWD', [-1], 1220, []],
] as const)('checks each %s p2 cash rounding leg and the total: %j', (currency, legs, displayTotal, errors) => {
  const jpy = currency === 'JPY'
  const order = storeSale(currency, jpy ? 0 : 3, jpy ? displayTotal * 100 : 122, 0)
  order.taxByRate = []
  order.display!.taxMinor = 0
  order.display!.lines[0].amountMinor = order.display!.subtotalMinor = jpy ? 1000 : 1230
  order.display!.totalMinor = displayTotal
  order.cashRoundings = legs.map(minor => ({ paymentId: 'payment_1', minor }))
  expect(fiscalFiguresErrors(order, { precision: 2 })).toEqual(errors)
})

it.each(['XXX', ''])('keeps identity without a usable currency: %j', currency => {
  const order = storeSale(currency, 2, 1000, 160)
  expect(fiscalFiguresErrors(order, { precision: 3 })).toEqual(fiscalFiguresErrors(order))
})

it.each([{ cashRoundings: [{ paymentId: 'payment_1', minor: 1.5 }] }, { totalMinor: 1.5 }])('refuses unsafe store figures: %j', invalid => {
  expect(fiscalFiguresErrors({ ...storeSale('EUR', 2, 10000, 1600), ...invalid }, { precision: 3 }).length).toBeGreaterThan(0)
})

it.each([
  { field: 'payload.taxMinor', fee: null },
  { field: 'fee.amountMinor', fee: { amountMinor: 1.5, taxMinor: 190 }, displayAmount: 100 },
  { field: 'converted fee.taxMinor', fee: { amountMinor: 1000, taxMinor: 1.5, amountIncludesTax: false }, displayAmount: 119 },
  { field: 'display fee.amountMinor', fee: { amountMinor: 1000, taxMinor: 190 }, displayAmount: 1.5 },
] as const)('refuses fractional $field at EUR p3 without throwing', invalid => {
  const order = storeSale('EUR', 2, 10000, 1600)
  if (invalid.fee === null) {
    order.taxMinor = 1.5
  } else {
    order.fees = [{ clientFeeId: 'fee_1', name: 'Fee', taxStatus: 'taxable', ...invalid.fee }]
    order.display!.fees = [{ clientFeeId: 'fee_1', amountMinor: invalid.displayAmount }]
  }
  const check = () => fiscalFiguresErrors(order, { precision: 3 })
  expect(check).not.toThrow()
  expect(check().length).toBeGreaterThan(0)
})

it.each([-1, 1.5])('rejects invalid precision %i', precision => {
  expect(() => fiscalFiguresErrors(payload, { precision })).toThrow(TypeError)
})
