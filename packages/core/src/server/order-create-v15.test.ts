// @vitest-environment node
import { expect, it } from 'vitest'
import { precheckCommand } from './batch'
import { SUPPORTED_ORDER_CREATE_VERSIONS } from './versions'

const base = {
  clientOrderId: 'order_1', createdAt: '2026-12-15T10:00:00Z', currency: 'EUR', pricesIncludeTax: true,
  lines: [{ clientLineId: 'line_1', variantId: 'variant_1', title: 'Coffee', quantity: 1, unitPriceMinor: 100 }],
  subtotalMinor: 100, taxMinor: 0, totalMinor: 100,
  payments: [{ clientPaymentId: 'payment_1', method: 'cash', amountMinor: 100 }],
}
const server = { orderCreate: [...SUPPORTED_ORDER_CREATE_VERSIONS], register: [1], orderUpdate: [1] }
const create = (version: number, fields: Record<string, unknown>) => precheckCommand({
  id: 'sale', type: 'order.create', version, payload: { ...base, ...fields },
}, server)
const refused = (message: string) => ({ id: 'sale', status: 'rejected', error: { code: 'invalid_payload', message } })

it('lists order.create 15', () => { expect(SUPPORTED_ORDER_CREATE_VERSIONS).toContain(15) })

it.each([{ cashierCheckId: 'chk_1' }, { cashierCheckId: 'chk_1', cashierRef: 'staff_1' }, {}, { cashierCheckId: 'a'.repeat(255) }])(
  'accepts independent optional cashier fields at v15: %j', fields => { expect(create(15, fields)).toBeUndefined() })

it('refuses cashierCheckId at v14', () => {
  expect(create(14, { cashierCheckId: 'chk_1' })).toEqual(refused('cashierCheckId requires version 15'))
})

it.each([
  ['', 'a non-empty string'], [7, 'a non-empty string'], ['a'.repeat(256), 'at most 255 characters'], ['a\0b', 'no NUL character'],
] as const)('rejects invalid cashierCheckId %j at v15', (cashierCheckId, expected) => {
  expect(create(15, { cashierCheckId })).toEqual(refused(`cashierCheckId: expected ${expected}`))
})

it('checks order.update against its wrapped createVersion', () => {
  const update = (createVersion: number) => precheckCommand({ id: 'sale', type: 'order.update', version: 1,
    payload: { ...base, orderId: 'store_1', createVersion, cashierCheckId: 'chk_1' } }, server)
  expect(update(14)).toEqual(refused('cashierCheckId requires version 15'))
  expect(update(15)).toBeUndefined()
})
