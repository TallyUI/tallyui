// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { ORDER_CUSTOM_LINE_SKU_MAX, ORDER_NAME_MAX } from '../commands'
import type { OrderCreatePayload } from '../types'
import { payloadBoundErrors, payloadShapeErrors } from './order-payload-shape'

const payload: OrderCreatePayload = {
  clientOrderId: 'order_1', createdAt: '2026-09-23T10:00:00Z', currency: 'EUR', pricesIncludeTax: true,
  lines: [{ clientLineId: 'line_1', variantId: 'variant_1', title: 'Coffee', quantity: 1, unitPriceMinor: 1000 }],
  subtotalMinor: 840, taxMinor: 160, totalMinor: 1000,
  payments: [{ clientPaymentId: 'payment_1', method: 'cash', amountMinor: 1000 }], customer: null,
}

it('accepts a payload shaped like toOrderCreateEnvelope output with customer null', () => {
  expect(payloadShapeErrors(payload)).toEqual([])
})

it('accepts every optional field', () => {
  expect(payloadShapeErrors({
    ...payload, customer: { email: 'buyer@example.com' }, registerId: 'register_1', cashierRef: 'cashier_1',
    locationId: 'location_1', payments: [{ ...payload.payments[0], tenderedMinor: 1200, changeMinor: 200, reference: 'receipt' }],
  })).toEqual([])
})

it.each([true, false, undefined])('accepts lines[0].taxInclusive %s, and its absence', taxInclusive => {
  expect('taxInclusive' in payload.lines[0]).toBe(false)
  expect(payloadShapeErrors(payload)).toEqual([])
  expect(payloadShapeErrors({ ...payload, lines: [{ ...payload.lines[0], taxInclusive }] })).toEqual([])
})

it.each([undefined, null, {}, { email: '' }])('accepts optional customer %j', customer => {
  expect(payloadShapeErrors({ ...payload, customer })).toEqual([])
})

it('leaves value rules to the planner and accepts absent optional fields and empty payments', () => {
  expect(payloadShapeErrors({
    ...payload, createdAt: '', currency: '', subtotalMinor: -1, taxMinor: 0.5, totalMinor: Number.MAX_VALUE,
    lines: [{ clientLineId: '', variantId: '', quantity: -1, unitPriceMinor: -1 }], payments: [],
  })).toEqual([])
  expect(payloadShapeErrors({ ...payload, payments: [{ clientPaymentId: '', method: 'custom', amountMinor: -1 }] })).toEqual([])
})

const quantityErrors = (quantity: unknown) => payloadShapeErrors({ ...payload, lines: [{ ...payload.lines[0], quantity }] })

it.each([-0.5, 1e-13, 1e-7, 0.1 + 0.2, 1.0000001, 5000000000.0000105, 2 ** 33 + 0.5])('rejects non-wire fraction %s', quantity => {
  expect(quantityErrors(quantity)).toEqual(['lines[0].quantity: expected a positive number of at most six decimal places below 2^33'])
})

it.each([0.000001, 0.3, 1.5, 8589934591.5])('accepts wire fraction %s', quantity => {
  expect(quantityErrors(quantity)).toEqual([])
})

it.each([0, -1, 2 ** 40, 2 ** 53])('leaves whole quantity %s to the planner', quantity => {
  expect(quantityErrors(quantity)).toEqual([])
})

it.each(['1', NaN, Infinity])('requires a finite number instead of %s', quantity => {
  expect(quantityErrors(quantity)).toEqual(['lines[0].quantity: expected a finite number'])
})

it.each([undefined, null, [], 'payload', 1, true])('rejects non-object payload %j', value => {
  expect(payloadShapeErrors(value)).toEqual(['payload: expected an object'])
})

it.each([
  ['clientOrderId', '', 'a non-empty string'], ['clientOrderId', 1, 'a non-empty string'],
  ['createdAt', undefined, 'a string'], ['currency', 1, 'a string'],
  ['pricesIncludeTax', 'true', 'a boolean'], ['lines', undefined, 'a non-empty array'],
  ['lines', [], 'a non-empty array'], ['lines', {}, 'a non-empty array'],
  ['payments', undefined, 'an array'], ['customer', 'buyer', 'an object'], ['customer', [], 'an object'],
  ['subtotalMinor', NaN, 'a finite number'], ['taxMinor', Infinity, 'a finite number'],
  ['totalMinor', -Infinity, 'a finite number'], ['registerId', 1, 'a string'],
  ['cashierRef', null, 'a string'], ['locationId', false, 'a string'],
])('rejects invalid %s (%j)', (field, value, expected) => {
  expect(payloadShapeErrors({ ...payload, [field as string]: value })).toEqual([`${field}: expected ${expected}`])
})

it.each([
  ['lines', 'clientLineId', undefined, 'a string'], ['lines', 'variantId', 1, 'a string'],
  ['lines', 'title', null, 'a string'], ['lines', 'quantity', '1', 'a finite number'],
  ['lines', 'unitPriceMinor', Infinity, 'a finite number'],
  ['lines', 'taxInclusive', 'false', 'a boolean'], ['lines', 'taxInclusive', null, 'a boolean'],
  ['lines', 'taxInclusive', 0, 'a boolean'],
  ['payments', 'clientPaymentId', undefined, 'a string'], ['payments', 'method', undefined, 'a string'],
  ['payments', 'amountMinor', '1000', 'a finite number'], ['payments', 'tenderedMinor', NaN, 'a finite number'],
  ['payments', 'changeMinor', null, 'a finite number'], ['payments', 'reference', 1, 'a string'],
  ['payments', 'methodId', '', 'a non-empty string'], ['payments', 'methodId', 1, 'a non-empty string'],
] as const)('rejects invalid %s[0].%s', (field, key, value, expected) => {
  const item = { ...payload[field][0], [key]: value }
  expect(payloadShapeErrors({ ...payload, [field]: [item] })).toEqual([`${field}[0].${key}: expected ${expected}`])
})

it.each(['lines', 'payments'])('rejects non-object entries in %s', field => {
  for (const item of [null, [], 'item']) {
    expect(payloadShapeErrors({ ...payload, [field]: [item] })).toEqual([`${field}[0]: expected an object`])
  }
})

it('rejects a non-string customer email', () => {
  expect(payloadShapeErrors({ ...payload, customer: { email: 1 } })).toEqual(['customer.email: expected a string'])
})

describe('discountMinor (ADR-062)', () => {
  const line = payload.lines[0]
  const lines = [{ ...line, discountMinor: 100 }, { ...line, clientLineId: 'line_2' }, { ...line, clientLineId: 'line_3', discountMinor: 25 }]

  it('accepts line discounts whose sum is the payload discount', () => {
    expect(payloadShapeErrors({ ...payload, lines, discountMinor: 125 })).toEqual([])
  })

  it.each([[124], [126], [undefined]])('rejects a payload discount of %j for lines summing to 125', discountMinor => {
    expect(payloadShapeErrors({ ...payload, lines, discountMinor })).toEqual(['discountMinor: expected the sum of lines[].discountMinor'])
  })

  it('rejects a payload discount without line discounts', () => {
    expect(payloadShapeErrors({ ...payload, discountMinor: 1 })).toEqual(['discountMinor: expected the sum of lines[].discountMinor'])
  })

  it.each([0, -1, 1.5, NaN, '100', null, Number.MAX_SAFE_INTEGER + 1])('rejects discountMinor %j on a line and on the payload', value => {
    expect(payloadShapeErrors({ ...payload, lines: [{ ...line, discountMinor: value }], discountMinor: 1 }))
      .toEqual(['lines[0].discountMinor: expected a positive safe integer'])
    expect(payloadShapeErrors({ ...payload, lines: [{ ...line, discountMinor: 1 }], discountMinor: value }))
      .toEqual(['discountMinor: expected a positive safe integer'])
  })
})

it('reports at most ten errors', () => {
  const errors = payloadShapeErrors({ lines: [{}, {}, {}], payments: [{}] })
  expect(errors).toHaveLength(10)
  expect(errors.every(error => /^.+: expected /u.test(error))).toBe(true)
})

it.each(['session-unknown', '12345678-1234-1234-1234-123456789012'])('accepts sessionId %s without a lookup', sessionId => {
  expect(payloadShapeErrors({ ...payload, sessionId })).toEqual([])
})

it.each(['x'.repeat(37), '', null, 1])('rejects invalid sessionId %p', sessionId => {
  expect(payloadShapeErrors({ ...payload, sessionId })).toEqual(['sessionId: expected a string of at most 36 characters'])
})

it.each([{ customerId: 'customer' }, { customerId: 'x'.repeat(64), email: 'buyer@example.com' }])('accepts customerId with optional email %j', customer => {
  expect(payloadShapeErrors({ ...payload, customer })).toEqual([])
})

it.each(['x'.repeat(65), '', null, 1])('rejects invalid customerId %p', customerId => {
  expect(payloadShapeErrors({ ...payload, customer: { customerId } }))
    .toEqual(['customer.customerId: expected a string of at most 64 characters'])
})

it('keeps unknown top-level and customer fields lenient', () => {
  expect(payloadShapeErrors({ ...payload, extra: true, customer: { extra: true } })).toEqual([])
})

describe('string bounds and NUL', () => {
  const at = (field: string, value: string): Record<string, unknown> => {
    const [head, key] = field.split('.')
    if (head === 'lines[0]' || head === 'payments[0]') {
      const list = head === 'lines[0]' ? 'lines' : 'payments'
      return { ...payload, [list]: [{ ...payload[list][0], [key]: value }] }
    }
    return head === 'customer' ? { ...payload, customer: { [key]: value } } : { ...payload, [field]: value }
  }

  it.each([
    ['clientOrderId', 255], ['createdAt', 255], ['currency', 255], ['registerId', 255], ['cashierRef', 255], ['locationId', 255],
    ['lines[0].clientLineId', 255], ['lines[0].variantId', 255], ['lines[0].title', 255],
    ['payments[0].clientPaymentId', 255], ['payments[0].method', 255], ['payments[0].reference', 255], ['payments[0].methodId', 64], ['customer.email', 254],
  ] as const)('payloadBoundErrors accepts %s at %i characters and refuses one more, which payloadShapeErrors leaves to it', (field, max) => {
    expect(payloadBoundErrors(at(field, 'x'.repeat(max)))).toEqual([])
    expect(payloadBoundErrors(at(field, 'x'.repeat(max + 1)))).toEqual([`${field}: expected at most ${max} characters`])
    expect(payloadShapeErrors(at(field, 'x'.repeat(max + 1)))).toEqual([])
  })

  it('payloadShapeErrors passes a 300-character title, so a replay lookup after it can still answer duplicate, but refuses a NUL in it', () => {
    expect(payloadShapeErrors(at('lines[0].title', 'x'.repeat(300)))).toEqual([])
    expect(payloadShapeErrors(at('lines[0].title', `${'x'.repeat(300)}\u0000`))).toEqual(['lines[0].title: expected no NUL character'])
  })

  it('payloadBoundErrors checks only strings, leaves customerId and sessionId to the shape check, and caps at ten', () => {
    expect(payloadBoundErrors({ ...payload, clientOrderId: 1, currency: null, customer: { email: 1 } })).toEqual([])
    expect(payloadBoundErrors({ ...payload, customer: { customerId: 'x'.repeat(300) }, sessionId: 'x'.repeat(300) })).toEqual([])
    expect(payloadBoundErrors('payload')).toEqual([])
    const long = { ...payload.lines[0], title: 'x'.repeat(256) }
    expect(payloadBoundErrors({ ...payload, lines: Array.from({ length: 12 }, () => long) })).toHaveLength(10)
  })

  it('keeps the customerId and sessionId bounds and messages', () => {
    expect(payloadShapeErrors(at('customer.customerId', 'x'.repeat(64)))).toEqual([])
    expect(payloadShapeErrors(at('customer.customerId', 'x'.repeat(65)))).toEqual(['customer.customerId: expected a string of at most 64 characters'])
    expect(payloadShapeErrors(at('sessionId', 'x'.repeat(36)))).toEqual([])
    expect(payloadShapeErrors(at('sessionId', 'x'.repeat(37)))).toEqual(['sessionId: expected a string of at most 36 characters'])
  })

  it.each(['clientOrderId', 'lines[0].title', 'customer.email', 'sessionId', 'customer.customerId', 'payments[0].reference', 'payments[0].methodId', 'payments[0].sessionId'])('refuses a NUL in %s', field => {
    expect(payloadShapeErrors(at(field, 'a\u0000b'))).toEqual([`${field}: expected no NUL character`])
  })

  it('adds the NUL errors after every earlier error, within the cap of ten', () => {
    expect(payloadShapeErrors({ ...payload, currency: 1, clientOrderId: 'x\u0000' }))
      .toEqual(['currency: expected a string', 'clientOrderId: expected no NUL character'])
    const nul = { ...payload.lines[0], title: 'x\u0000' }
    expect(payloadShapeErrors({ ...payload, lines: Array.from({ length: 12 }, () => nul) })).toHaveLength(10)
  })
})

describe('custom line and charge bounds follow the core constants', () => {
  const withFields = ({ name = 'Coffee', sku = 'coffee', feeName = 'Service' }) => ({
    ...payload,
    lines: [{ ...payload.lines[0], variantId: undefined, custom: { name, sku, taxStatus: 'none' } }],
    fees: [{ clientFeeId: 'fee_1', name: feeName, amountMinor: 100, taxMinor: 0, taxStatus: 'none' }],
  })

  it('PB1: a custom line name may be ORDER_NAME_MAX long and not one more', () => {
    expect(payloadBoundErrors(withFields({ name: 'x'.repeat(ORDER_NAME_MAX) }))).toEqual([])
    expect(payloadBoundErrors(withFields({ name: 'x'.repeat(ORDER_NAME_MAX + 1) })))
      .toEqual([`lines[0].custom.name: expected at most ${ORDER_NAME_MAX} characters`])
  })

  it('PB2: a custom line sku may be ORDER_CUSTOM_LINE_SKU_MAX long and not one more', () => {
    expect(payloadBoundErrors(withFields({ sku: 'x'.repeat(ORDER_CUSTOM_LINE_SKU_MAX) }))).toEqual([])
    expect(payloadBoundErrors(withFields({ sku: 'x'.repeat(ORDER_CUSTOM_LINE_SKU_MAX + 1) })))
      .toEqual([`lines[0].custom.sku: expected at most ${ORDER_CUSTOM_LINE_SKU_MAX} characters`])
  })

  it('PB3: a fee name may be ORDER_NAME_MAX long and not one more', () => {
    expect(payloadBoundErrors(withFields({ feeName: 'x'.repeat(ORDER_NAME_MAX) }))).toEqual([])
    expect(payloadBoundErrors(withFields({ feeName: 'x'.repeat(ORDER_NAME_MAX + 1) })))
      .toEqual([`fees[0].name: expected at most ${ORDER_NAME_MAX} characters`])
  })

  it('PB4: a catalogue line title may be ORDER_NAME_MAX long and not one more', () => {
    const line = { ...payload.lines[0], title: 'x'.repeat(ORDER_NAME_MAX) }
    expect(payloadBoundErrors({ ...payload, lines: [line] })).toEqual([])
    line.title += 'x'
    expect(payloadBoundErrors({ ...payload, lines: [line] }))
      .toEqual([`lines[0].title: expected at most ${ORDER_NAME_MAX} characters`])
  })
})
