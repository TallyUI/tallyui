// @vitest-environment node
// ADR-107: a server whose connector does not declare `paymentWithoutSession: 1` refuses a payment carrying `noSession`,
// at every order.create version and on an order.update's create part, and never strips the field.
import { describe, expect, it } from 'vitest'
import fixture from './__fixtures__/order-create-v3.json'
import { precheckCommand } from './batch'

type Mark = Record<string, unknown>
const versions = Array.from({ length: 17 }, (_, i) => i + 1)
const server = { orderCreate: versions, register: [1], orderUpdate: [1] }
const declared = { ...server, paymentWithoutSession: 1 as const }
const otherSession = '019f6d2e-7800-7000-8000-000000000009'
const { display: _display, taxByRate: _taxByRate, sessionId: _sessionId, discountMinor: _discountMinor, ...bare } = fixture.payload
const [cash] = fixture.payload.payments

/** The golden sale at 1 (no discounts or figures), 3 (as it is) or 17 (net discounts), paid 30.00 in cash and 2.56 by card. */
function payloadAt(version: number, first: Mark = {}, second: Mark = {}) {
  const payments = [{ ...cash, amountMinor: 3000, changeMinor: 1000, ...first },
    { clientPaymentId: 'payment_card', method: 'external', amountMinor: 256, ...second }]
  if (version === 1) {
    return { ...bare, payments, customer: { email: 'buyer@example.com' }, lines: bare.lines.map(({ discountMinor: _discount, ...line }) => line) }
  }
  return version === 3 ? { ...fixture.payload, payments } : { ...fixture.payload, payments, discountMinor: 206,
    lines: fixture.payload.lines.map((line, i) => ({ ...line, discountMinor: [169, 37][i] })) }
}
const create = (version: number, first?: Mark, second?: Mark) => ({ ...fixture, version, payload: payloadAt(version, first, second) })
const update = (first?: Mark, second?: Mark) => {
  const payload = payloadAt(17, first, second)
  return { id: 'sale-1', type: 'order.update' as const, version: 1, payload: { ...payload, orderId: 'order-1',
    baseRevision: 'sha256:e9770195141c0459c5c766e9094d71e66766563f967c134c3a5449243749e298', createVersion: 17,
    lines: payload.lines.map((line, i) => ({ ...line, storeLineId: `line-${i}` })),
    payments: payload.payments.map((payment, i) => ({ ...payment, paymentId: `payment-${i}` })) } }
}
const check = (command: unknown, supported: object) => precheckCommand(command as never, supported as never)
/** Row 2's answer: the capability the store lacks is named in `data`, which the till reads. */
const undeclared = (id: string, index = 0) => ({ id, status: 'rejected', error: { code: 'invalid_payload',
  message: `payments[${index}].noSession requires the paymentWithoutSession capability, which this server does not declare`,
  data: { paymentWithoutSession: 1 } } })
/** Rows 4 and 5: a malformed field, not a missing capability, so no `data`. */
function expectMalformed(result: ReturnType<typeof check>, expected: string) {
  expect(result).toMatchObject({ status: 'rejected', error: { code: 'invalid_payload', message: `payments[0].noSession: expected ${expected}` } })
  expect(result!.error).not.toHaveProperty('data')
}
const notTrue = [false, null, 1, 'true']
const withoutIt: Mark[] = [{}, { paymentWithoutSession: false }]

describe('ADR-107: precheckCommand and the paymentWithoutSession capability', () => {
  it.each([server, declared])('NS1 passes a sale without noSession as today (server %#)', (supported) => {
    for (const version of [1, 3, 17]) expect(check(create(version), supported)).toBeUndefined()
    expect(check(update(), supported)).toBeUndefined()
  })

  it.each(withoutIt)('NS2 refuses noSession when the server declares %j, names the capability and keeps the field', (flag) => {
    const command = create(17, { noSession: true }), before = structuredClone(command)
    expect(check(command, { ...server, ...flag })).toEqual(undeclared(fixture.id))
    expect(command).toEqual(before)
    expect(check(create(17, {}, { noSession: true }), { ...server, ...flag })).toEqual(undeclared(fixture.id, 1))
  })

  it('NS2 answers payments it cannot read as a malformed payload, without throwing', () => {
    for (const payments of [null, 'x', {}, [null]]) {
      const result = check({ ...fixture, payload: { ...fixture.payload, payments } }, server)
      expect(result).toMatchObject({ status: 'rejected', error: { code: 'invalid_payload' } })
      expect(result!.error).not.toHaveProperty('data')
    }
  })

  it('NS3 passes noSession when the server declares it', () => {
    expect(check(create(17, { noSession: true }), declared)).toBeUndefined()
  })

  it.each(notTrue)('NS4 refuses noSession %j, without data', (noSession) => {
    expectMalformed(check(create(17, { noSession }), declared), 'true when present')
  })

  it('NS5 refuses noSession beside a sessionId on the same payment, without data', () => {
    expect(check(create(17, { sessionId: otherSession }), declared)).toBeUndefined()
    expectMalformed(check(create(17, { noSession: true, sessionId: otherSession }), declared), 'absent on a payment with a sessionId')
  })

  it('NS6 passes noSession on one payment beside a sessionId on another', () => {
    expect(check(create(17, { noSession: true }, { sessionId: otherSession }), declared)).toBeUndefined()
  })

  describe('NS7 on an order.update\'s create part', () => {
    it.each(withoutIt)('refuses it when the server declares %j, keeping the field', (flag) => {
      const command = update({ noSession: true }), before = structuredClone(command)
      expect(check(command, { ...server, ...flag })).toEqual(undeclared('sale-1'))
      expect(command).toEqual(before)
    })
    it('passes it when the server declares it', () => expect(check(update({ noSession: true }), declared)).toBeUndefined())
    it.each(notTrue)('refuses %j, without data', (noSession) => expectMalformed(check(update({ noSession }), declared), 'true when present'))
    it('refuses it beside a sessionId, without data', () =>
      expectMalformed(check(update({ noSession: true, sessionId: otherSession }), declared), 'absent on a payment with a sessionId'))
  })

  it('NS20 answers unsupported_version first, so that the till can send the sale at a lower version', () => {
    expect(check(create(18, { noSession: true }), server)).toMatchObject({ status: 'rejected', error: { code: 'unsupported_version' } })
  })

  it.each([1, 3])('NS8 has no version gate: order.create %i is refused undeclared and passes declared', (version) => {
    for (const flag of withoutIt) expect(check(create(version, { noSession: true }), { ...server, ...flag })).toEqual(undeclared(fixture.id))
    expect(check(create(version, { noSession: true }), declared)).toBeUndefined()
  })
})
