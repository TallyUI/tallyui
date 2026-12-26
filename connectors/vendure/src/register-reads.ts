import { minorUnitDigits, type RegisterInfo, type ServerCapabilities, type SettleOutcome, type SettlePayRequest, type SettleReverseRequest,
  type StoreClosure, type StoreRefund } from '@tallyui/core';
import { toIsoMinor } from './money-precision';
import { VendureRegisterPrecisionError, vendureStoreMinor, vendureThresholdBound } from './register-wire';

export interface VendureMoneyUnits {
  /** The store's moneyStrategyPrecision (0-8). */
  precision: number;
  /** The channel currency, as vendureChannelCurrency read it. */
  currency: string | undefined;
  /** The store's parsed /tally/v1/info. Only `moneyUnits: 'store'` turns conversion on. */
  capabilities: Pick<ServerCapabilities, 'moneyUnits'> | undefined;
}

function conversion({ capabilities, currency, precision }: VendureMoneyUnits) {
  if (capabilities?.moneyUnits !== 'store') return;
  if (typeof currency !== 'string' || !/^[A-Z]{3}$/.test(currency) || currency === 'XXX') throw new VendureRegisterPrecisionError('currency', 'The store currency is unknown, so its money cannot be converted');
  if (!Number.isInteger(precision) || precision < 0 || precision > 8) throw new RangeError('Money precision must be an integer from 0 to 8');
  const exponent = minorUnitDigits(currency);
  if (precision !== exponent) return { exponent, read: (amount: number) => toIsoMinor(amount, precision, exponent),
    write: (amount: number, field: string) => vendureStoreMinor(amount, field, precision, currency) };
}

function mapTotals(totals: Record<string, number>, scale: (amount: number, tender: string) => number) {
  return Object.fromEntries(Object.entries(totals).map(([tender, amount]) => [tender, scale(amount, tender)]));
}

// With moneyUnits: 'store', the vendurepos host must convert every read before TallyUI sees it: pass every closure (list items, get, last, markPrinted, recount result) through vendureStoreClosureToIso,
// every register through vendureRegisterInfoToIso, every refund through vendureStoreRefundToIso and every settle outcome through vendureSettleOutcomeToIso.
// On both sign-in and restored/API-key paths, pass capabilities (including the registerApproval threshold) through vendureCapabilitiesToIso once the channel currency is known; it throws without one.
// Before sending a recount, settle payment or settle reversal, pass it through vendureRecountCountedToStore, vendureSettlePayToStore or vendureSettleReverseToStore, respectively.
// The register transport converts register commands itself.
// Pass the approval body through vendureRegisterApprovalToStore before POST, every register read through vendureRegisterReadToIso,
// closure reads not reached through a register read through vendureClosureReadToIso, and every sales report through vendureSalesReportToIso.
// Pass each payment method on its own through vendurePaymentMethodToIso; mark a method that throws unavailable while the others keep working.
// Report totals are converted from the store's own totals, never summed from rounded parts, so the parts may not add up exactly to the total.
// Each figure goes through exactly one converter. vendureStoreClosureToIso is for core StoreClosure values; vendureClosureReadToIso is for the plugin's closure read; vendureRegisterReadToIso already converts closures.items, so never pass a converted value through a second converter.
// A host refuses a k ≠ 0 store that does not advertise moneyUnits; these converters assume it.
export function vendureRegisterInfoToIso(info: RegisterInfo, units: VendureMoneyUnits): RegisterInfo {
  const scale = conversion(units);
  const { defaultFloatMinor, counters } = info;
  if (!scale || (defaultFloatMinor === undefined && !counters)) return info;
  const read = counters && { ...counters };
  for (const key of ['perpetualSalesTotalMinor', 'perpetualRefundsTotalMinor'] as const) {
    if (read?.[key] !== undefined) read[key] = scale.read(read[key]);
  }
  return { ...info, ...(defaultFloatMinor !== undefined && { defaultFloatMinor: scale.read(defaultFloatMinor) }), ...(read && { counters: read }) };
}

export function vendureStoreClosureToIso(closure: StoreClosure, units: VendureMoneyUnits): StoreClosure {
  const scale = conversion(units);
  if (!scale) return closure;
  const next = { ...closure };
  for (const key of ['expected', 'tillExpected', 'counted', 'variance'] as const) if (closure[key]) next[key] = mapTotals(closure[key], scale.read);
  for (const key of ['periodSalesTotalMinor', 'periodRefundsTotalMinor', 'perpetualSalesTotalMinor', 'perpetualRefundsTotalMinor', 'unsyncedTotalMinor'] as const) {
    if (closure[key] !== undefined) next[key] = scale.read(closure[key]);
  }
  if (closure.openingFloat) {
    next.openingFloat = { ...closure.openingFloat };
    for (const key of ['counted', 'expected'] as const) if (closure.openingFloat[key] !== undefined) next.openingFloat[key] = scale.read(closure.openingFloat[key]);
  }
  if (closure.corrections) next.corrections = closure.corrections.map(correction => {
    const figures = { ...correction.figures };
    for (const key of ['expected_delta', 'counted', 'variance'] as const) if (figures[key]) figures[key] = mapTotals(figures[key], scale.read);
    for (const key of ['cash_delta', 'sales_delta', 'refunds_delta'] as const) if (figures[key] !== undefined) figures[key] = scale.read(figures[key]);
    return { ...correction, figures };
  });
  return next;
}

export function vendureStoreRefundToIso(refund: StoreRefund, units: Omit<VendureMoneyUnits, 'currency'>): StoreRefund {
  const scale = conversion({ ...units, currency: refund.currency });
  return scale ? { ...refund, amountMinor: scale.read(refund.amountMinor) } : refund;
}

export function vendureSettleOutcomeToIso(outcome: SettleOutcome, units: VendureMoneyUnits): SettleOutcome {
  const scale = conversion(units);
  return scale && outcome.kind === 'changed' ? { ...outcome, capturedMinor: scale.read(outcome.capturedMinor) } : outcome;
}

export function vendureCapabilitiesToIso<T extends Pick<ServerCapabilities, 'registerApproval' | 'moneyUnits'>>(
  capabilities: T, units: Pick<VendureMoneyUnits, 'precision' | 'currency'>, onWarning?: (message: string) => void): T {
  const scale = conversion({ ...units, capabilities });
  if (!scale || !capabilities.registerApproval) return capabilities;
  const thresholdMinor = vendureThresholdBound(capabilities.registerApproval.thresholdMinor, units.precision, scale.exponent);
  if (thresholdMinor !== undefined) return { ...capabilities, registerApproval: { ...capabilities.registerApproval, thresholdMinor } };
  const next = { ...capabilities };
  delete next.registerApproval;
  onWarning?.("The store's register approval threshold does not fit this currency, so the app's own threshold applies");
  return next;
}

export function vendureRecountCountedToStore(counted: Record<string, number>, units: VendureMoneyUnits): Record<string, number> {
  const scale = conversion(units);
  return scale ? mapTotals(counted, (amount, tender) => scale.write(amount, `counted.${tender}`)) : counted;
}

export function vendureSettlePayToStore(request: SettlePayRequest, units: Omit<VendureMoneyUnits, 'currency'>): SettlePayRequest {
  const scale = conversion({ ...units, currency: request.currency });
  return scale ? { ...request, payments: request.payments.map((payment, index) => ({ ...payment,
    amountMinor: scale.write(payment.amountMinor, `payments[${index}].amountMinor`),
    ...(payment.tenderedMinor !== undefined && { tenderedMinor: scale.write(payment.tenderedMinor, `payments[${index}].tenderedMinor`) }),
  })) } : request;
}

export function vendureSettleReverseToStore(request: SettleReverseRequest, units: VendureMoneyUnits): SettleReverseRequest {
  const scale = conversion(units);
  return scale ? { ...request, legs: request.legs.map((leg, index) => ({ ...leg, amountMinor: scale.write(leg.amountMinor, `legs[${index}].amountMinor`) })) } : request;
}

function scalePaths<T extends object>(input: T, paths: string[], scale: (amount: number, field: string) => number): T {
  function visit(value: unknown, [step, ...rest]: string[], field: string): unknown {
    if (!step) return typeof value === 'number' ? scale(value, field) : value;
    if (!value || typeof value !== 'object') return value;
    const source = value as Record<string, unknown>;
    let result = source;
    const keys = step === '*' ? Object.keys(source) : step === '[]' ? (Array.isArray(value) ? value.keys() : []) : [step];
    for (const key of keys) {
      if (!Object.hasOwn(source, key)) continue;
      const child = visit(source[key], rest, typeof key === 'number' ? `${field}[${key}]` : field ? `${field}.${key}` : key);
      if (Object.is(child, source[key])) continue;
      if (result === source) result = (Array.isArray(value) ? value.slice() : { ...source }) as Record<string, unknown>;
      result[key] = child;
    }
    return result;
  }
  return paths.reduce((result, path) => visit(result, path.replaceAll('[]', '.[]').split('.'), '') as T, input);
}

const closurePaths = ['tillExpected.*', 'counted.*', 'expected.*', 'variance.*', 'periodSalesTotalMinor', 'periodRefundsTotalMinor',
  'perpetualSalesTotalMinor', 'perpetualRefundsTotalMinor', 'unsyncedTotalMinor', 'countedFloatMinor', 'paidInMinor', 'paidOutMinor'];
const registerPaths = ['counters.perpetualSalesTotalMinor', 'counters.perpetualRefundsTotalMinor', 'session.countedFloatMinor', 'session.expected.*',
  'session.paidInMinor', 'session.paidOutMinor', 'session.movements[].amountMinor', 'session.failedRefunds[].amountMinor',
  ...closurePaths.map(path => `closures.items[].${path}`)];
const reportPaths = ['orders.salesMinor', 'orders.taxMinor', 'orders.discountsMinor', 'orders.medianMinor', 'orders.largestMinor',
  'unsettled.salesMinor', 'unsettled.receivedMinor', 'unsettled.received[].amountMinor', 'notPaid.salesMinor', 'notPaid.receivedMinor',
  'notPaid.received[].amountMinor', 'refunds.totalMinor', 'byMethod[].salesMinor', 'byMethod[].refundsMinor', 'byDay[].salesMinor',
  'byDay[].refundsMinor', 'byHour[].salesMinor', 'byHour[].refundsMinor', 'products[].salesMinor', 'taxes[].baseMinor', 'taxes[].taxMinor',
  'categories[].salesMinor', 'cashRounding.salesMinor', 'cashRounding.refundedMinor', 'cashRounding.netMinor', 'cashiers[].salesMinor',
  'brands[].salesMinor', 'online.salesMinor'];

/** POST /tally/v1/register-approvals converts variance.* and heldPayments[].amountMinor from ISO to store units, exact or VendureRegisterPrecisionError.
 * Exact only when the variance was computed in store units; at k ≠ 0 a host approves by closureId. */
export function vendureRegisterApprovalToStore<T extends object>(body: T, units: VendureMoneyUnits): T {
  const scale = conversion(units);
  return scale ? scalePaths(body, ['variance.*', 'heldPayments[].amountMinor'], scale.write) : body;
}

/** GET /tally/v1/registers/:id: the Register read paths, store → ISO; each closures.items[] element as vendureClosureReadToIso. */
export function vendureRegisterReadToIso<T extends object>(read: T, units: VendureMoneyUnits): T {
  const scale = conversion(units);
  return scale ? scalePaths(read, registerPaths, scale.read) : read;
}

/** One closure as the plugin reads it (TallyClosureRead): the Closure read paths, store → ISO. */
export function vendureClosureReadToIso<T extends object>(closure: T, units: VendureMoneyUnits): T {
  const scale = conversion(units);
  return scale ? scalePaths(closure, closurePaths, scale.read) : closure;
}

/** GET /tally/v1/reports/sales v1-v6: the Sales report paths, store → ISO, each converted from the store's own figure. */
export function vendureSalesReportToIso<T extends object>(report: T, units: VendureMoneyUnits): T {
  const scale = conversion(units);
  return scale ? scalePaths(report, reportPaths, scale.read) : report;
}

/** One /info payment method: rounding.incrementMinor store → ISO, exact or VendureRegisterPrecisionError. */
export function vendurePaymentMethodToIso<T extends object>(method: T, units: VendureMoneyUnits): T {
  const scale = conversion(units);
  if (!scale) return method;
  return scalePaths(method, ['rounding.incrementMinor'], (amountMinor, path) => {
    const { precision, currency } = units;
    if (precision > scale.exponent && amountMinor % 10 ** (precision - scale.exponent) !== 0) {
      const field = 'code' in method && typeof method.code === 'string' ? `paymentMethods.${method.code}.${path}` : path;
      throw new VendureRegisterPrecisionError(field, `This cash method's rounding cannot be paid in ${currency}; fix it in the store.`,
        { currency: currency as string, precision, amountMinor, needed: scale.exponent });
    }
    return scale.read(amountMinor);
  });
}
