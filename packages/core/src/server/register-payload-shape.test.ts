// @vitest-environment node
import { expect, it } from 'vitest'
import { registerPayloadErrors } from './register-payload-shape'

const at = '2026-01-01T08:00:00.000Z'
const open = { sessionId: 's', registerId: 'r', openedAt: at, countedFloatMinor: 100 }
const transition = { sessionId: 's', status: 'closed', at, counted: { cash: 50 }, closedBy: 'cashier', approvedBy: 'manager' }
const movement = { movementId: 'm', sessionId: 's', type: 'paid_in', amountMinor: 50, reason: 'float', createdAt: at }
const voidMovement = { movementId: 'v', sessionId: 's', voids: 'm', createdAt: at }
const closure = {
  closureId: 'c', sessionId: 's', registerId: 'r', number: 1, openedAt: at, closedAt: at, softwareVersion: '1.0',
  periodSalesTotalMinor: 50, periodRefundsTotalMinor: 0, perpetualSalesTotalMinor: 50, perpetualRefundsTotalMinor: 0,
  unsyncedCount: 0, unsyncedTotalMinor: 0, tillExpected: { cash: 150 }, counted: { cash: 150 }, orderIds: ['o'], movementIds: ['m'],
}

it('accepts an open with a trimmed device name and a superseded session id', () => {
  expect(registerPayloadErrors('register.session.open', {
    ...open, deviceName: '  Front till  ', supersedes: '01926f3a-7c00-7000-8000-000000000001',
  })).toEqual([])
})

it('rejects a deviceName that is empty after trim', () => {
  expect(registerPayloadErrors('register.session.open', { ...open, deviceName: '   ' }))
    .toEqual(['deviceName: expected a string of 1 to 64 characters after trim'])
})

it('rejects a deviceName of 65 characters', () => {
  expect(registerPayloadErrors('register.session.open', { ...open, deviceName: 'd'.repeat(65) }))
    .toEqual(['deviceName: expected a string of 1 to 64 characters after trim'])
})

it('rejects a numeric deviceName', () => {
  expect(registerPayloadErrors('register.session.open', { ...open, deviceName: 5 }))
    .toEqual(['deviceName: expected a string of 1 to 64 characters after trim'])
})

it('rejects an empty supersedes', () => {
  expect(registerPayloadErrors('register.session.open', { ...open, supersedes: '' }))
    .toEqual(['supersedes: expected a non-empty string of at most 64 characters'])
})

it('rejects a supersedes of 65 characters', () => {
  expect(registerPayloadErrors('register.session.open', { ...open, supersedes: 's'.repeat(65) }))
    .toEqual(['supersedes: expected a non-empty string of at most 64 characters'])
})

it('rejects a null supersedes', () => {
  expect(registerPayloadErrors('register.session.open', { ...open, supersedes: null }))
    .toEqual(['supersedes: expected a non-empty string of at most 64 characters'])
})

it('rejects a deviceName containing a NUL', () => {
  expect(registerPayloadErrors('register.session.open', { ...open, deviceName: 'Front\u0000 till' }))
    .toEqual(['deviceName: expected no NUL character'])
})

it.each<[string, Record<string, unknown>]>([
  ['register.session.open', open],
  ['register.session.transition', transition],
  ['register.movement.record', movement],
  ['register.movement.void', voidMovement],
  ['register.closure.submit', closure],
])('accepts a valid %s payload and unknown top-level keys', (type, payload) => {
  expect(registerPayloadErrors(type, payload)).toEqual([])
  expect(registerPayloadErrors(type, { ...payload, extra: true })).toEqual([])
})

it.each<[string, Record<string, unknown>, string]>([
  ['register.session.open', { ...open, sessionId: undefined }, 'sessionId'],
  ['register.session.open', { ...open, sessionId: '' }, 'sessionId'],
  ['register.session.open', { ...open, registerId: 'r'.repeat(65) }, 'registerId'],
  ['register.session.open', { ...open, openedAt: 'not a date' }, 'openedAt'],
  ['register.session.open', { ...open, countedFloatMinor: -1 }, 'countedFloatMinor'],
  ['register.session.open', { ...open, expectedFloatMinor: 0.5 }, 'expectedFloatMinor'],
  ['register.session.open', { ...open, openingVarianceMinor: Number.MAX_SAFE_INTEGER + 1 }, 'openingVarianceMinor'],
  ['register.session.open', { ...open, openedBy: null }, 'openedBy'],
  ['register.movement.record', { ...movement, amountMinor: 0 }, 'amountMinor'],
  ['register.movement.record', { ...movement, type: 'paid_out', amountMinor: -5 }, 'amountMinor'],
  ['register.movement.record', { ...movement, type: 'no_sale', amountMinor: 5 }, 'amountMinor'],
  ['register.movement.record', { ...movement, type: 'invalid' }, 'type'],
  ['register.movement.record', { ...movement, createdAt: '' }, 'createdAt'],
  ['register.movement.void', { ...voidMovement, voids: 'm'.repeat(65) }, 'voids'],
  ['register.session.transition', { sessionId: 's', status: 'counting', at, counted: {} }, 'counted'],
  ['register.session.transition', { sessionId: 's', status: 'open', at, closedBy: 'cashier' }, 'closedBy'],
  ['register.session.transition', { sessionId: 's', status: 'open', at, approvedBy: 'manager' }, 'approvedBy'],
  ['register.session.transition', { ...transition, at: 'invalid' }, 'at'],
  ['register.session.transition', { ...transition, status: 'invalid' }, 'status'],
  ['register.session.transition', { ...transition, counted: [] }, 'counted'],
  ['register.closure.submit', { ...closure, tillExpected: { cash: 0.5 } }, 'tillExpected'],
  ['register.closure.submit', { ...closure, counted: { '': 1 } }, 'counted'],
  ['register.closure.submit', { ...closure, counted: new Date(at) }, 'counted'],
  ['register.closure.submit', { ...closure, number: 0 }, 'number'],
  ['register.closure.submit', { ...closure, number: 2147483648 }, 'number'],
  ['register.closure.submit', { ...closure, unsyncedCount: 2147483648 }, 'unsyncedCount'],
  ['register.closure.submit', { ...closure, closedAt: 'invalid' }, 'closedAt'],
  ['register.closure.submit', { ...closure, unsyncedTotalMinor: -1 }, 'unsyncedTotalMinor'],
  ['register.closure.submit', { ...closure, orderIds: [''] }, 'orderIds'],
  ['register.closure.submit', { ...closure, movementIds: ['m'.repeat(65)] }, 'movementIds'],
])('rejects %s with invalid %s naming %s', (type, payload, field) => {
  expect(registerPayloadErrors(type as string, payload)).toEqual(expect.arrayContaining([expect.stringContaining(field as string)]))
})

it('accepts positive paid_out amounts, zero no_sale amounts and signed safe integer records', () => {
  expect(registerPayloadErrors('register.movement.record', { ...movement, type: 'paid_out' })).toEqual([])
  expect(registerPayloadErrors('register.movement.record', { ...movement, type: 'no_sale', amountMinor: 0 })).toEqual([])
  expect(registerPayloadErrors('register.session.open', { ...open, expectedFloatMinor: -1, openingVarianceMinor: -1 })).toEqual([])
  expect(registerPayloadErrors('register.closure.submit', { ...closure, tillExpected: { cash: -1 }, counted: {} })).toEqual([])
})

it.each(['paid_in', 'paid_out', 'no_sale'])('rejects blank and 501-character reasons but accepts 500 characters for %s', type => {
  const payload = { ...movement, type, amountMinor: type === 'no_sale' ? 0 : 50 }
  for (const reason of ['   ', 'r'.repeat(501)]) {
    expect(registerPayloadErrors('register.movement.record', { ...payload, reason })).toEqual([expect.stringContaining('reason')])
  }
  expect(registerPayloadErrors('register.movement.record', { ...payload, reason: 'r'.repeat(500) })).toEqual([])
})

it.each<[string, Record<string, unknown>, string]>([
  ['register.movement.record', { ...movement, reason: 'fl\u0000oat' }, 'reason'],
  ['register.movement.record', { ...movement, createdBy: 'a\u0000' }, 'createdBy'],
  ['register.session.open', { ...open, sessionId: 's\u0000' }, 'sessionId'],
  ['register.session.transition', { ...transition, closedBy: '\u0000' }, 'closedBy'],
  ['register.closure.submit', { ...closure, softwareVersion: '1.0\u0000' }, 'softwareVersion'],
  ['register.closure.submit', { ...closure, orderIds: ['o\u0000'] }, 'orderIds[0]'],
  ['register.closure.submit', { ...closure, counted: { 'ca\u0000sh': 150 } }, 'counted."ca\\u0000sh"'], // quoted: no raw NUL
])('refuses a NUL in a %s payload', (type, payload, field) => {
  expect(registerPayloadErrors(type, payload)).toEqual([`${field}: expected no NUL character`])
})

it('accepts the maximum Postgres integer for closure number and unsyncedCount', () => {
  expect(registerPayloadErrors('register.closure.submit', { ...closure, number: 2147483647, unsyncedCount: 2147483647 })).toEqual([])
})

it('limits errors to ten and rejects non-object payloads', () => {
  expect(registerPayloadErrors('register.closure.submit', {})).toHaveLength(10)
  for (const payload of [null, [], 1]) expect(registerPayloadErrors('register.session.open', payload)).toEqual(['payload: expected an object'])
})

it('S-note1: accepts a count note without a version and at version 5', () => {
  const payload = { ...closure, countNote: 'Short by a euro' }
  expect(registerPayloadErrors('register.closure.submit', payload)).toEqual([])
  expect(registerPayloadErrors('register.closure.submit', payload, 5)).toEqual([])
})

it('S-note2: refuses a count note at version 4', () => {
  expect(registerPayloadErrors('register.closure.submit', { ...closure, countNote: 'Short by a euro' }, 4))
    .toEqual(['countNote: expected register version 5 or later'])
})

it('S-note3: checks note content and measures the limit in code points', () => {
  const errors = (countNote: unknown) => registerPayloadErrors('register.closure.submit', { ...closure, countNote }, 5)
  for (const value of [5, '', '  ', 'é'.repeat(1001)]) expect(errors(value)).toEqual([expect.stringMatching(/^countNote: /)])
  expect(errors('a\u0000b')).toEqual(['countNote: expected no NUL character'])
  expect(errors('😀'.repeat(1000))).toEqual([])
})

it('S1: closure.submit accepts a well-formed openingFloat', () => {
  for (const openingFloat of [{ countedMinor: 9950, expectedMinor: 10000, varianceMinor: -50 }, { countedMinor: 0 }]) {
    expect(registerPayloadErrors('register.closure.submit', { ...closure, openingFloat })).toStrictEqual([])
  }
})

it.each<[unknown, string]>([
  [{}, 'openingFloat.countedMinor'],
  [{ countedMinor: -1 }, 'openingFloat.countedMinor'],
  [{ countedMinor: 0.5 }, 'openingFloat.countedMinor'],
  [{ countedMinor: 0, expectedMinor: -1 }, 'openingFloat.expectedMinor'],
  [{ countedMinor: 0, varianceMinor: 0.5 }, 'openingFloat.varianceMinor'],
  [null, 'openingFloat'],
])('S2: closure.submit refuses a malformed openingFloat naming the path', (openingFloat, field) => {
  expect(registerPayloadErrors('register.closure.submit', { ...closure, openingFloat })).toEqual([expect.stringContaining(`${field}: expected `)])
})

it('accepts an opaque approval proof on a closure', () => {
  expect(registerPayloadErrors('register.closure.submit', { ...closure, approval: 'opaque-proof' })).toEqual([])
})

it.each([[''], [null], [1], [{}]])('rejects a malformed approval proof %j', (approval) => {
  expect(registerPayloadErrors('register.closure.submit', { ...closure, approval }))
    .toEqual(['approval: expected a non-empty string'])
})

it('rejects a NUL in an approval proof', () => {
  expect(registerPayloadErrors('register.closure.submit', { ...closure, approval: 'pro\u0000of' }))
    .toEqual(['approval: expected no NUL character'])
})

const held = { clientPaymentId: 'p'.repeat(64), method: 'cash', amountMinor: 50 }
const submit = 'register.closure.submit'
it.each([undefined, 1, 2, 3, 4, 5, 6, 7])('E1 no held list at version %s', version => {
  expect(registerPayloadErrors(submit, closure, version)).toEqual([])
})
it.each([undefined, 7])('E2 empty and populated lists at version %s', version => {
  for (const heldPayments of [[], [held]]) expect(registerPayloadErrors(submit, { ...closure, heldPayments }, version)).toEqual([])
})
it.each([1, 2, 3, 4, 5, 6])('E3 refuses heldPayments at version %i', version => {
  expect(registerPayloadErrors(submit, { ...closure, heldPayments: [] }, version)).toContain('heldPayments: expected register version 7 or later')
})
it('E4 rejects malformed held payments and duplicate ids', () => {
  for (const heldPayments of [null, {}, [null], ['p'], [held, { ...held, amountMinor: 12 }], [{ ...held, method: '' }],
    ...['', 'a\0b', 'p'.repeat(65), 42].map(clientPaymentId => [{ ...held, clientPaymentId }]),
    ...[0, -1, 1.5, '5', 2 ** 53].map(amountMinor => [{ ...held, amountMinor }])]) {
    expect(registerPayloadErrors(submit, { ...closure, heldPayments }, 7).join(' '), JSON.stringify(heldPayments)).toContain('heldPayments')
  }
})

it.each([undefined, 1, 2, 3, 4, 5, 6, 7])('E1 refundIds may be absent at version %s', version => {
  expect(registerPayloadErrors(submit, closure, version)).toEqual([])
})
it.each([undefined, 7])('E2 accepts empty and populated refundIds at version %s', version => {
  for (const refundIds of [[], ['r', 'x'.repeat(64)]]) expect(registerPayloadErrors(submit, { ...closure, refundIds }, version)).toEqual([])
})
it.each([1, 2, 3, 4, 5, 6])('E3 refuses refundIds at version %i', version => {
  expect(registerPayloadErrors(submit, { ...closure, refundIds: [] }, version)).toContain('refundIds: expected register version 7 or later')
})
it('E4 rejects malformed refundIds including 65 characters', () => {
  for (const refundIds of [null, 'r', [''], ['x'.repeat(65)], ['r', 5], ['a\0b']]) {
    expect(registerPayloadErrors(submit, { ...closure, refundIds }, 7).join(' '), JSON.stringify(refundIds)).toContain('refundIds')
  }
})

it('C9 checks omitted ids and late payment lines at register version 8', () => {
  const errors = (fields: object, version = 8) => registerPayloadErrors('register.closure.submit', { ...closure, ...fields }, version)
  const leftOut = { orderIds: ['o'], paymentIds: ['p'] }
  const line = { clientOrderId: 'o', clientPaymentId: 'p', sessionId: 'previous', state: 'captured', amountMinor: 10 }
  const rate = { ratePpm: 200000, code: 'tax', netMinor: -10, taxMinor: -2 }
  const counted = { ...line, amountMinor: 0, saleCount: -1, taxRates: [rate] }
  expect(errors({})).toEqual([])
  expect(errors({ leftOut, latePayments: [counted] })).toEqual([])
  expect(errors({ latePayments: [{ ...counted, taxRates: [] }] })).toEqual([])
  expect(errors({ leftOut }, 7)).toEqual(['leftOut: expected register version 8 or later'])
  expect(errors({ latePayments: [line] }, 7)).toEqual(['latePayments: expected register version 8 or later'])
  for (const bad of [null, [], { orderIds: [] }, { paymentIds: [] }]) expect(errors({ leftOut: bad })).not.toEqual([])
  for (const key of ['orderIds', 'paymentIds']) {
    for (const list of [1, [1], ['a', 'a'], ['a'.repeat(65)], [''], ['a\0']]) {
      expect(errors({ leftOut: { ...leftOut, [key]: list } })).toContainEqual(expect.stringContaining('leftOut.' + key))
    }
  }
  for (const bad of [{ state: 'other' }, { amountMinor: 1.5 }, { saleCount: 1 }, { taxRates: [] }, { ...counted, saleCount: 2 },
    { amountMinor: 0 }, { clientOrderId: '' }, { clientPaymentId: 'p\0' }, { sessionId: 's'.repeat(65) }]) {
    expect(errors({ latePayments: [{ ...line, ...bad }] })).toContainEqual(expect.stringContaining('latePayments[0].'))
  }
  for (const bad of [{ netMinor: '10' }, { taxMinor: 1.5 }, { code: '' }, { code: 'a\0' }, { ratePpm: -1 }]) {
    expect(errors({ latePayments: [{ ...counted, taxRates: [{ ...rate, ...bad }] }] }))
      .toContainEqual(expect.stringContaining('latePayments[0].taxRates[0].'))
  }
  for (const bad of [{}, [null], [[]], [line, counted], [{ ...counted, taxRates: [null] }]]) {
    expect(errors({ latePayments: bad })).toContainEqual(expect.stringContaining('latePayments'))
  }
})
