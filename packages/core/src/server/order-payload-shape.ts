import { ORDER_CUSTOM_LINE_SKU_MAX, ORDER_LINE_SKU_MAX, ORDER_META_KEY_MAX, ORDER_META_MAX, ORDER_NAME_MAX, ORDER_NOTE_MAX, ORDER_TAX_EXEMPT_CERTIFICATE_MAX, ORDER_TAX_EXEMPT_REASON_MAX, ORDER_TAX_ID_TYPE_MAX, ORDER_TAX_ID_VALUE_MAX, ORDER_TAX_IDS_MAX } from '../commands'
import { isWireQuantity } from '../quantity'

/** Shape errors of an order.create payload, e.g. ['lines: expected a non-empty array',
 * 'payments[0].method: expected a string']; [] when the shape is valid, at most ten. Checks
 * presence, types, the `customerId` (64) and `sessionId` (36) bounds, and U+0000 in any string;
 * numbers are finite numbers. A fractional line quantity must be a wire quantity (isWireQuantity, ADR-091);
 * whole-number ranges are still the planner's job. A plugin runs it before its
 * replay lookup; every other length bound is payloadBoundErrors', after that lookup. The NUL check
 * runs last, so the earlier checks' errors keep their order. */
export function payloadShapeErrors(payload: unknown): string[] {
  const errors: string[] = []
  const object = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value)
  const check = (valid: boolean, path: string, expected: string) => {
    if (!valid && errors.length < 10) errors.push(`${path}: expected ${expected}`)
  }
  const number = (value: unknown, path: string) =>
    check(typeof value === 'number' && Number.isFinite(value), path, 'a finite number')
  // Discounts (ADR-062) are checked here, values included, when present.
  const discount = (value: unknown, path: string): bigint => {
    const valid = value === undefined || (Number.isSafeInteger(value) && (value as number) > 0)
    check(valid, path, 'a positive safe integer')
    return valid && value !== undefined ? BigInt(value as number) : 0n
  }
  if (!object(payload)) return ['payload: expected an object']
  check(typeof payload.clientOrderId === 'string' && payload.clientOrderId.length > 0, 'clientOrderId', 'a non-empty string')
  for (const field of ['createdAt', 'currency']) check(typeof payload[field] === 'string', field, 'a string')
  check(typeof payload.pricesIncludeTax === 'boolean', 'pricesIncludeTax', 'a boolean')
  for (const field of ['lines', 'payments']) {
    const items = payload[field]
    const isLines = field === 'lines'
    check(Array.isArray(items) && (!isLines || items.length > 0), field, isLines ? 'a non-empty array' : 'an array')
    if (!Array.isArray(items)) continue
    for (const [index, item] of items.entries()) {
      if (errors.length === 10) break
      const path = `${field}[${index}]`
      check(object(item), path, 'an object')
      if (!object(item)) continue
      for (const key of isLines ? ['clientLineId', 'variantId'] : ['clientPaymentId', 'method']) {
        if (key === 'variantId' && item.custom !== undefined && item.variantId === undefined) continue
        check(typeof item[key] === 'string', `${path}.${key}`, 'a string')
      }
      const optionalString = isLines ? 'title' : 'reference'
      if (item[optionalString] !== undefined) {
        check(typeof item[optionalString] === 'string', `${path}.${optionalString}`, 'a string')
      }
      if (!isLines && item.methodId !== undefined) {
        check(typeof item.methodId === 'string' && item.methodId.length > 0, `${path}.methodId`, 'a non-empty string')
      }
      if (!isLines && item.sessionId !== undefined) {
        check(typeof item.sessionId === 'string' && item.sessionId.length > 0 && item.sessionId.length <= 36,
          `${path}.sessionId`, 'a string of at most 36 characters')
      }
      if (!isLines && item.noSession !== undefined) {
        check(item.noSession === true, `${path}.noSession`, 'true when present')
        check(item.sessionId === undefined, `${path}.noSession`, 'absent on a payment with a sessionId')
      }
      if (isLines && item.taxInclusive !== undefined) {
        check(typeof item.taxInclusive === 'boolean', `${path}.taxInclusive`, 'a boolean')
      }
      if (isLines) {
        const { quantity } = item
        number(quantity, `${path}.quantity`)
        if (typeof quantity === 'number' && Number.isFinite(quantity) && !Number.isInteger(quantity)) {
          check(isWireQuantity(quantity), `${path}.quantity`, 'a positive number of at most six decimal places below 2^33')
        }
        number(item.unitPriceMinor, `${path}.unitPriceMinor`)
      } else number(item.amountMinor, `${path}.amountMinor`)
      if (!isLines) {
        for (const key of ['tenderedMinor', 'changeMinor']) {
          if (item[key] !== undefined) number(item[key], `${path}.${key}`)
        }
      }
    }
  }
  for (const field of ['subtotalMinor', 'taxMinor', 'totalMinor']) number(payload[field], field)
  const lineDiscounts = (Array.isArray(payload.lines) ? payload.lines : [])
    .reduce((sum: bigint, line, index) => sum + (object(line) ? discount(line.discountMinor, `lines[${index}].discountMinor`) : 0n), 0n)
  const orderDiscount = discount(payload.discountMinor, 'discountMinor')
  if (errors.length === 0) check(orderDiscount === lineDiscounts, 'discountMinor', 'the sum of lines[].discountMinor')
  // ADR-094: signed cash roundings, at any version, at most 16 entries.
  if (payload.cashRoundings !== undefined) {
    const entries = payload.cashRoundings
    check(Array.isArray(entries) && entries.length <= 16, 'cashRoundings', 'an array of at most 16 entries')
    if (Array.isArray(entries) && entries.length <= 16) for (const [index, entry] of entries.entries()) {
      const path = `cashRoundings[${index}]`
      check(object(entry), path, 'an object')
      if (!object(entry)) continue
      check(typeof entry.paymentId === 'string' && entry.paymentId.length > 0, `${path}.paymentId`, 'a non-empty string')
      check(Number.isSafeInteger(entry.minor), `${path}.minor`, 'a safe integer')
    }
  }
  if (payload.taxExempt !== undefined) check(payload.taxExempt === true, 'taxExempt', 'true when present')
  if (payload.taxExempt === true) {
    const expected = '0 on a tax-exempt order'
    if (payload.taxMinor !== undefined) check(payload.taxMinor === 0, 'taxMinor', expected)
    for (const field of ['fees', 'shipping', 'taxByRate']) {
      const rows = payload[field]
      if (Array.isArray(rows)) rows.forEach((row, index) => {
        if (object(row) && row.taxMinor !== undefined) check(row.taxMinor === 0, `${field}[${index}].taxMinor`, expected)
      })
    }
    if (object(payload.display) && payload.display.taxMinor !== undefined) check(payload.display.taxMinor === 0, 'display.taxMinor', expected)
    if (Array.isArray(payload.coupons)) payload.coupons.forEach((coupon, index) => {
      if (!object(coupon)) return
      const path = `coupons[${index}]`
      if (coupon.discountTaxMinor !== undefined) check(coupon.discountTaxMinor === 0, `${path}.discountTaxMinor`, expected)
      if (Array.isArray(coupon.lines)) coupon.lines.forEach((line, lineIndex) => {
        if (object(line) && line.discountTaxMinor !== undefined) check(line.discountTaxMinor === 0, `${path}.lines[${lineIndex}].discountTaxMinor`, expected)
      })
    })
  }
  const reason = payload.taxExemptReason
  if (reason !== undefined) {
    check(payload.taxExempt === true, 'taxExemptReason', 'present only on a tax-exempt order')
    check(object(reason), 'taxExemptReason', 'an object')
    if (object(reason)) {
      for (const key of Object.keys(reason)) check(['text', 'certificateId'].includes(key), `taxExemptReason.${key}`, 'no unknown key')
      for (const key of ['text', 'certificateId']) {
        const value = reason[key]
        if (key === 'certificateId' && value === undefined) continue
        check(typeof value === 'string' && value.length > 0 && value === value.trim(), `taxExemptReason.${key}`, 'a non-empty trimmed string')
      }
    }
  }
  if (payload.customer !== undefined && payload.customer !== null) {
    check(object(payload.customer), 'customer', 'an object')
    if (object(payload.customer) && payload.customer.email !== undefined) {
      check(typeof payload.customer.email === 'string', 'customer.email', 'a string')
    }
    if (object(payload.customer) && payload.customer.customerId !== undefined) {
      const id = payload.customer.customerId
      check(typeof id === 'string' && id.length > 0 && id.length <= 64, 'customer.customerId', 'a string of at most 64 characters')
    }
    for (const kind of ['billing', 'shipping']) {
      const address = object(payload.customer) ? payload.customer[kind] : undefined
      if (address === undefined) continue
      check(object(address), `customer.${kind}`, 'an object')
      if (object(address)) for (const [key, value] of Object.entries(address)) {
        check(ORDER_ADDRESS_KEYS.includes(key), `customer.${kind}.${key}`, 'no unknown key')
        check(typeof value === 'string', `customer.${kind}.${key}`, 'a string')
      }
    }
  }
  // Version 8 (#722): the address the till taxed on; precheckCommand requires it at 8 and refuses it below.
  if (payload.taxAddress !== undefined) {
    const kind = payload.taxAddress
    const known = kind === 'billing' || kind === 'shipping'
    check(known, 'taxAddress', 'billing or shipping')
    const address = known && object(payload.customer) ? payload.customer[kind] : undefined
    if (known) check(object(address) && typeof address.country === 'string' && address.country.length > 0, `customer.${kind}.country`, 'a non-empty string')
  }
  if (payload.sessionId !== undefined) {
    check(typeof payload.sessionId === 'string' && payload.sessionId.length > 0 && payload.sessionId.length <= 36,
      'sessionId', 'a string of at most 36 characters')
  }
  for (const field of ['registerId', 'cashierRef', 'locationId']) {
    if (payload[field] !== undefined) check(typeof payload[field] === 'string', field, 'a string')
  }
  if (payload.cashierCheckId !== undefined) check(typeof payload.cashierCheckId === 'string' && payload.cashierCheckId.length > 0, 'cashierCheckId', 'a non-empty string')
  if (payload.note !== undefined) check(typeof payload.note === 'string' && payload.note.length > 0, 'note', 'a non-empty string')
  for (const field of ['fees', 'shipping', 'lines']) {
    const items = payload[field]
    if (items === undefined || field === 'lines' && !Array.isArray(items)) continue
    check(Array.isArray(items), field, 'an array')
    if (!Array.isArray(items)) continue
    const id = field === 'fees' ? 'clientFeeId' : 'clientShippingId'
    const seen = new Set<unknown>()
    items.forEach((entry, index) => {
      const custom = field === 'lines'
      const item = custom && object(entry) ? entry.custom : entry
      const path = `${field}[${index}]${custom ? '.custom' : ''}`
      if (custom && (!object(entry) || item === undefined)) return
      check(object(item), path, 'an object')
      if (!object(item)) return
      const keys = custom ? ['name', 'sku', 'taxClass', 'taxStatus', 'virtual', 'downloadable']
        : [id, 'name', 'amountMinor', 'amountIncludesTax', 'taxMinor', 'taxStatus', 'taxClass', ...(field === 'shipping' ? ['methodId'] : [])]
      for (const key of Object.keys(item)) check(keys.includes(key), `${path}.${key}`, 'no unknown key')
      check(typeof item.name === 'string' && item.name.length > 0, `${path}.name`, 'a non-empty string')
      check(item.taxStatus === 'taxable' || item.taxStatus === 'none', `${path}.taxStatus`, 'taxable or none')
      for (const key of keys.filter(key => ['sku', 'taxClass', 'methodId'].includes(key))) {
        if (item[key] !== undefined) check(typeof item[key] === 'string', `${path}.${key}`, 'a string')
      }
      if (custom) {
        // Version 14 (ADR-099): only the literal true is sent.
        if (item.virtual !== undefined) check(item.virtual === true, `${path}.virtual`, 'true')
        if (item.downloadable !== undefined) check(item.downloadable === true, `${path}.downloadable`, 'true')
      }
      if (!custom) {
        if (item.amountIncludesTax !== undefined) check(typeof item.amountIncludesTax === 'boolean', `${path}.amountIncludesTax`, 'a boolean')
        check(typeof item[id] === 'string' && item[id].length > 0, `${path}.${id}`, 'a non-empty string')
        check(!seen.has(item[id]), `${path}.${id}`, `no duplicate ${id}`)
        seen.add(item[id])
        for (const key of ['amountMinor', 'taxMinor']) check(Number.isSafeInteger(item[key]) && (item[key] as number) >= 0, `${path}.${key}`, 'a safe integer >= 0')
      }
    })
  }
  for (const prefix of ['', 'display.']) {
    const parent = prefix ? payload.display : payload
    const items = object(parent) ? parent.coupons : undefined
    if (items === undefined) continue
    check(Array.isArray(items), `${prefix}coupons`, 'an array')
    if (!Array.isArray(items)) continue
    const keys = prefix ? ['code', 'amountMinor'] : ['code', 'couponId', 'discountMinor', 'discountTaxMinor', 'lines']
    const hasLines = !prefix && items.some(item => object(item) && item.lines !== undefined)
    const seen = new Set<unknown>()
    items.forEach((item, index) => {
      const path = `${prefix}coupons[${index}]`
      check(object(item), path, 'an object')
      if (!object(item)) return
      for (const key of Object.keys(item)) check(keys.includes(key), `${path}.${key}`, 'no unknown key')
      for (const key of prefix ? ['code'] : ['code', 'couponId']) check(typeof item[key] === 'string' && item[key].length > 0, `${path}.${key}`, 'a non-empty string')
      for (const key of prefix ? ['amountMinor'] : ['discountMinor', 'discountTaxMinor']) check(Number.isSafeInteger(item[key]) && (item[key] as number) >= 0, `${path}.${key}`, 'a safe integer >= 0')
      if (!prefix) {
        check(!seen.has(item.code), `${path}.code`, 'no duplicate code')
        seen.add(item.code)
        if (hasLines) check(Array.isArray(item.lines), `${path}.lines`, 'an array')
        if (Array.isArray(item.lines)) {
          const ids = Array.isArray(payload.lines) ? payload.lines.map(line => object(line) ? line.clientLineId : undefined) : []
          const seenIds = new Set<unknown>()
          let previous = -1
          let validAmounts = true
          let discountSum = 0n
          let taxSum = 0n
          item.lines.forEach((line, index) => {
            const p = `${path}.lines[${index}]`
            check(object(line), p, 'an object')
            if (!object(line)) { validAmounts = false; previous = -1; return }
            for (const key of Object.keys(line)) check(['clientLineId', 'discountMinor', 'discountTaxMinor'].includes(key), `${p}.${key}`, 'no unknown key')
            const at = typeof line.clientLineId === 'string' ? ids.indexOf(line.clientLineId) : -1
            check(at >= 0, `${p}.clientLineId`, 'a payload lines[].clientLineId')
            check(!seenIds.has(line.clientLineId), `${p}.clientLineId`, 'no duplicate clientLineId')
            seenIds.add(line.clientLineId)
            if (at >= 0 && previous >= 0) check(at > previous, `${p}.clientLineId`, 'payload lines order')
            previous = at
            const valid = ['discountMinor', 'discountTaxMinor'].map(key => {
              const valid = Number.isSafeInteger(line[key]) && (line[key] as number) >= 0
              check(valid, `${p}.${key}`, 'a safe integer >= 0')
              return valid
            }).every(Boolean)
            if (!valid) { validAmounts = false; return }
            check(line.discountMinor !== 0 || line.discountTaxMinor !== 0, p, 'a non-zero discountMinor or discountTaxMinor')
            discountSum += BigInt(line.discountMinor as number)
            taxSum += BigInt(line.discountTaxMinor as number)
          })
          if (validAmounts && ['discountMinor', 'discountTaxMinor'].every(key => Number.isSafeInteger(item[key]) && (item[key] as number) >= 0)) {
            check(discountSum === BigInt(item.discountMinor as number), `${path}.lines`, `discountMinor summing to ${path}.discountMinor`)
            check(taxSum === BigInt(item.discountTaxMinor as number), `${path}.lines`, `discountTaxMinor summing to ${path}.discountTaxMinor`)
          }
        }
      }
    })
  }
  if (Array.isArray(payload.lines)) payload.lines.forEach((line, index) => {
    if (!object(line)) return
    const path = `lines[${index}]`
    if (line.regularUnitPriceMinor !== undefined) check(Number.isSafeInteger(line.regularUnitPriceMinor) && (line.regularUnitPriceMinor as number) >= 0, `${path}.regularUnitPriceMinor`, 'a safe integer >= 0')
    if (line.attributes !== undefined) {
      check(object(line.attributes), `${path}.attributes`, 'an object')
      if (object(line.attributes)) for (const [key, value] of Object.entries(line.attributes)) check(typeof value === 'string', `${path}.attributes.${key}`, 'a string')
    }
    const { anyAttributes: names, attributes } = line
    if (names !== undefined) check(Array.isArray(names), `${path}.anyAttributes`, 'an array')
    if (Array.isArray(names)) names.forEach((name, index) => {
      const at = `${path}.anyAttributes[${index}]`
      check(typeof name === 'string' && name.length > 0, at, 'a non-empty string')
      if (typeof name !== 'string' || !name) return
      check(names.indexOf(name) === index, at, 'no duplicate name')
      check(object(attributes) && Object.hasOwn(attributes, name) && typeof attributes[name] === 'string' && attributes[name].length > 0,
        at, `a key of ${path}.attributes with a non-empty value`)
    })
    if (line.sku !== undefined) {
      check(typeof line.sku === 'string' && line.sku.length > 0, `${path}.sku`, 'a non-empty string')
      check(line.custom === undefined, `${path}.sku`, 'absent on a custom line (custom.sku)')
    }
  })
  // Version 12 (ADR-092): the customer's tax ids and the order's meta, closed objects in arrays.
  const lists: Array<[string, unknown, string[]]> = [['customer.taxIds', object(payload.customer) ? payload.customer.taxIds : undefined, ['type', 'value', 'country']],
    ['meta', payload.meta, ['key', 'value']]]
  for (const [field, items, keys] of lists) {
    if (items === undefined) continue
    check(Array.isArray(items), field, 'an array')
    if (!Array.isArray(items)) continue
    const seen = new Set<unknown>()
    items.forEach((item, index) => {
      const path = `${field}[${index}]`
      check(object(item), path, 'an object')
      if (!object(item)) return
      for (const key of Object.keys(item)) check(keys.includes(key), `${path}.${key}`, 'no unknown key')
      if (field === 'meta') {
        const key = item.key
        check(typeof key === 'string' && key.length > 0, `${path}.key`, 'a non-empty string')
        if (typeof key === 'string' && key.length > 0) check(!key.startsWith('_'), `${path}.key`, 'a key not starting with _')
        check(typeof item.value === 'string', `${path}.value`, 'a string')
        if (typeof key === 'string') check(!seen.has(key), `${path}.key`, 'no duplicate key')
        seen.add(key)
        return
      }
      for (const key of ['type', 'value']) check(typeof item[key] === 'string' && item[key].length > 0, `${path}.${key}`, 'a non-empty string')
      if (item.country !== undefined) check(typeof item.country === 'string' && /^[A-Z]{2}$/.test(item.country), `${path}.country`, 'an ISO 3166-1 alpha-2 code')
    })
  }
  // NUL, only on strings (the checks above name any other type): Postgres text can't hold it, and the lookup keys must be clean.
  for (const [value, path] of payloadStrings(payload)) check(!value.includes('\u0000'), path, 'no NUL character')
  return errors
}

/** OrderAddress's keys (#722). */
const ORDER_ADDRESS_KEYS = ['firstName', 'lastName', 'company', 'address1', 'address2', 'city', 'state', 'postcode', 'country', 'phone']

/** Length-bound errors of an order.create payload, e.g. ['lines[0].title: expected at most 255
 * characters']; [] when every bound holds, at most ten. Bounds in UTF-16 code units:
 * `note` ORDER_NOTE_MAX (1000), `customer.email` 254, v8 address fields 255, v5 ids 36 and class/sku/method 64, other strings 255 (`customerId` and `sessionId` keep theirs in
 * payloadShapeErrors); v12 (ADR-092) tax id type 32, value 64 and country 2, a line's `sku` 100, meta key 255 and value ORDER_NOTE_MAX.
 * v13 taxExemptReason text ORDER_TAX_EXEMPT_REASON_MAX (200) and certificateId ORDER_TAX_EXEMPT_CERTIFICATE_MAX (64).
 * Each coupon's lines array is also capped at payload.lines.length, `customer.taxIds` at 10 entries and `meta` at 50. A plugin calls it through precheckCommand, after
 * its replay lookup, so a bound tightened later never turns an applied command's resend into
 * `invalid_payload`. */
export function payloadBoundErrors(payload: unknown): string[] {
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) return []
  const record = payload as Record<string, unknown>
  const errors = payloadStrings(record)
    .filter(([value, , max]) => max !== undefined && value.length > max)
    .map(([, path, max]) => `${path}: expected at most ${max} characters`).slice(0, 10)
  const max = Array.isArray(record.lines) ? record.lines.length : 0
  if (Array.isArray(record.coupons)) record.coupons.forEach((coupon, index) => {
    if (errors.length < 10 && typeof coupon === 'object' && coupon !== null && !Array.isArray(coupon)
      && Array.isArray(coupon.lines) && coupon.lines.length > max) errors.push(`coupons[${index}].lines: expected at most ${max} entries`)
  })
  const customer = typeof record.customer === 'object' && record.customer !== null ? record.customer as Record<string, unknown> : {}
  for (const [path, items, most] of [['customer.taxIds', customer.taxIds, ORDER_TAX_IDS_MAX], ['meta', record.meta, ORDER_META_MAX]] as const) {
    if (errors.length < 10 && Array.isArray(items) && items.length > most) errors.push(`${path}: expected at most ${most} entries`)
  }
  return errors
}

/** Every string field order.create's checks cover, as [value, path, bound]; no bound for `customerId`
 *  and `sessionId`, whose bounds payloadShapeErrors checks with their own messages. */
function payloadStrings(payload: Record<string, unknown>): Array<[string, string, number | undefined]> {
  const found: Array<[unknown, string, number | undefined]> = []
  const object = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value)
  for (const field of ['clientOrderId', 'createdAt', 'currency', 'registerId', 'cashierRef', 'cashierCheckId', 'locationId']) found.push([payload[field], field, 255])
  found.push([payload.note, 'note', ORDER_NOTE_MAX])
  if (object(payload.taxExemptReason)) found.push([payload.taxExemptReason.text, 'taxExemptReason.text', ORDER_TAX_EXEMPT_REASON_MAX],
    [payload.taxExemptReason.certificateId, 'taxExemptReason.certificateId', ORDER_TAX_EXEMPT_CERTIFICATE_MAX])
  for (const field of ['lines', 'payments']) {
    const items = payload[field]
    if (Array.isArray(items)) items.forEach((item, index) => {
      if (object(item)) for (const key of field === 'lines' ? ['clientLineId', 'variantId', 'title'] : ['clientPaymentId', 'method', 'reference']) {
        found.push([item[key], `${field}[${index}].${key}`, key === 'title' ? ORDER_NAME_MAX : 255])
      }
      if (object(item) && field === 'payments') found.push(
        [item.methodId, `payments[${index}].methodId`, 64], [item.sessionId, `payments[${index}].sessionId`, undefined])
    })
  }
  if (Array.isArray(payload.lines)) payload.lines.forEach((line, index) => {
    if (object(line) && object(line.custom)) for (const key of ['name', 'sku', 'taxClass', 'taxStatus']) {
      found.push([line.custom[key], `lines[${index}].custom.${key}`, key === 'name' ? ORDER_NAME_MAX : key === 'sku' ? ORDER_CUSTOM_LINE_SKU_MAX : 64])
    }
  })
  for (const field of ['fees', 'shipping']) for (const prefix of ['', 'display.']) {
    const parent = prefix ? payload.display : payload
    const items = object(parent) ? parent[field] : undefined
    if (Array.isArray(items)) items.forEach((item, index) => {
      if (object(item)) for (const key of prefix ? [field === 'fees' ? 'clientFeeId' : 'clientShippingId']
        : [field === 'fees' ? 'clientFeeId' : 'clientShippingId', 'name', 'taxClass', 'taxStatus', ...(field === 'shipping' ? ['methodId'] : [])]) {
        found.push([item[key], `${prefix}${field}[${index}].${key}`, key.startsWith('client') ? 36 : key === 'name' ? ORDER_NAME_MAX : 64])
      }
    })
  }
  for (const prefix of ['', 'display.']) {
    const parent = prefix ? payload.display : payload
    const items = object(parent) ? parent.coupons : undefined
    if (Array.isArray(items)) items.forEach((item, index) => {
      if (object(item)) for (const key of prefix ? ['code'] : ['code', 'couponId']) found.push([item[key], `${prefix}coupons[${index}].${key}`, key === 'code' ? 255 : 64])
      if (!prefix && object(item) && Array.isArray(item.lines)) item.lines.forEach((line, j) => {
        if (object(line)) found.push([line.clientLineId, `coupons[${index}].lines[${j}].clientLineId`, 255])
      })
    })
  }
  if (Array.isArray(payload.lines)) payload.lines.forEach((line, index) => {
    if (object(line) && object(line.attributes)) for (const [key, value] of Object.entries(line.attributes)) {
      found.push([key, `lines[${index}].attributes`, 255], [value, `lines[${index}].attributes.${key}`, 255])
    }
    if (object(line) && Array.isArray(line.anyAttributes)) line.anyAttributes.forEach((name, i) => found.push([name, `lines[${index}].anyAttributes[${i}]`, 255]))
    if (object(line)) found.push([line.sku, `lines[${index}].sku`, ORDER_LINE_SKU_MAX])
  })
  if (object(payload.customer) && Array.isArray(payload.customer.taxIds)) payload.customer.taxIds.forEach((taxId, index) => {
    if (object(taxId)) for (const [key, max] of [['type', ORDER_TAX_ID_TYPE_MAX], ['value', ORDER_TAX_ID_VALUE_MAX], ['country', 2]] as const) found.push([taxId[key], `customer.taxIds[${index}].${key}`, max])
  })
  if (Array.isArray(payload.meta)) payload.meta.forEach((entry, index) => {
    if (object(entry)) found.push([entry.key, `meta[${index}].key`, ORDER_META_KEY_MAX], [entry.value, `meta[${index}].value`, ORDER_NOTE_MAX])
  })
  if (object(payload.customer)) found.push([payload.customer.email, 'customer.email', 254], [payload.customer.customerId, 'customer.customerId', undefined])
  if (object(payload.customer)) for (const kind of ['billing', 'shipping']) {
    const address = payload.customer[kind]
    if (object(address)) for (const [key, value] of Object.entries(address)) found.push([value, `customer.${kind}.${key}`, 255])
  }
  found.push([payload.sessionId, 'sessionId', undefined])
  return found.filter((entry): entry is [string, string, number | undefined] => typeof entry[0] === 'string')
}
