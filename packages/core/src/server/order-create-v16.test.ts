// @vitest-environment node
import { expect, it } from 'vitest'
import { precheckCommand } from './batch'
import { payloadShapeErrors } from './order-payload-shape'
import { SUPPORTED_ORDER_CREATE_VERSIONS } from './versions'

const server = { orderCreate: [...SUPPORTED_ORDER_CREATE_VERSIONS], register: [1], orderUpdate: [1] }
const payload = (...quantities: number[]) => ({
  clientOrderId: 'order', createdAt: '2026-12-15T10:00:00Z', currency: 'EUR', pricesIncludeTax: true,
  lines: quantities.map((quantity, index) => ({ clientLineId: `line_${index}`, variantId: 'coffee', quantity, unitPriceMinor: 100 })),
  subtotalMinor: 100, taxMinor: 0, totalMinor: 100, payments: [{ clientPaymentId: 'payment', method: 'cash', amountMinor: 100 }],
})
const create = (version: number, body: Record<string, unknown>, supported = server) =>
  precheckCommand({ id: 'sale', type: 'order.create', version, payload: body }, supported)
const refused = (message: string) => ({ id: 'sale', status: 'rejected', error: { code: 'invalid_payload', message } })
const versionError = 'lines[0].quantity requires version 16'
const shapeError = 'lines[0].quantity: expected a positive number of at most six decimal places below 2^33'

it('lists order.create 16', () => { expect(SUPPORTED_ORDER_CREATE_VERSIONS).toContain(16) })

it('accepts fractional lines at v16', () => { expect(create(16, payload(1.5, 0.000001))).toBeUndefined() })
it('accepts all whole lines at v16', () => { expect(create(16, payload(1, 2))).toBeUndefined() })

it.each([15, 14, 1])('refuses a fraction at v%s', version => {
  expect(create(version, payload(1.5))).toEqual(refused(versionError))
})

it('names each fractional line in order at v15', () => {
  expect(create(15, payload(1, 0.25, 2.5))).toEqual(refused('lines[1].quantity requires version 16; lines[2].quantity requires version 16'))
})

it('checks order.update against its createVersion', () => {
  const update = (createVersion: number) => precheckCommand({ id: 'sale', type: 'order.update', version: 1,
    payload: { ...payload(1.5), orderId: 'store_1', createVersion } }, server)
  expect(update(15)).toEqual(refused(versionError))
  expect(update(16)).toBeUndefined()
})

const offGrid = payload(1.0000001)
it('C1 reports a NaN quantity as non-finite, not as requiring version 16', () => {
  expect(create(15, payload(NaN))).toEqual(refused('lines[0].quantity: expected a finite number'))
})
it('rejects an off-grid fraction at v16', () => { expect(create(16, offGrid)).toEqual(refused(shapeError)) })
it('checks the version before the shape in a direct precheck', () => { expect(create(15, offGrid)).toEqual(refused(versionError)) })
it('reports the shape error in the plugin’s pre-replay check', () => { expect(payloadShapeErrors(offGrid)).toEqual([shapeError]) })

it('refuses v16 on a server that takes only versions through 15', () => {
  expect(create(16, payload(1.5), { ...server, orderCreate: server.orderCreate.filter(version => version <= 15) }))
    .toMatchObject({ status: 'rejected', error: { code: 'unsupported_version' } })
})

it('allows a coupon on a fractional sale at v16', () => {
  const coupon = { code: 'coffee', couponId: 'promo', discountMinor: 10, discountTaxMinor: 0,
    lines: [{ clientLineId: 'line_0', discountMinor: 10, discountTaxMinor: 0 }] }
  expect(create(16, { ...payload(1.5), coupons: [coupon] })).toBeUndefined()
})
