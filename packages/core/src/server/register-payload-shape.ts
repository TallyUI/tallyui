import { COUNT_NOTE_MAX_CODE_POINTS } from './count-note'
import { isPlainObject, shapeErrors } from './shape-errors'

/** Shape errors before a register command claims a ledger row. Unknown top-level keys are allowed. With `version`, a field newer than that version is refused. */
export function registerPayloadErrors(type: string, payload: unknown, version?: number): string[] {
  const { errors, check, noNul } = shapeErrors()
  if (!isPlainObject(payload)) return ['payload: expected an object']
  const string = (field: string, optional = false) => {
    const value = payload[field]
    if (optional && value === undefined) return
    check(typeof value === 'string' && (optional || value.length > 0), field, optional ? 'a string' : 'a non-empty string')
    if (typeof value === 'string' && (field.endsWith('Id') || field === 'voids')) check(value.length <= 64, field, 'at most 64 characters')
    if (typeof value === 'string' && ['openedAt', 'at', 'createdAt', 'closedAt'].includes(field)) {
      check(!Number.isNaN(Date.parse(value)), field, 'a valid date')
    }
    noNul(value, field)
  }
  const integer = (field: string, min = -Infinity) =>
    check(Number.isSafeInteger(payload[field]) && (payload[field] as number) >= min, field, `a safe integer >= ${min}`)
  const record = (field: string) => {
    const value = payload[field]
    check(isPlainObject(value), field, 'a record of integers')
    if (isPlainObject(value)) for (const [key, amount] of Object.entries(value)) {
      check(key.length > 0 && Number.isSafeInteger(amount), `${field}.${key}`, 'a non-empty key with a safe integer')
      noNul(key, `${field}.${JSON.stringify(key)}`) // quoted, so the NUL is never echoed raw
    }
  }
  string('sessionId')
  switch (type) {
    case 'register.session.open':
      for (const field of ['registerId', 'openedAt']) string(field)
      for (const field of ['storeKey', 'businessDay', 'openedBy']) string(field, true)
      if (payload.deviceName !== undefined) {
        check(typeof payload.deviceName === 'string' && payload.deviceName.trim().length >= 1 && payload.deviceName.trim().length <= 64,
          'deviceName', 'a string of 1 to 64 characters after trim')
        noNul(payload.deviceName, 'deviceName')
      }
      if (payload.supersedes !== undefined) {
        check(typeof payload.supersedes === 'string' && payload.supersedes.length > 0 && payload.supersedes.length <= 64,
          'supersedes', 'a non-empty string of at most 64 characters')
        noNul(payload.supersedes, 'supersedes')
      }
      integer('countedFloatMinor', 0)
      for (const field of ['expectedFloatMinor', 'openingVarianceMinor']) if (payload[field] !== undefined) integer(field)
      break
    case 'register.session.transition':
      string('at')
      check(['open', 'counting', 'closed'].includes(payload.status as string), 'status', 'open, counting or closed')
      for (const field of ['counted', 'closedBy', 'approvedBy']) if (payload[field] !== undefined) {
        check(payload.status === 'closed', field, 'a closing transition')
        if (field === 'counted') record(field)
        else string(field, true)
      }
      break
    case 'register.movement.record':
    case 'register.movement.void':
      for (const field of ['movementId', 'createdAt']) string(field)
      string('createdBy', true)
      if (type === 'register.movement.void') string('voids')
      else {
        check(typeof payload.reason === 'string' && payload.reason.trim().length > 0 && payload.reason.length <= 500,
          'reason', 'a non-empty string after trim of at most 500 characters')
        noNul(payload.reason, 'reason')
        check(['paid_in', 'paid_out', 'no_sale'].includes(payload.type as string), 'type', 'paid_in, paid_out or no_sale')
        integer('amountMinor', payload.type === 'no_sale' ? 0 : 1)
        if (payload.type === 'no_sale') check(payload.amountMinor === 0, 'amountMinor', '0 for no_sale')
      }
      break
    case 'register.closure.submit':
      for (const field of ['closureId', 'registerId', 'openedAt', 'closedAt', 'softwareVersion']) string(field)
      for (const field of ['businessDay', 'closedBy', 'approvedBy']) string(field, true)
      if (payload.approval !== undefined) {
        check(typeof payload.approval === 'string' && payload.approval.length > 0, 'approval', 'a non-empty string')
        noNul(payload.approval, 'approval')
      }
      integer('number', 1)
      for (const field of ['periodSalesTotalMinor', 'periodRefundsTotalMinor', 'perpetualSalesTotalMinor',
        'perpetualRefundsTotalMinor', 'unsyncedCount', 'unsyncedTotalMinor']) integer(field, 0)
      for (const field of ['number', 'unsyncedCount'])
        check((payload[field] as number) <= 2147483647, field, 'at most 2147483647')
      for (const field of ['tillExpected', 'counted']) record(field)
      if (payload.openingFloat !== undefined) {
        const float = payload.openingFloat
        check(isPlainObject(float), 'openingFloat', 'an object')
        if (isPlainObject(float)) {
          const { countedMinor, expectedMinor, varianceMinor } = float
          check(Number.isSafeInteger(countedMinor) && (countedMinor as number) >= 0, 'openingFloat.countedMinor', 'a safe integer >= 0')
          if (expectedMinor !== undefined) check(Number.isSafeInteger(expectedMinor) && (expectedMinor as number) >= 0, 'openingFloat.expectedMinor', 'a safe integer >= 0')
          if (varianceMinor !== undefined) check(Number.isSafeInteger(varianceMinor), 'openingFloat.varianceMinor', 'a safe integer')
        }
      }
      if (payload.countNote !== undefined) {
        check(version === undefined || version >= 5, 'countNote', 'register version 5 or later')
        const note = payload.countNote
        check(typeof note === 'string' && note.trim().length > 0 && Array.from(note).length <= COUNT_NOTE_MAX_CODE_POINTS,
          'countNote', `a non-blank string of at most ${COUNT_NOTE_MAX_CODE_POINTS} code points`)
        noNul(note, 'countNote')
      }
      if (payload.heldPayments !== undefined) {
        check(version === undefined || version >= 7, 'heldPayments', 'register version 7 or later')
        check(Array.isArray(payload.heldPayments), 'heldPayments', 'an array')
        const ids = new Set<string>()
        if (Array.isArray(payload.heldPayments)) payload.heldPayments.forEach((row, index) => {
          const field = 'heldPayments[' + index + ']'
          if (!isPlainObject(row)) return check(false, field, 'an object')
          const { clientPaymentId, method, amountMinor } = row
          check(typeof clientPaymentId === 'string' && clientPaymentId.length > 0 && clientPaymentId.length <= 64 && !ids.has(clientPaymentId),
            field + '.clientPaymentId', 'a unique non-empty string of at most 64 characters')
          noNul(clientPaymentId, field + '.clientPaymentId')
          if (typeof clientPaymentId === 'string') ids.add(clientPaymentId)
          check(typeof method === 'string' && method.length > 0, field + '.method', 'a non-empty string')
          check(Number.isSafeInteger(amountMinor) && (amountMinor as number) > 0, field + '.amountMinor', 'a positive safe integer')
        })
      }
      if (payload.leftOut !== undefined) {
        check(version === undefined || version >= 8, 'leftOut', 'register version 8 or later')
        if (!isPlainObject(payload.leftOut)) check(false, 'leftOut', 'an object')
        else for (const key of ['orderIds', 'paymentIds']) {
          const field = 'leftOut.' + key, list = payload.leftOut[key]
          check(Array.isArray(list), field, 'an array of ids')
          const ids = new Set<string>()
          if (Array.isArray(list)) for (const [index, id] of list.entries()) {
            check(typeof id === 'string' && id.length > 0 && id.length <= 64 && !ids.has(id),
              `${field}[${index}]`, 'a unique non-empty string of at most 64 characters')
            noNul(id, `${field}[${index}]`)
            ids.add(id)
          }
        }
      }
      if (payload.latePayments !== undefined) {
        check(version === undefined || version >= 8, 'latePayments', 'register version 8 or later')
        check(Array.isArray(payload.latePayments), 'latePayments', 'an array')
        const ids = new Set<string>()
        if (Array.isArray(payload.latePayments)) for (const [index, row] of payload.latePayments.entries()) {
          const field = `latePayments[${index}]`
          if (!isPlainObject(row)) { check(false, field, 'an object'); continue }
          for (const key of ['clientOrderId', 'clientPaymentId', 'sessionId']) {
            const id = row[key]
            check(typeof id === 'string' && id.length > 0 && id.length <= 64, field + '.' + key, 'a non-empty string of at most 64 characters')
            noNul(id, field + '.' + key)
            if (key === 'clientPaymentId' && typeof id === 'string') {
              check(!ids.has(id), field + '.' + key, 'a unique id')
              ids.add(id)
            }
          }
          const { state, amountMinor, saleCount, taxRates } = row
          check(state === 'captured' || state === 'failed', field + '.state', 'captured or failed')
          check(Number.isSafeInteger(amountMinor) && (amountMinor !== 0 || saleCount !== undefined),
            field + '.amountMinor', 'a safe integer, non-zero without saleCount')
          if (saleCount === undefined && taxRates === undefined) continue
          check(saleCount === 1 || saleCount === -1, field + '.saleCount', '1 or -1')
          check(Array.isArray(taxRates), field + '.taxRates', 'an array')
          if (Array.isArray(taxRates)) for (const [i, tax] of taxRates.entries()) {
            const rate = `${field}.taxRates[${i}]`
            if (!isPlainObject(tax)) { check(false, rate, 'an object'); continue }
            check(Number.isSafeInteger(tax.ratePpm) && (tax.ratePpm as number) >= 0, rate + '.ratePpm', 'a non-negative safe integer')
            if (tax.code !== undefined) {
              check(typeof tax.code === 'string' && tax.code.length > 0, rate + '.code', 'a non-empty string')
              noNul(tax.code, rate + '.code')
            }
            for (const key of ['netMinor', 'taxMinor']) check(Number.isSafeInteger(tax[key]), rate + '.' + key, 'a safe integer')
          }
        }
      }
      for (const field of ['orderIds', 'movementIds', 'refundIds']) {
        const value = payload[field]
        if (field === 'refundIds') {
          if (value === undefined) continue
          check(version === undefined || version >= 7, field, 'register version 7 or later')
        }
        check(Array.isArray(value), field, 'an array of ids')
        if (Array.isArray(value)) value.forEach((id, index) => {
          check(typeof id === 'string' && id.length > 0 && id.length <= 64, `${field}[${index}]`, 'a non-empty string of at most 64 characters')
          noNul(id, `${field}[${index}]`)
        })
      }
      break
    default:
      check(false, 'type', 'a register command type')
  }
  return errors
}
