// @vitest-environment node
import { expect, it } from 'vitest'
import { precheckCommand } from './batch'
import { parseCommandResult } from './command-result'
import { payloadShapeErrors } from './order-payload-shape'
import { SUPPORTED_ORDER_CREATE_VERSIONS } from './versions'

const server = { orderCreate: [...SUPPORTED_ORDER_CREATE_VERSIONS], register: [1], orderUpdate: [1] }
const cash = { clientPaymentId: 'cash', method: 'cash', amountMinor: 100 }
const payload = { clientOrderId: 'order', createdAt: '2026-12-24T10:00:00Z', currency: 'EUR', pricesIncludeTax: false,
  lines: [{ clientLineId: 'line', variantId: 'coffee', quantity: 1, unitPriceMinor: 100 }],
  subtotalMinor: 100, taxMinor: 0, totalMinor: 100, payments: [{ ...cash, sessionId: 's-1' }] }
const create = (version: number, body: Record<string, unknown> = payload, supported = server) =>
  precheckCommand({ id: 'sale', type: 'order.create', version, payload: body }, supported)
const refused = (message: string) => ({ id: 'sale', status: 'rejected', error: { code: 'invalid_payload', message } })
const error = 'payments[0].sessionId requires version 17'

it('E1 accepts payment sessions at 17', () => {
  expect(create(17)).toBeUndefined()
  expect(payloadShapeErrors(payload)).toEqual([])
})
it('E2 names every payment below 17', () => {
  const payments = [...payload.payments, { ...payload.payments[0], clientPaymentId: 'second' }]
  for (const version of [16, 12, 3]) expect(create(version, { ...payload, payments }))
    .toEqual(refused(error + '; payments[1].sessionId requires version 17'))
})
it('E3 names invalid payment sessions', () => {
  for (const sessionId of ['', 'x'.repeat(37), 3, null]) expect(payloadShapeErrors({ ...payload, payments: [{ ...cash, sessionId }] }))
    .toEqual(['payments[0].sessionId: expected a string of at most 36 characters'])
})
it('E4 accepts 17 without a payment session', () => {
  expect(create(17, { ...payload, payments: [cash] })).toBeUndefined()
})
it('E5 accepts fractional and whole quantities at 17', () => {
  for (const quantity of [1.5, 1]) expect(create(17, { ...payload, lines: [{ ...payload.lines[0], quantity }] })).toBeUndefined()
})
it('E6 checks the createVersion of an update', () => {
  const update = (createVersion: number) => precheckCommand({ id: 'sale', type: 'order.update', version: 1,
    payload: { ...payload, orderId: 'store', createVersion } }, server)
  expect(update(17)).toBeUndefined()
  expect(update(16)).toEqual(refused(error))
})
it('E7 refuses 17 when support ends at 16', () => {
  expect(create(17, payload, { ...server, orderCreate: server.orderCreate.filter(v => v <= 16) }))
    .toMatchObject({ status: 'rejected', error: { code: 'unsupported_version' } })
})
it('E8 accepts fractional insufficient_stock at 17', () => {
  const result = { id: 'sale', status: 'applied', serverRefs: { orderId: 'store', totalMinor: 100 },
    warnings: [{ code: 'insufficient_stock', variantId: 'coffee', quantity: 0.5 }] }
  expect(parseCommandResult(result, 17)).toEqual(result)
})
