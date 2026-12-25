// @vitest-environment node
import { describe, expect, expectTypeOf, it } from 'vitest'
import type { OrderCreateEnvelope } from '../types'
import { SUPPORTED_ORDER_CREATE_VERSIONS, SUPPORTED_ORDER_REFUND_VERSIONS, SUPPORTED_REGISTER_VERSIONS } from './versions'

// The type check fails tsc when the envelope's version union grows; the runtime check fails when the constant drifts from it.
const ENVELOPE_VERSIONS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17] as const satisfies readonly OrderCreateEnvelope['version'][]

it('lists order.refund versions 1, 2 and 3', () => {
  expect(SUPPORTED_ORDER_REFUND_VERSIONS).toEqual([1, 2, 3])
})

describe('SUPPORTED_ORDER_CREATE_VERSIONS', () => {
  it('lists every order.create version the envelope type allows', () => {
    expectTypeOf<(typeof ENVELOPE_VERSIONS)[number]>().toEqualTypeOf<OrderCreateEnvelope['version']>()
    expect(SUPPORTED_ORDER_CREATE_VERSIONS).toEqual(ENVELOPE_VERSIONS)
  })

  it('lists versions once, in ascending order', () => {
    expect(SUPPORTED_ORDER_CREATE_VERSIONS).toEqual([...new Set(SUPPORTED_ORDER_CREATE_VERSIONS)].sort((a, b) => a - b))
  })
})

describe('SUPPORTED_REGISTER_VERSIONS', () => {
  it("E9 the till supports register versions 1 to 5, 7 and 8 (register-commands.ts)", () => {
    expect(SUPPORTED_REGISTER_VERSIONS).toEqual([1, 2, 3, 4, 5, 7, 8])
  })
})

it('E8 reserves register version 6 for transport', () => {
  expect(SUPPORTED_REGISTER_VERSIONS).toEqual([1, 2, 3, 4, 5, 7, 8])
})
