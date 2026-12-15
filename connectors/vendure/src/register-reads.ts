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
export function vendureRegisterInfoToIso(info: RegisterInfo, units: VendureMoneyUnits): RegisterInfo {
  const scale = conversion(units);
  return scale && info.defaultFloatMinor !== undefined ? { ...info, defaultFloatMinor: scale.read(info.defaultFloatMinor) } : info;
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
