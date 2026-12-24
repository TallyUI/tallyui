// @vitest-environment node
import { expect, it } from 'vitest'
import { canonicalJson, commandFingerprint } from '@tallyui/core/server'
import orderCreateV3Fixture from './__fixtures__/order-create-v3.json'
import vectors from './__fixtures__/fingerprint-vectors.json'

it("pins case 1's envelope to the order-create-v3 fixture, so a fixture change can't leave the vector behind", () => {
  const { type, version, payload } = orderCreateV3Fixture
  expect(vectors[0].envelope).toEqual({ type, version, payload })
})

it('includes the cashier check id in the command fingerprint', () => {
  const sale = { ...orderCreateV3Fixture, version: 15 }
  const fingerprint = (cashierCheckId: string) => commandFingerprint({ ...sale, payload: { ...sale.payload, cashierCheckId } })
  expect(fingerprint('chk_1')).not.toBe(fingerprint('chk_2'))
  expect(fingerprint('chk_1')).not.toBe(commandFingerprint(sale))
  expect(fingerprint('chk_1')).toBe(fingerprint('chk_1'))
})

const envelopes = [
  vectors[0].envelope,
  { type: 'order.create', version: 1, payload: { z: 1, a: { d: [3, 1, 2], c: 'x' }, b: undefined, m: null } },
  { type: 'register.movement.record', version: 1, payload: { items: [1, undefined, 'é', -0.5], reason: 'café "quoted"' } },
  { type: orderCreateV3Fixture.type, version: 16, payload: { ...orderCreateV3Fixture.payload,
    lines: [{ ...orderCreateV3Fixture.payload.lines[0], quantity: 1.5 }, { ...orderCreateV3Fixture.payload.lines[1], quantity: 0.000001 }] } },
  { type: orderCreateV3Fixture.type, version: 17, payload: { ...orderCreateV3Fixture.payload,
    payments: [{ ...orderCreateV3Fixture.payload.payments[0], sessionId: 's-1' }] } },
]

it('pins the payment session vector to the fixture with only version and payment session changed', () => {
  expect(vectors[4].envelope).toEqual(envelopes[4])
})

it('pins the fractional vector envelope to the fixture with only version and quantities changed', () => {
  expect(vectors[3].envelope).toEqual(envelopes[3])
})

vectors.forEach(({ name, canonical, fingerprint }, index) => {
  it(`pins the canonical bytes and SHA-256 for ${name}`, () => {
    const envelope = envelopes[index]
    expect(canonicalJson(envelope)).toBe(canonical)
    expect(commandFingerprint(envelope)).toBe(fingerprint)
  })
})
