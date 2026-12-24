// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { CommandResultError, parseCommandResult } from './command-result'

const serverRefs = { orderId: 'order_123', displayId: '123', totalMinor: 1200 }
const warnings = [
  { code: 'total_mismatch', expectedMinor: 1100, serverMinor: 1200 },
  { code: 'insufficient_stock', variantId: 'variant_123', quantity: 1 },
]
const applied = { id: 'command_123', status: 'applied', serverRefs, warnings }
const rejected = { id: 'command_123', status: 'rejected', error: { code: 'invalid', message: '' } }
const refundEntry = { id: 'refund-1', paymentId: 'payment-1', totalMinor: 700, state: 'Settled' }
const pageCard = { methodId: 'stripe', name: 'Card (Stripe)', cash: false }
const refund = { totalMinor: 1200, byMethod: { cash: 700, external: 500 }, refunds: [
  refundEntry, { ...refundEntry, id: 'refund-2', paymentId: 'payment-2', totalMinor: 500 },
] }
const owed = { paymentId: 'B', methodId: 'card', totalMinor: 400 }

const thrown = (value: unknown): unknown => {
  try {
    parseCommandResult(value)
  } catch (error) {
    return error
  }
  throw new Error('Expected parseCommandResult to throw')
}

it.each([applied, rejected, { id: 'command_123', status: 'duplicate', serverRefs }])(
  'parses a valid $status result', value => {
    expect(parseCommandResult(value)).toEqual(value)
  }
)

const stockResult = (quantity: unknown) => ({ ...applied, warnings: [{ code: 'insufficient_stock', variantId: 'coffee', quantity }] })

it.each([0.5, 1.000001])('keeps wire stock quantity %s for v16', quantity => {
  expect(parseCommandResult(stockResult(quantity), 16)).toEqual(stockResult(quantity))
})

it('refuses a fractional stock quantity for v15', () => {
  expect(() => parseCommandResult(stockResult(1.5), 15)).toThrow('warnings[0].quantity')
})

it.each([0, -1, 1.0000001, 1e-7, 1e-13, NaN, '1'])('refuses invalid stock quantity %s for v16', quantity => {
  const parse = () => parseCommandResult(stockResult(quantity), 16)
  expect(parse).toThrow(CommandResultError)
  expect(parse).toThrow('warnings[0].quantity')
})

it('still accepts whole stock quantities outside the safe integers', () => {
  const result = stockResult(2 ** 53)
  expect(parseCommandResult(result)).toEqual(result)
  expect(parseCommandResult(result, 16)).toEqual(result)
})

it('accepts absent optional fields and an empty displayId', () => {
  expect(parseCommandResult({ id: 'c', status: 'duplicate' })).toEqual({ id: 'c', status: 'duplicate' })
  expect(parseCommandResult({ ...applied, serverRefs: { ...serverRefs, displayId: '' } }).serverRefs?.displayId).toBe('')
  const { displayId, ...refs } = serverRefs
  expect(parseCommandResult({ ...applied, serverRefs: refs }).serverRefs).toEqual(refs)
})

it.each([
  ['result', null],
  ['result', []],
  ['result', 'text'],
  ['id', { ...applied, id: '' }],
  ['id', { ...applied, id: 1 }],
  ['status', { ...applied, status: 'in_progress' }],
  ['serverRefs', { ...applied, serverRefs: undefined }],
  ['serverRefs', { ...applied, serverRefs: null }],
  ['serverRefs', { ...applied, serverRefs: [] }],
  ['serverRefs.orderId', { ...applied, serverRefs: { totalMinor: 1 } }],
  ['serverRefs.orderId', { ...applied, serverRefs: { ...serverRefs, orderId: '' } }],
  ['serverRefs.displayId', { ...applied, serverRefs: { ...serverRefs, displayId: 1 } }],
  ['serverRefs.totalMinor', { ...applied, serverRefs: { ...serverRefs, totalMinor: 1.5 } }],
  ['serverRefs.totalMinor', { ...applied, serverRefs: { ...serverRefs, totalMinor: Number.MAX_SAFE_INTEGER + 1 } }],
  ['warnings', { ...applied, warnings: {} }],
  ['warnings[0]', { ...applied, warnings: [null] }],
  ['warnings[0]', { ...applied, warnings: [[]] }],
  ['warnings[0].code', { ...applied, warnings: [{ code: 'unknown' }] }],
  ['warnings[0].expectedMinor', { ...applied, warnings: [{ ...warnings[0], expectedMinor: 1.5 }] }],
  ['warnings[0].serverMinor', { ...applied, warnings: [{ ...warnings[0], serverMinor: '1' }] }],
  ['warnings[0].variantId', { ...applied, warnings: [{ ...warnings[1], variantId: '' }] }],
  ['warnings[0].quantity', { ...applied, warnings: [{ ...warnings[1], quantity: 1.5 }] }],
  ['warnings[0].quantity', { ...applied, warnings: [{ ...warnings[1], quantity: 0 }] }],
  ['warnings[0].bridgeMinor', { ...applied, warnings: [{ ...warnings[0], bridgeMinor: 1.5 }] }],
  ['warnings[0].bridgeMinor', { ...applied, warnings: [{ ...warnings[0], bridgeMinor: '5' }] }],
  ['warnings[0].ratePpm', { ...applied, warnings: [{ code: 'tax_rate_mismatch', ratePpm: -1, expectedMinor: 120, serverMinor: 100 }] }],
  ['warnings[0].expectedMinor', { ...applied, warnings: [{ code: 'tax_rate_mismatch', ratePpm: 200000, expectedMinor: 1.5, serverMinor: 100 }] }],
  ['warnings[0].customerId', { ...applied, warnings: [{ code: 'customer_ignored', customerId: '' }] }],
  ['warnings[0].customerId', { ...applied, warnings: [{ code: 'customer_ignored', customerId: 'c'.repeat(65) }] }],
  ['warnings[0].customerId', { ...applied, warnings: [{ code: 'customer_ignored', customerId: 1 }] }],
  ['error', { ...rejected, error: undefined }],
  ['error', { ...rejected, error: null }],
  ['error', { ...rejected, error: [] }],
  ['error.code', { ...rejected, error: { code: '', message: '' } }],
  ['error.message', { ...rejected, error: { code: 'invalid', message: 1 } }],
])('rejects an invalid %s', (field, value) => {
  const error = thrown(value)
  expect(error).toBeInstanceOf(CommandResultError)
  expect(error).toBeInstanceOf(Error)
  expect((error as Error).message).toContain(field)
})

it('names the first bad field', () => {
  expect(() => parseCommandResult({ id: '', status: 'unknown' })).toThrow('Invalid id')
})

it("names its error 'CommandResultError'", () => {
  expect((thrown(null) as Error).name).toBe('CommandResultError')
})

it('parses a register applied result without serverRefs and keeps register', () => {
  const register = { session: { id: 's', status: 'open' }, counters: { lastClosureNumber: 0 } }
  const value = { id: 'c', status: 'applied', register }
  expect(parseCommandResult(value)).toEqual(value)
  expect(parseCommandResult(value)).toHaveProperty('register', register)
})

it('parses an applied refund without serverRefs and drops undeclared refund fields (ADR-080)', () => {
  const value = { id: 'c', status: 'applied', refund }
  expect(parseCommandResult(value)).toStrictEqual(value)
  expect(parseCommandResult({ ...value, refund: { ...refund, extra: true,
    refunds: refund.refunds.map(entry => ({ ...entry, extra: true })),
  } })).toStrictEqual(value)
  const parsed = parseCommandResult(value).refund!
  expect(parsed).not.toBe(refund)
  expect(parsed.byMethod).not.toBe(refund.byMethod)
  expect(parsed.refunds[0]).not.toBe(refundEntry)
})

it('keeps only the declared fields of each owed part outside the returned total', () => {
  const second = { paymentId: 'C', methodId: 'stripe', totalMinor: 200, message: 'Declined' }
  const parsed = parseCommandResult({ ...applied, refund: { ...refund, ownPaymentMinor: 0,
    owed: [{ ...owed, extra: true }, { ...second, extra: true }] } })
  expect(parsed.refund).toStrictEqual({ ...refund, ownPaymentMinor: 0, owed: [owed, second] })
})

it('reads an undefined refund.owed as absent', () => {
  expect(parseCommandResult({ ...applied, refund: { ...refund, owed: undefined } }).refund).toStrictEqual(refund)
})

it('reads an undefined message of an owed part as absent', () => {
  const parsed = parseCommandResult({ ...applied, refund: { ...refund, owed: [{ ...owed, message: undefined }] } })
  expect(parsed.refund).toStrictEqual({ ...refund, owed: [owed] })
})

it.each([
  { owed: null }, { owed }, { owed: [] }, { owed: [null] }, { owed: [[]] },
  { owed: [Object.assign(Object.create({}), owed)] },
  { owed: [{ ...owed, paymentId: '' }] }, { owed: [{ ...owed, paymentId: 1 }] },
  { owed: [{ ...owed, methodId: '' }] }, { owed: [{ ...owed, methodId: 1 }] },
  ...[0, -1, 0.5, '400', Number.MAX_SAFE_INTEGER + 1].map(totalMinor => ({ owed: [{ ...owed, totalMinor }] })),
  { owed: [{ ...owed, message: null }] },
  { owed: [owed], byMethod: { cash: 700 }, ownPaymentMinor: 500 },
  { owed: [owed], totalMinor: 0, byMethod: {}, refunds: [] },
  { owed: [{ ...owed, totalMinor: Number.MAX_SAFE_INTEGER - refund.totalMinor }, owed] },
])('rejects invalid refund.owed %j', fields => {
  const error = thrown({ ...applied, refund: { ...refund, ...fields } })
  expect(error).toBeInstanceOf(CommandResultError)
  expect(error).toHaveProperty('message', 'Invalid refund.owed')
})

it('copies page methods and keeps only the declared fields', () => {
  const cash = { methodId: 'cod', name: 'Cash on delivery', cash: true }
  const pageMethods = { external: { ...pageCard, extra: true }, cash }
  const parsed = parseCommandResult({ ...applied, refund: { ...refund, pageMethods } }).refund!
  expect(parsed).toStrictEqual({ ...refund, pageMethods: { external: pageCard, cash } })
  expect(parsed.pageMethods).not.toBe(pageMethods)
  expect(parsed.pageMethods?.external).not.toBe(pageMethods.external)
  expect(parsed.pageMethods?.cash).not.toBe(cash)
})

it('uses the method id for an empty page method name', () => {
  const pageMethods = { external: { ...pageCard, name: '' } }
  const parsed = parseCommandResult({ ...applied, refund: { ...refund, pageMethods } }).refund!
  expect(parsed.pageMethods?.external).toStrictEqual({ ...pageCard, name: 'stripe' })
})

it('leaves pageMethods absent when the store sends none', () => {
  expect(parseCommandResult({ ...applied, refund }).refund).not.toHaveProperty('pageMethods')
})

it('keeps __proto__ as an own page method key', () => {
  const byMethod = JSON.parse('{"__proto__":1200}')
  const pageMethods = JSON.parse('{"__proto__":{"methodId":"stripe","name":"Card (Stripe)","cash":false}}')
  const parsed = parseCommandResult({ ...applied, refund: { ...refund, byMethod, pageMethods } }).refund!
  expect(Object.hasOwn(parsed.pageMethods!, '__proto__')).toBe(true)
  expect(parsed.pageMethods!['__proto__']).toStrictEqual(pageCard)
})

it('P1: keeps own payment alongside the till tender', () => {
  const value = { id: 'c', status: 'applied', refund: { ...refund, byMethod: { cash: 700 }, ownPaymentMinor: 500 } }
  expect(parseCommandResult(value)).toStrictEqual(value)
})

it('P2: accepts an own-payment-only refund without a tender', () => {
  const value = { id: 'c', status: 'applied', refund: {
    totalMinor: 500, byMethod: {}, ownPaymentMinor: 500, refunds: [{ ...refundEntry, totalMinor: 500 }],
  } }
  expect(parseCommandResult(value)).toStrictEqual(value)
})

it('P3: preserves the absence of ownPaymentMinor on a tender-only refund', () => {
  const value = { id: 'c', status: 'applied', refund }
  const parsed = parseCommandResult(value)
  expect(parsed).toStrictEqual(value)
  expect(parsed.refund).not.toHaveProperty('ownPaymentMinor')
})

it('P4: keeps an explicit zero ownPaymentMinor', () => {
  const value = { id: 'c', status: 'applied', refund: { ...refund, ownPaymentMinor: 0 } }
  expect(parseCommandResult(value)).toStrictEqual(value)
})

it.each([
  [{ cash: 700 }, 400], [{ cash: 700 }, 600], [refund.byMethod, 1],
])('P5: rejects an unbalanced refund with tenders %j and own payment %i', (byMethod, ownPaymentMinor) => {
  expect(thrown({ ...applied, refund: { ...refund, byMethod, ownPaymentMinor } })).toHaveProperty('message', 'Invalid refund.byMethod')
})

it.each([-1, 1.5, '500', null, Number.MAX_SAFE_INTEGER + 1])('P6: rejects invalid ownPaymentMinor %j', ownPaymentMinor => {
  expect(thrown({ ...applied, refund: { ...refund, ownPaymentMinor } })).toHaveProperty('message', 'Invalid refund.ownPaymentMinor')
})

it('P7: requires a platform refund when only own payment moves', () => {
  expect(thrown({ ...applied, refund: { totalMinor: 500, byMethod: {}, ownPaymentMinor: 500, refunds: [] } }))
    .toHaveProperty('message', 'Invalid refund.refunds')
})

it('accepts a zero refund total and zero amounts', () => {
  const value = { id: 'c', status: 'applied', refund: {
    totalMinor: 0, byMethod: {}, refunds: [{ ...refundEntry, totalMinor: 0 }],
  } }
  expect(parseCommandResult(value)).toStrictEqual(value)
})

it('accepts a stock-only refund: total 0, no method, no refunds (ADR-080, #1330)', () => {
  const value = { id: 'c', status: 'applied', refund: { totalMinor: 0, byMethod: {}, refunds: [] } }
  expect(parseCommandResult(value)).toStrictEqual(value)
})

it.each([
  ['refund', null], ['refund', []], ['refund', new Date()],
  ['refund.totalMinor', { ...refund, totalMinor: 1.5 }],
  ['refund.totalMinor', { ...refund, totalMinor: -1 }],
  ['refund.totalMinor', { ...refund, totalMinor: Number.MAX_SAFE_INTEGER + 1 }],
  ['refund.totalMinor', { ...refund, totalMinor: undefined }],
  ['refund.byMethod', { ...refund, byMethod: null }],
  ['refund.byMethod', { ...refund, byMethod: [] }],
  ['refund.byMethod', { ...refund, byMethod: new Date() }],
  ['refund.byMethod', { ...refund, byMethod: { '': 1200 } }],
  ['refund.byMethod.cash', { ...refund, byMethod: { cash: -1 } }],
  ['refund.byMethod.cash', { ...refund, byMethod: { cash: 1.5 } }],
  ['refund.byMethod.cash', { ...refund, byMethod: { cash: Number.MAX_SAFE_INTEGER + 1 } }],
  ['refund.byMethod.cash', { ...refund, byMethod: { cash: '1200' } }],
  ['refund.byMethod', { ...refund, byMethod: { cash: 1201 } }],
  ['refund.pageMethods', { ...refund, pageMethods: null }],
  ['refund.pageMethods', { ...refund, pageMethods: [] }],
  ['refund.pageMethods', { ...refund, pageMethods: new Date() }],
  ['refund.pageMethods.stripe', { ...refund, pageMethods: { stripe: pageCard } }],
  ['refund.pageMethods.toString', { ...refund, pageMethods: { toString: pageCard } }],
  ['refund.pageMethods.external', { ...refund, pageMethods: { external: null } }],
  ['refund.pageMethods.external', { ...refund, pageMethods: { external: Object.assign([], pageCard) } }],
  ['refund.pageMethods.external', { ...refund, pageMethods: { external: Object.assign(new Date(), pageCard) } }],
  ['refund.pageMethods.external', { ...refund, pageMethods: { external: { ...pageCard, methodId: ['stripe'] } } }],
  ['refund.pageMethods.external', { ...refund, pageMethods: { external: { ...pageCard, methodId: '' } } }],
  ['refund.pageMethods.external', { ...refund, pageMethods: { external: { ...pageCard, name: ['Card'] } } }],
  ['refund.pageMethods.external', { ...refund, pageMethods: { external: { ...pageCard, cash: 'false' } } }],
  ['refund.pageMethods.external', { ...refund, pageMethods: { external: { methodId: 'stripe', name: 'Card' } } }],
  ['refund.refunds', { ...refund, refunds: [] }],
  ['refund.refunds', { totalMinor: 0, byMethod: { cash: 0 }, refunds: [] }],
  ['refund.refunds', { totalMinor: 118, byMethod: { cash: 118 }, refunds: [] }],
  ['refund.refunds', { ...refund, refunds: {} }],
  ['refund.refunds[0]', { ...refund, refunds: [null] }],
  ['refund.refunds[0]', { ...refund, refunds: [[]] }],
  ['refund.refunds[0]', { ...refund, refunds: [new Date()] }],
  ['refund.refunds[0].id', { ...refund, refunds: [{ ...refundEntry, id: '' }] }],
  ['refund.refunds[0].id', { ...refund, refunds: [{ ...refundEntry, id: 1 }] }],
  ['refund.refunds[0].paymentId', { ...refund, refunds: [{ ...refundEntry, paymentId: undefined }] }],
  ['refund.refunds[0].paymentId', { ...refund, refunds: [{ ...refundEntry, paymentId: '' }] }],
  ['refund.refunds[1].paymentId', { ...refund, refunds: [refundEntry, { ...refundEntry, paymentId: 1 }] }],
  ['refund.refunds[0].totalMinor', { ...refund, refunds: [{ ...refundEntry, totalMinor: 1.5 }] }],
  ['refund.refunds[0].totalMinor', { ...refund, refunds: [{ ...refundEntry, totalMinor: -1 }] }],
  ['refund.refunds[0].totalMinor', { ...refund, refunds: [{ ...refundEntry, totalMinor: Number.MAX_SAFE_INTEGER + 1 }] }],
  ['refund.refunds[0].state', { ...refund, refunds: [{ ...refundEntry, state: '' }] }],
  ['refund.refunds[0].state', { ...refund, refunds: [{ ...refundEntry, state: 1 }] }],
  ['refund.refunds', { ...refund, refunds: [{ ...refundEntry, totalMinor: 1201 }] }],
])('rejects an invalid %s with its first bad path', (field, value) => {
  const error = thrown({ ...applied, refund: value })
  expect(error).toBeInstanceOf(CommandResultError)
  expect((error as Error).message).toBe(`Invalid ${field}`)
})

it.each([{ orderId: 'order-1', status: 'pos-open' }, { orderId: 'order-1', status: 'pos-open', revision: 'sha256:0dde575797fdab13e429b1132686c07af48e46096a03ea7adc6c3027082b8d2a' }])(
  'parses an applied reopen without serverRefs and drops undeclared fields (ADR-090): %j', reopen => {
    const value = { id: 'c', status: 'applied', reopen }
    expect(parseCommandResult(value)).toStrictEqual(value)
    expect(parseCommandResult({ ...value, reopen: { ...reopen, extra: true } })).toStrictEqual(value)
    expect(parseCommandResult({ ...value, reopen: Object.assign(Object.create(null), reopen) })).toStrictEqual(value)
  },
)

it('omits an undefined reopen revision', () => {
  const reopen = { orderId: 'order-1', status: 'pos-open' }
  expect(parseCommandResult({ id: 'c', status: 'applied', reopen: { ...reopen, revision: undefined } }).reopen)
    .toStrictEqual(reopen)
})

it.each([null, [], 'text', 1, new Date()])('refuses a non-object reopen: %s', reopen => {
  const error = thrown({ ...applied, reopen })
  expect(error).toBeInstanceOf(CommandResultError)
  expect((error as Error).message).toBe('Invalid reopen')
})

it.each(['orderId', 'status', 'revision'])('rejects invalid reopen.%s with its first bad path', field => {
  for (const value of ['', null, 1, ...(field === 'revision' ? [] : [undefined])]) {
    const error = thrown({ ...applied, reopen: { orderId: 'order-1', status: 'pos-open', [field]: value } })
    expect(error).toBeInstanceOf(CommandResultError)
    expect((error as Error).message).toBe(`Invalid reopen.${field}`)
  }
})

it('keeps error.data on a rejected result', () => {
  const data = { sessionId: 's', counters: { lastClosureNumber: 1 } }
  const value = { ...rejected, error: { ...rejected.error, data } }
  expect(parseCommandResult(value)).toEqual(value)
})

it('refuses applied with neither serverRefs nor register', () => {
  expect(() => parseCommandResult({ id: 'c', status: 'applied' })).toThrow('Invalid serverRefs: required for applied')
})

it.each([null, [], 'text', 1, new Date()])('refuses non-object error.data and register: %s', value => {
  expect(() => parseCommandResult({ ...rejected, error: { ...rejected.error, data: value } })).toThrow('Invalid error.data')
  expect(() => parseCommandResult({ ...applied, register: value })).toThrow('Invalid register')
})

it('round-trips a total_mismatch with bridgeMinor', () => {
  const value = { ...applied, warnings: [{ code: 'total_mismatch', expectedMinor: 1200, serverMinor: 1195, bridgeMinor: 5 }] }
  expect(parseCommandResult(value)).toEqual(value)
})

it('round-trips a tax_rate_mismatch, including through JSON', () => {
  const value = { ...applied, warnings: [{ code: 'tax_rate_mismatch', ratePpm: 200000, expectedMinor: 120, serverMinor: 100 }] }
  expect(parseCommandResult(value)).toEqual(value)
  expect(parseCommandResult(JSON.parse(JSON.stringify(value)))).toEqual(value)
})

it('accepts a tax_rate_mismatch with ratePpm: 0', () => {
  const value = { ...applied, warnings: [{ code: 'tax_rate_mismatch', ratePpm: 0, expectedMinor: 120, serverMinor: 100 }] }
  expect(parseCommandResult(value)).toEqual(value)
})

it('accepts a customer_ignored (64 characters at most) and drops an extra reason', () => {
  const value = { ...applied, warnings: [{ code: 'customer_ignored', customerId: 'c'.repeat(64), reason: 'unknown' }] }
  expect(parseCommandResult(value).warnings).toEqual([{ code: 'customer_ignored', customerId: 'c'.repeat(64) }])
})

const cashierWarning = { code: 'cashier_check_refused', cashierCheckId: 'chk_1', reason: 'expired' }
it('keeps only the known cashier_check_refused fields on an applied result', () => {
  expect(parseCommandResult({ ...applied, warnings: [{ ...cashierWarning, extra: true }] })).toEqual({ ...applied, warnings: [cashierWarning] })
})

it.each([
  ['cashierCheckId', { ...cashierWarning, cashierCheckId: '' }], ['cashierCheckId', { ...cashierWarning, cashierCheckId: 'x'.repeat(256) }],
  ['cashierCheckId', { ...cashierWarning, cashierCheckId: 7 }], ['reason', { ...cashierWarning, reason: '' }],
  ['reason', { ...cashierWarning, reason: 'x'.repeat(256) }], ['reason', { code: cashierWarning.code, cashierCheckId: 'chk_1' }],
] as const)('rejects cashier_check_refused with an invalid %s: %j', (field, warning) => {
  const error = thrown({ ...applied, warnings: [warning] })
  expect(error).toBeInstanceOf(CommandResultError)
  expect((error as Error).message).toBe(`Invalid warnings[0].${field}`)
})

it('accepts a register_session_unknown and drops extra keys', () => {
  const warning = { code: 'register_session_unknown', sessionId: 's'.repeat(64) }
  expect(parseCommandResult({ ...applied, warnings: [{ ...warning, extra: true }] }).warnings).toEqual([warning])
})

it('rejects a register_session_unknown with an empty sessionId', () => {
  const error = thrown({ ...applied, warnings: [{ code: 'register_session_unknown', sessionId: '' }] })
  expect(error).toBeInstanceOf(CommandResultError)
  expect((error as Error).message).toBe('Invalid warnings[0].sessionId')
})

const subtotal = { field: 'subtotalMinor', tillMinor: 1050, serverMinor: 1000 }
const tax = { field: 'taxMinor', tillMinor: 210, serverMinor: 200 }
const figures = (fields: unknown) => ({ ...applied, warnings: [warnings[0], { code: 'figures_mismatch', fields }] })

it('accepts a figures_mismatch and drops extra keys', () => {
  const discount = { field: 'discountMinor', tillMinor: 0, serverMinor: 50 }
  const value = { ...applied, warnings: [{ code: 'figures_mismatch', fields: [{ ...subtotal, extra: 1 }, tax, discount], extra: 1 }] }
  expect(parseCommandResult(value).warnings).toEqual([{ code: 'figures_mismatch', fields: [subtotal, tax, discount] }])
})

it.each([
  ['warnings[1].fields', []],
  ['warnings[1].fields', { 0: subtotal }],
  ['warnings[1].fields[0].field', [{ ...subtotal, field: 'grandTotalMinor' }]],
  ['warnings[1].fields[1].field', [subtotal, { ...subtotal, tillMinor: 1100 }]],
  ['warnings[1].fields[1].tillMinor', [subtotal, { ...tax, tillMinor: 210.5 }]],
  ['warnings[1].fields[0].serverMinor', [{ ...tax, serverMinor: '200' }]],
  ['warnings[1].fields[1].serverMinor', [subtotal, { ...tax, serverMinor: 210 }]],
  ['warnings[1].fields[1]', [subtotal, null]],
])('rejects a figures_mismatch with Invalid %s', (path, fields) => {
  const error = thrown(figures(fields))
  expect(error).toBeInstanceOf(CommandResultError)
  expect((error as Error).message).toBe(`Invalid ${path}`)
})

it('accepts a null bridgeMinor and omits it from the output', () => {
  const value = { ...applied, warnings: [{ code: 'total_mismatch', expectedMinor: 1200, serverMinor: 1195, bridgeMinor: null }] }
  expect(parseCommandResult(value).warnings).toEqual([{ code: 'total_mismatch', expectedMinor: 1200, serverMinor: 1195 }])
})

it('drops unknown keys at every level without mutating the input', () => {
  const moreWarnings = [
    { code: 'total_mismatch', expectedMinor: 1200, serverMinor: 1195, bridgeMinor: 5 },
    { code: 'tax_rate_mismatch', ratePpm: 200000, expectedMinor: 120, serverMinor: 100 },
  ]
  const value = {
    ...applied, extra: true,
    serverRefs: { ...serverRefs, extra: true },
    warnings: [...warnings, ...moreWarnings].map(warning => ({ ...warning, extra: true })),
    error: { ...rejected.error, extra: true },
  }
  expect(parseCommandResult(value)).toEqual({ ...applied, warnings: [...warnings, ...moreWarnings], error: rejected.error })
  expect(value.serverRefs.extra).toBe(true)
  expect(value.warnings.every(warning => warning.extra)).toBe(true)
})

for (const variant of [{ code: 'payment_capture_failed', holdReleased: false }, { code: 'payment_capture_uncertain' }]) {
  const clientPaymentId = 'c'.repeat(64)
  const paymentIntentId = 'p'.repeat(255)
  const warning = { ...variant, clientPaymentId, paymentIntentId }
  it(`accepts ${variant.code} and drops extra keys`, () => {
    expect(parseCommandResult({ ...applied, warnings: [{ holdReleased: true, extra: true, ...warning }] }).warnings).toStrictEqual([warning])
  })
  it.each([
    ['Invalid warnings[0].clientPaymentId', { ...variant, paymentIntentId }],
    ['Invalid warnings[0].clientPaymentId', { ...warning, clientPaymentId: 1 }],
    ['Invalid warnings[0].clientPaymentId', { ...warning, clientPaymentId: '' }],
    ['Invalid warnings[0].clientPaymentId', { ...warning, clientPaymentId: 'c'.repeat(65) }],
    ['Invalid warnings[0].paymentIntentId', { ...variant, clientPaymentId }],
    ['Invalid warnings[0].paymentIntentId', { ...warning, paymentIntentId: 1 }],
    ['Invalid warnings[0].paymentIntentId', { ...warning, paymentIntentId: '' }],
    ['Invalid warnings[0].paymentIntentId', { ...warning, paymentIntentId: 'p'.repeat(256) }],
    ...(variant.code === 'payment_capture_failed' ? [
      ['Invalid warnings[0].holdReleased', { code: variant.code, clientPaymentId, paymentIntentId }],
      ['Invalid warnings[0].holdReleased', { ...warning, holdReleased: 'false' }],
    ] satisfies [string, unknown][] : []),
  ])(`rejects ${variant.code} (#%#): %s`, (message, value) => {
    const error = thrown({ ...applied, warnings: [value] })
    expect(error).toBeInstanceOf(CommandResultError)
    expect((error as Error).message).toBe(message)
  })
}

describe('the released mark (#3250)', () => {
  const rejected = { id: 'c', status: 'rejected', error: { code: 'forbidden', message: 'No.' } }

  it('keeps released: true on a rejected result', () => {
    expect(parseCommandResult({ ...rejected, released: true })).toStrictEqual({ ...rejected, released: true })
  })

  it.each([false, 'true', 1, null, undefined, {}])('drops released: %j on a rejected result, without an error', (released) => {
    expect(parseCommandResult({ ...rejected, released })).toStrictEqual(rejected)
  })

  it.each(['applied', 'duplicate'])('drops released: true on %s', (status) => {
    expect(parseCommandResult({ ...applied, status, released: true })).toStrictEqual({ ...applied, status })
  })
})

const lineTotal = { lineId: 'l1', field: 'totalMinor', tillMinor: 1000, serverMinor: 990 }
const lineTax = { lineId: 'l2', field: 'taxMinor', tillMinor: 100, serverMinor: 99 }
const lineFigures = (lines: unknown) => ({ ...applied, warnings: [{ code: 'line_figures_mismatch', lines }] })

it('accepts a line_figures_mismatch over two lines (P1)', () => {
  const value = lineFigures([lineTotal, lineTax])
  expect(parseCommandResult(value)).toEqual(value)
})

it('accepts the same lineId twice with different fields (P2)', () => {
  const lines = [{ lineId: 'l1', field: 'subtotalMinor', tillMinor: 900, serverMinor: 890 }, { lineId: 'l1', field: 'taxMinor', tillMinor: 100, serverMinor: 99 }]
  expect(parseCommandResult(lineFigures(lines)).warnings).toEqual([{ code: 'line_figures_mismatch', lines }])
})

it('accepts two lines with the same field (P2b)', () => {
  const lines = [{ lineId: 'l1', field: 'totalMinor', tillMinor: 1000, serverMinor: 990 }, { lineId: 'l2', field: 'totalMinor', tillMinor: 500, serverMinor: 495 }]
  expect(parseCommandResult(lineFigures(lines)).warnings).toEqual([{ code: 'line_figures_mismatch', lines }])
})

it('drops extra keys in a line_figures_mismatch entry (P3)', () => {
  expect(parseCommandResult(lineFigures([{ ...lineTotal, note: 'x' }])).warnings).toEqual([{ code: 'line_figures_mismatch', lines: [lineTotal] }])
})

it.each([
  ['P4', 'warnings[0].lines[0].lineId', [{ ...lineTotal, lineId: '' }]],
  ['P5', 'warnings[0].lines[0].lineId', [{ ...lineTotal, lineId: 'l'.repeat(65) }]],
  ['P6', 'warnings[0].lines[0].field', [{ ...lineTotal, field: 'shippingMinor' }]],
  ['P7', 'warnings[0].lines[1].field', [lineTotal, { ...lineTotal, tillMinor: 1100 }]],
  ['P8', 'warnings[0].lines[0].serverMinor', [{ ...lineTotal, serverMinor: 1000 }]],
  ['P9', 'warnings[0].lines', []],
])('rejects a line_figures_mismatch (%s) with Invalid %s', (_case, path, lines) => {
  const error = thrown(lineFigures(lines))
  expect(error).toBeInstanceOf(CommandResultError)
  expect((error as Error).message).toBe(`Invalid ${path}`)
})

it('accepts a figures_mismatch and a line_figures_mismatch in one result (P10)', () => {
  const value = { ...applied, warnings: [{ code: 'figures_mismatch', fields: [subtotal] }, { code: 'line_figures_mismatch', lines: [lineTotal, lineTax] }] }
  expect(parseCommandResult(value).warnings).toEqual(value.warnings)
})
