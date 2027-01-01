// @vitest-environment node
import { describe, expect, it } from 'vitest'
import fixture from './__fixtures__/order-create-v3.json'
import { precheckCommand } from './batch'

const versions = Array.from({ length: 17 }, (_, i) => i + 1)
const server = { orderCreate: versions, register: [1], orderUpdate: [1] }
const declared = { ...server, paymentSession: 1 as const }
const otherSession = '019f6d2e-7800-7000-8000-000000000009'
const { display: _display, taxByRate: _taxByRate, sessionId: _sessionId, discountMinor: _discountMinor, ...bare } = fixture.payload
const payments = [{ ...fixture.payload.payments[0], sessionId: otherSession }, ...fixture.payload.payments.slice(1)]

/** The golden sale at 1 (no discounts or figures), 3 (as it is) or 17 (net discounts); its first payment names another session. */
function payloadAt(version: number) {
  if (version === 1) {
    return { ...bare, payments, customer: { email: 'buyer@example.com' }, lines: bare.lines.map(({ discountMinor: _discount, ...line }) => line) }
  }
  return version === 3 ? { ...fixture.payload, payments } : { ...fixture.payload, payments, discountMinor: 206,
    lines: fixture.payload.lines.map((line, i) => ({ ...line, discountMinor: [169, 37][i] })) }
}
const create = (version: number) => ({ ...fixture, version, payload: payloadAt(version) })
const update = (createVersion: number) => {
  const payload = payloadAt(17)
  return { id: 'sale-1', type: 'order.update' as const, version: 1, payload: { ...payload, orderId: 'order-1',
    baseRevision: 'sha256:e9770195141c0459c5c766e9094d71e66766563f967c134c3a5449243749e298', createVersion,
    lines: payload.lines.map((line, i) => ({ ...line, storeLineId: `line-${i}` })),
    payments: payload.payments.map((payment, i) => ({ ...payment, paymentId: `payment-${i}` })) } }
}
const check = (command: unknown, supported: object) => precheckCommand(command as never, supported as never)
const needs17 = (id: string) => ({ id, status: 'rejected',
  error: { code: 'invalid_payload', message: 'payments[0].sessionId requires version 17' } })

describe('precheckCommand and the paymentSession capability', () => {
  it.each([1, 3])('accepts a payment that names another session at order.create %i when the server declares it', (version) => {
    const command = create(version), before = structuredClone(command)
    expect(check(command, declared)).toBeUndefined()
    expect(command).toEqual(before)
  })

  it.each([{}, { paymentSession: undefined }, { paymentSession: true }])('refuses it below 17 when the server declares %j', (flag) => {
    for (const version of [1, 3]) expect(check(create(version), { ...server, ...flag })).toEqual(needs17(fixture.id))
  })

  it.each([server, declared])('accepts it at 17 either way (server %#)', (supported) => {
    expect(check(create(17), supported)).toBeUndefined()
  })

  it.each([server, declared])("leaves an order.update's create part as it was: createVersion 17 names it, a lower one is refused (server %#)", (supported) => {
    expect(check(update(17), supported)).toBeUndefined()
    expect(check(update(4), supported)).toEqual(needs17('sale-1'))
  })

  it('still checks the value of the session it accepts', () => {
    const command = create(3)
    const malformed = { ...command, payload: { ...command.payload, payments: [{ ...payments[0], sessionId: 7 }, ...payments.slice(1)] } }
    expect(check(malformed, declared)).toMatchObject({ status: 'rejected', error: { code: 'invalid_payload' } })
  })
})
