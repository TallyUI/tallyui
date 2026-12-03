// @vitest-environment node
import { describe, expect, it } from 'vitest'
import type { OrderCreateLine, OrderCreatePayload } from '../types'
import { precheckCommand } from './batch'
import { SUPPORTED_ORDER_CREATE_VERSIONS } from './versions'

const customLine = (custom: Record<string, unknown> = {}, clientLineId = 'line_1') => ({
  clientLineId, title: 'Gift wrap', quantity: 1, unitPriceMinor: 1000,
  custom: { name: 'Gift wrap', taxStatus: 'taxable', ...custom },
}) as OrderCreateLine
const catalogueLine: OrderCreateLine = { clientLineId: 'line_0', variantId: 'variant_1', title: 'Coffee', quantity: 1, unitPriceMinor: 1000 }
const base: OrderCreatePayload = {
  clientOrderId: 'order_1', createdAt: '2026-12-03T10:00:00Z', currency: 'EUR', pricesIncludeTax: true,
  lines: [customLine()],
  subtotalMinor: 1000, taxMinor: 0, totalMinor: 1000,
  payments: [{ clientPaymentId: 'payment_1', method: 'cash', amountMinor: 1000 }],
}
const withLines = (...lines: OrderCreateLine[]): OrderCreatePayload => ({ ...base, lines,
  subtotalMinor: 1000 * lines.length, totalMinor: 1000 * lines.length,
  payments: [{ clientPaymentId: 'payment_1', method: 'cash', amountMinor: 1000 * lines.length }] })
const virtual = withLines(customLine({ virtual: true }))
const downloadable = withLines(customLine({ downloadable: true }))
const both = withLines(customLine({ virtual: true, downloadable: true }))
const server = { orderCreate: [...SUPPORTED_ORDER_CREATE_VERSIONS], register: [1], orderUpdate: [1] }
const create = (version: number, body: OrderCreatePayload) => ({ id: 'sale-14', type: 'order.create' as const, version, payload: body })
const update = (createVersion: number, body: OrderCreatePayload) => ({ id: 'sale-14', type: 'order.update' as const, version: 1, payload: { ...body,
  orderId: '4711', baseRevision: 'sha256:e9770195141c0459c5c766e9094d71e66766563f967c134c3a5449243749e298', createVersion,
  lines: body.lines.map(line => ({ ...line, storeLineId: '31' })) } })
const refused = (message: string) => ({ id: 'sale-14', status: 'rejected', error: { code: 'invalid_payload', message } })
const version = (field: 'virtual' | 'downloadable', index = 0) => `lines[${index}].custom.${field} requires version 14`

describe('order.create version 14: a custom line\'s virtual and downloadable facts (ADR-099)', () => {
  it('R1 lists 14', () => { expect(SUPPORTED_ORDER_CREATE_VERSIONS).toContain(14) })

  it.each([
    ['A virtual at 13', 13, virtual, version('virtual')],
    ['B downloadable at 13', 13, downloadable, version('downloadable')],
    ['C both at 13, one joined message', 13, both, `${version('virtual')}; ${version('downloadable')}`],
    ['D both at 14', 14, both, undefined],
    ['E virtual false at 14', 14, withLines(customLine({ virtual: false })), 'lines[0].custom.virtual: expected true'],
    ['F virtual "yes" at 14', 14, withLines(customLine({ virtual: 'yes' })), 'lines[0].custom.virtual: expected true'],
    ['G downloadable false at 14', 14, withLines(customLine({ downloadable: false })), 'lines[0].custom.downloadable: expected true'],
    ['H line order, then key order, at 12', 12,
      withLines(catalogueLine, customLine({ downloadable: true }, 'line_1'), customLine({ downloadable: true, virtual: true }, 'line_2')),
      `${version('downloadable', 1)}; ${version('virtual', 2)}; ${version('downloadable', 2)}`],
    ['I no fact at 13', 13, base, undefined],
    ['J no fact at 14', 14, base, undefined],
  ] as const)('R1 row %s', (_row, wireVersion, body, message) => {
    expect(precheckCommand(create(wireVersion, body), server)).toEqual(message === undefined ? undefined : refused(message))
  })

  it('R2 order.update refuses a fact in its create payload at createVersion 13 and accepts it at 14 (d8)', () => {
    expect(precheckCommand(update(13, virtual), server)).toEqual(refused(version('virtual')))
    expect(precheckCommand(update(14, virtual), server)).toBeUndefined()
    expect(precheckCommand(update(14, both), server)).toBeUndefined()
  })

  it('R3 a taxExemptReason and a fact at 12 give the 13 row\'s message, first in the ladder', () => {
    const supported = { ...server, taxExempt: true, taxExemptReason: 'optional' as const }
    const body = { ...virtual, taxExempt: true as const, taxExemptReason: { text: 'Charity, form ST-5 on file' } }
    expect(precheckCommand(create(12, body), supported)).toEqual(refused('taxExemptReason requires version 13'))
    expect(precheckCommand(create(13, body), supported)).toEqual(refused(version('virtual')))
    expect(precheckCommand(create(14, body), supported)).toBeUndefined()
  })
})
