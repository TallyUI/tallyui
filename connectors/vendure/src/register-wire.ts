import { minorUnitDigits, type AnyCommandEnvelope, type CommandResult, type RegisterCommandEnvelope, type RegisterCommandType, type ServerCapabilities } from '@tallyui/core';
import { toIsoMinor } from './money-precision';

export class VendureRegisterPrecisionError extends Error {
  name = 'VendureRegisterPrecisionError';
  constructor(readonly field: string, message: string, readonly data?: { currency: string; precision: number; amountMinor: number; needed: number }) { super(message); }
}

export function vendureStoreMinor(amount: unknown, field: string, precision: number, currency: string): number {
  const exponent = minorUnitDigits(currency), factor = 10n ** BigInt(Math.abs(precision - exponent));
  const tooLarge = () => new VendureRegisterPrecisionError(field, `${field} is too large to send in this store's money units`);
  if (typeof amount !== 'number' || !Number.isSafeInteger(amount)) throw tooLarge();
  const raw = BigInt(amount);
  if (precision < exponent && raw % factor !== 0n) {
    const digits = (raw < 0n ? -raw : raw).toString().padStart(exponent + 1, '0');
    const formatted = `${raw < 0n ? '-' : ''}${digits.slice(0, -exponent)}.${digits.slice(-exponent)}`;
    throw new VendureRegisterPrecisionError(field,
      `This store keeps ${currency} to ${precision} decimal places, so ${formatted} cannot be recorded exactly. Ask the store owner to set the money precision to ${exponent}.`,
      { currency, precision, amountMinor: amount, needed: exponent });
  }
  const scaled = Number(precision > exponent ? raw * factor : raw / factor);
  if (!Number.isSafeInteger(scaled)) throw tooLarge();
  return scaled;
}

export function vendureThresholdBound(threshold: unknown, precision: number, exponent: number): number | undefined {
  if (typeof threshold !== 'number' || !Number.isSafeInteger(threshold) || threshold < 0) return undefined;
  const factor = 10n ** BigInt(Math.abs(precision - exponent));
  const bound = Number(precision > exponent ? BigInt(threshold) / factor : BigInt(threshold) * factor);
  return Number.isSafeInteger(bound) ? bound : undefined;
}

const payloadPaths: Record<RegisterCommandType, string[]> = {
  'register.session.open': ['countedFloatMinor', 'expectedFloatMinor', 'openingVarianceMinor'],
  'register.session.transition': ['counted.*'],
  'register.movement.record': ['amountMinor'],
  'register.movement.void': [],
  'register.closure.submit': ['tillExpected.*', 'counted.*', 'periodSalesTotalMinor', 'periodRefundsTotalMinor', 'perpetualSalesTotalMinor',
    'perpetualRefundsTotalMinor', 'unsyncedTotalMinor', 'openingFloat.countedMinor', 'openingFloat.expectedMinor', 'openingFloat.varianceMinor', 'heldPayments.*.amountMinor',
    'latePayments.*.amountMinor', 'latePayments.*.taxRates.*.netMinor', 'latePayments.*.taxRates.*.taxMinor'],
};
const counters = ['counters.perpetualSalesTotalMinor', 'counters.perpetualRefundsTotalMinor'];
const registerPaths = ['session.expected.*', 'session.openingFloatMinor', ...counters, 'closure.expected.*', 'closure.variance.*'];
const isRegister = (envelope: AnyCommandEnvelope): envelope is RegisterCommandEnvelope<unknown> => Object.hasOwn(payloadPaths, envelope.type);

function mapMoney<Row>(row: Row, paths: string[], scale: (amount: unknown, field: string) => unknown, prefix = ''): Row {
  if (!row || typeof row !== 'object') return row;
  let mapped = row as Record<string, unknown>;
  for (const path of paths) {
    const [head, ...tail] = path.split('.');
    const changes: [string, unknown][] = [];
    for (const key of head === '*' ? Object.keys(mapped) : [head]) {
      if (!Object.hasOwn(mapped, key)) continue;
      const value = mapped[key], field = prefix + key;
      const next = tail.length ? mapMoney(value, [tail.join('.')], scale, field + '.') : scale(value, field);
      if (!Object.is(value, next)) changes.push([key, next]);
    }
    if (changes.length) mapped = Object.assign(Array.isArray(mapped) ? [...mapped] : { ...mapped }, Object.fromEntries(changes));
  }
  return mapped as Row;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- preserve the host transport signature without depending on pos
export function createVendureRegisterTransport<T extends { send(batch: any[], context?: any): Promise<any> }>(transport: T, options: {
  precision: number; currency: string | undefined; capabilities: () => Pick<ServerCapabilities, 'register' | 'moneyUnits'> | undefined;
}): T {
  const { precision, currency } = options;
  if (!Number.isInteger(precision) || precision < 0 || precision > 8) throw new RangeError('Money precision must be an integer from 0 to 8');
  return { ...transport, async send(batch: AnyCommandEnvelope[], context?: unknown) {
    const caps = options.capabilities();
    if (!(caps?.moneyUnits === 'store' && (caps.register ?? 0) >= 6)) return transport.send(batch, context);
    // The whole batch is refused, order commands too: splitting it would let later commands overtake earlier ones in the queue.
    if (typeof currency !== 'string' || !/^[A-Z]{3}$/.test(currency) || currency === 'XXX') return { kind: 'refused', status: 0, reason: 'vendure_currency_unknown' };
    const exponent = minorUnitDigits(currency);
    if (precision === exponent) return transport.send(batch, context);
    const exact = (amount: unknown, field: string) => vendureStoreMinor(amount, field, precision, currency);
    const toSend: AnyCommandEnvelope[] = [], local: CommandResult[] = [];
    for (const envelope of batch) {
      if (!isRegister(envelope)) { toSend.push(envelope); continue; }
      try {
        const payload = mapMoney(envelope.payload, payloadPaths[envelope.type], exact);
        toSend.push({ ...envelope, version: envelope.version >= 7 ? envelope.version : 6, payload });
      } catch (error) {
        if (!(error instanceof VendureRegisterPrecisionError)) throw error;
        local.push({ id: envelope.id, status: 'rejected', error: { code: 'store_precision', message: error.message, data: { field: error.field, ...error.data } } });
        break;
      }
    }
    if (!toSend.length) return { kind: 'results', results: local };
    const outcome = await transport.send(toSend, context);
    if (outcome.kind !== 'results') return outcome;
    const iso = (value: unknown) => typeof value === 'number' && Number.isSafeInteger(value) ? toIsoMinor(value, precision, exponent) : value;
    const mapped = outcome.results.map((result: CommandResult) => {
      if (!toSend.some(({ id }) => id === result.id)) return result;
      const register = mapMoney(result.register, registerPaths, iso);
      let next = register === result.register ? result : { ...result, register };
      const error = result.error;
      if (!error?.data) return next;
      let data = error.data;
      if (error.code === 'register_approval_required') {
        const threshold = data.thresholdMinor;
        const bound = vendureThresholdBound(threshold, precision, exponent);
        if (bound === undefined) {
          const { data: _data, ...withoutData } = error;
          return { ...next, error: withoutData };
        }
        data = mapMoney(data, ['variance.*'], iso);
        if (bound !== threshold) data = { ...data, thresholdMinor: bound };
      } else if (error.code === 'register_closure_number_invalid') data = mapMoney(data, counters, iso);
      if (data !== error.data) next = { ...next, error: { ...error, data } };
      return next;
    });
    return { ...outcome, results: [...mapped, ...local] };
  } };
}
