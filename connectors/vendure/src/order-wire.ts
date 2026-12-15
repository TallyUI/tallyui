import { minorUnitDigits, type AnyCommandEnvelope, type CommandResult, type CommandWarning, type OrderCreatePayload, type OrderUpdatePayload } from '@tallyui/core';
import { vendureIsoMinor } from './money-precision';

export class VendureOrderPrecisionError extends Error {
  name = 'VendureOrderPrecisionError';
  constructor(readonly field: string, message: string) { super(message); }
}

function orderExponent(precision: number, currency: string): number {
  if (!Number.isInteger(precision) || precision < 0 || precision > 8) throw new RangeError('Money precision must be an integer from 0 to 8');
  return !currency || currency === 'XXX' ? precision : minorUnitDigits(currency);
}

/** Converts an order.create or order.update payload to exact store money units. */
export function vendureOrderCreateToStore<P extends OrderCreatePayload | OrderUpdatePayload>(payload: P, { precision }: { precision: number }): P {
  const { currency } = payload;
  const exponent = orderExponent(precision, currency);
  if (precision === exponent) return payload;
  const factor = 10n ** BigInt(Math.abs(precision - exponent));
  function scale<Row extends object>(row: Row, path: string, keys: (keyof Row & string)[]): Row {
    const converted = { ...row };
    for (const key of keys) {
      const amount = row[key];
      if (amount === undefined) continue;
      const field = path + key;
      const tooLarge = () => new VendureOrderPrecisionError(field, `${field} is too large to send in this store's money units`);
      if (typeof amount !== 'number' || !Number.isSafeInteger(amount)) throw tooLarge();
      const raw = BigInt(amount);
      if (precision < exponent && raw % factor !== 0n) {
        throw new VendureOrderPrecisionError(field, `This store keeps ${currency} money to ${precision} decimal places; ${field} (${amount}) cannot be sent exactly`);
      }
      const value = Number(precision > exponent ? raw * factor : raw / factor);
      if (!Number.isSafeInteger(value)) throw tooLarge();
      Object.assign(converted, { [key]: value });
    }
    return converted;
  }
  function rows<Row extends object>(values: Row[], path: string, ...keys: (keyof Row & string)[]) {
    return values.map((row, index) => scale(row, `${path}[${index}].`, keys));
  }
  const converted = scale(payload, '', ['subtotalMinor', 'discountMinor', 'taxMinor', 'totalMinor']);
  converted.lines = rows(payload.lines, 'lines', 'unitPriceMinor', 'regularUnitPriceMinor', 'discountMinor');
  if (payload.fees) converted.fees = rows(payload.fees, 'fees', 'amountMinor', 'taxMinor');
  if (payload.shipping) converted.shipping = rows(payload.shipping, 'shipping', 'amountMinor', 'taxMinor');
  if (payload.coupons) converted.coupons = payload.coupons.map((coupon, index) => {
    const path = `coupons[${index}].`;
    const convertedCoupon = scale(coupon, path, ['discountMinor', 'discountTaxMinor']);
    if (coupon.lines) convertedCoupon.lines = rows(coupon.lines, path + 'lines', 'discountMinor', 'discountTaxMinor');
    return convertedCoupon;
  });
  converted.payments = rows(payload.payments, 'payments', 'amountMinor', 'tenderedMinor', 'changeMinor');
  if (payload.cashRoundings) converted.cashRoundings = rows(payload.cashRoundings, 'cashRoundings', 'minor');
  if (payload.taxByRate) converted.taxByRate = rows(payload.taxByRate, 'taxByRate', 'netMinor', 'taxMinor', 'grossMinor');
  return converted;
}

function mapChanged<Row>(rows: Row[], convert: (row: Row) => Row, keep?: (row: Row) => boolean): Row[] {
  let mapped = rows.map(convert);
  if (keep) mapped = mapped.filter(keep);
  return mapped.length !== rows.length || mapped.some((row, index) => row !== rows[index]) ? mapped : rows;
}

export function vendureOrderCreateResultToIso(result: CommandResult, { precision, currency }: { precision: number; currency: string }): CommandResult {
  if (orderExponent(precision, currency) === precision) return result;
  function figures<Row extends object>(row: Row, ...keys: (keyof Row)[]): Row {
    let mapped = row;
    for (const key of keys) {
      const amount = row[key];
      if (typeof amount !== 'number' || !Number.isSafeInteger(amount)) continue;
      const value = vendureIsoMinor(amount, precision, currency);
      if (value !== amount) mapped = { ...mapped, [key]: value };
    }
    return mapped;
  }
  const pair = <Row extends { tillMinor: number; serverMinor: number }>(row: Row) => figures(row, 'tillMinor', 'serverMinor');
  function warning(row: CommandWarning): CommandWarning | undefined {
    switch (row.code) {
      case 'total_mismatch':
      case 'tax_rate_mismatch': {
        const rounded = figures(row, 'expectedMinor', 'serverMinor');
        if (rounded.expectedMinor === rounded.serverMinor) return undefined;
        if (rounded.code === 'total_mismatch' && 'bridgeMinor' in row) {
          const validBridge = Number.isSafeInteger(row.bridgeMinor) && row.bridgeMinor !== 0
            && row.bridgeMinor === row.expectedMinor - row.serverMinor;
          if (!validBridge) {
            const { bridgeMinor: _bridgeMinor, ...withoutBridge } = rounded;
            return withoutBridge;
          }
          const bridgeMinor = rounded.expectedMinor - rounded.serverMinor;
          if (bridgeMinor !== rounded.bridgeMinor) return { ...rounded, bridgeMinor };
        }
        return rounded;
      }
      case 'figures_mismatch': {
        const fields = mapChanged(row.fields, pair, field => field.tillMinor !== field.serverMinor);
        if (!fields.length) return undefined;
        return fields === row.fields ? row : { ...row, fields };
      }
      case 'line_figures_mismatch': {
        const lines = mapChanged(row.lines, pair, line => line.tillMinor !== line.serverMinor);
        if (!lines.length) return undefined;
        return lines === row.lines ? row : { ...row, lines };
      }
      default: return row;
    }
  }
  let mapped = result;
  const { serverRefs, warnings, error } = result;
  if (serverRefs) {
    const refs = figures(serverRefs, 'totalMinor');
    if (refs !== serverRefs) mapped = { ...mapped, serverRefs: refs };
  }
  if (warnings) {
    const converted = warnings.map(warning).filter(row => row !== undefined);
    if (!converted.length) {
      mapped = { ...mapped };
      delete mapped.warnings;
    } else if (converted.length !== warnings.length || converted.some((row, index) => row !== warnings[index])) {
      mapped = { ...mapped, warnings: converted };
    }
  }
  if (result.status === 'rejected' && error?.code === 'total_mismatch' && Array.isArray(error.data?.fields)) {
    const fields = mapChanged(error.data.fields, row => row && typeof row === 'object' ? figures(row, 'tillMinor', 'serverMinor') : row);
    if (fields !== error.data.fields) mapped = { ...mapped, error: { ...error, data: { ...error.data, fields } } };
  }
  return mapped;
}

/** Sends order.create or order.update in store money units and maps results back to ISO. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- preserve the caller's transport signature without depending on pos
export function createVendureOrderTransport<T extends { send(batch: any[], context?: any): Promise<any> }>(transport: T, options: { precision: number }): T {
  orderExponent(options.precision, '');
  return { ...transport, async send(batch: AnyCommandEnvelope[], context?: unknown) {
    const toSend: AnyCommandEnvelope[] = [], localRejections: CommandResult[] = [];
    const sentIndex: number[] = [];
    const currencies = new Map<string, string>();
    for (const [index, envelope] of batch.entries()) {
      if (envelope.type !== 'order.create' && envelope.type !== 'order.update') { toSend.push(envelope); sentIndex.push(index); continue; }
      const payload = envelope.payload as OrderCreatePayload | OrderUpdatePayload;
      try {
        const converted = vendureOrderCreateToStore(payload, options);
        toSend.push(converted === payload ? envelope : { ...envelope, payload: converted });
        sentIndex.push(index);
        currencies.set(envelope.id, payload.currency);
      } catch (error) {
        if (!(error instanceof VendureOrderPrecisionError)) throw error;
        localRejections.push({ id: envelope.id, status: 'rejected', error: { code: 'store_precision', message: error.message, data: { field: error.field } } });
      }
    }
    if (!toSend.length) return { kind: 'results', results: localRejections };
    const outcome = await transport.send(toSend, context);
    if (outcome.kind === 'refused' && typeof outcome.reason === 'string') {
      const match = /^Invalid commands\[(\d+)\]\.version$/.exec(outcome.reason);
      const index = match ? sentIndex[Number(match[1])] : undefined;
      if (index !== undefined) return { ...outcome, reason: `Invalid commands[${index}].version` };
    }
    if (outcome.kind !== 'results') return outcome;
    const mapped = outcome.results.map((result: CommandResult) => {
      const currency = currencies.get(result.id);
      return currency === undefined ? result : vendureOrderCreateResultToIso(result, { precision: options.precision, currency });
    });
    return { ...outcome, results: [...mapped, ...localRejections] };
  } };
}
