import { isWireQuantity } from './quantity';
import type { CommandWarning } from './types/commands';

function isSafeInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value);
}

type FiguresMismatchField = Extract<CommandWarning, { code: 'figures_mismatch' }>['fields'][number];

function figuresMismatchFields(fields: unknown): FiguresMismatchField[] | null {
  if (!Array.isArray(fields) || fields.length === 0) return null;
  const rebuilt: FiguresMismatchField[] = [];
  for (const entry of fields) {
    if (typeof entry !== 'object' || entry === null) return null;
    const { field, tillMinor, serverMinor } = entry as Record<string, unknown>;
    if (typeof field !== 'string' || field === '' || rebuilt.some((kept) => kept.field === field)) return null;
    if (!isSafeInt(tillMinor) || !isSafeInt(serverMinor) || tillMinor === serverMinor) return null;
    rebuilt.push({ field, tillMinor, serverMinor });
  }
  return rebuilt;
}

type LineFiguresMismatchLine = Extract<CommandWarning, { code: 'line_figures_mismatch' }>['lines'][number];

function lineFiguresMismatchLines(lines: unknown): LineFiguresMismatchLine[] | null {
  if (!Array.isArray(lines) || lines.length === 0) return null;
  const rebuilt: LineFiguresMismatchLine[] = [];
  for (const entry of lines) {
    if (typeof entry !== 'object' || entry === null) return null;
    const { lineId, field, tillMinor, serverMinor } = entry as Record<string, unknown>;
    if (typeof lineId !== 'string' || lineId === '' || lineId.length > 64) return null;
    if (typeof field !== 'string' || field === '' || rebuilt.some((kept) => kept.lineId === lineId && kept.field === field)) return null;
    if (!isSafeInt(tillMinor) || !isSafeInt(serverMinor) || tillMinor === serverMinor) return null;
    rebuilt.push({ lineId, field, tillMinor, serverMinor });
  }
  return rebuilt;
}

/**
 * The till's single reader of stored warnings. `[]` for anything that isn't a warnings array.
 * `orderCreateVersion` is the version of the order.create the result answers; a fractional `insufficient_stock`
 * quantity is accepted only when it is 16 or more (ADR-091 decision 5).
 * A `total_mismatch`'s `bridgeMinor` is dropped (the rest of the warning is kept) when it's
 * absent, `null`, not a safe integer, zero, or not equal to `expectedMinor - serverMinor`.
 * A `tax_rate_mismatch` with a negative `ratePpm` is dropped entirely; zero stays valid.
 * A `customer_ignored` is dropped unless its `customerId` is a string of 1 to 64 characters.
 * A `register_session_unknown` is dropped unless its `sessionId` is a string of 1 to 64 characters.
 * A `figures_mismatch` is dropped entirely unless `fields` is non-empty and each entry names a
 * different figure with two differing safe integers; each entry is rebuilt from its known keys.
 * A figure name it doesn't know (any non-empty string) is kept, since a newer store may send one.
 * A `line_figures_mismatch` is dropped entirely unless `lines` is non-empty and each entry has a `lineId` of 1 to 64
 * characters, a non-empty `field` (kept when unknown), two differing safe integers, and a `lineId` and `field` pair of its own.
 * A `payment_capture_uncertain` requires strings of 1 to 64 characters for `clientPaymentId` and 1 to 255 for `paymentIntentId`.
 * A `payment_capture_failed` requires the same ids and a boolean `holdReleased`.
 * A `cashier_check_refused` requires strings of 1 to 255 characters for both `cashierCheckId` and `reason`.
 */
export function knownWarnings(warnings: unknown, orderCreateVersion?: number): CommandWarning[] {
  if (!Array.isArray(warnings)) return [];
  const kept: CommandWarning[] = [];
  for (const item of warnings) {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) continue;
    const warning = item as Record<string, unknown>;
    switch (warning.code) {
      case 'total_mismatch': {
        if (!isSafeInt(warning.expectedMinor) || !isSafeInt(warning.serverMinor)) continue;
        const { bridgeMinor } = warning;
        const validBridge = isSafeInt(bridgeMinor) && bridgeMinor !== 0
          && bridgeMinor === warning.expectedMinor - warning.serverMinor;
        kept.push(validBridge
          ? { code: 'total_mismatch', expectedMinor: warning.expectedMinor, serverMinor: warning.serverMinor, bridgeMinor }
          : { code: 'total_mismatch', expectedMinor: warning.expectedMinor, serverMinor: warning.serverMinor });
        break;
      }
      case 'insufficient_stock': {
        if (typeof warning.variantId !== 'string' || warning.variantId === '') continue;
        const { quantity } = warning;
        if (typeof quantity !== 'number' || !(Number.isInteger(quantity) ? isSafeInt(quantity) && quantity >= 1
          : orderCreateVersion !== undefined && orderCreateVersion >= 16 && isWireQuantity(quantity))) continue;
        kept.push({ code: 'insufficient_stock', variantId: warning.variantId, quantity });
        break;
      }
      case 'tax_rate_mismatch': {
        if (!isSafeInt(warning.ratePpm) || warning.ratePpm < 0) continue;
        if (!isSafeInt(warning.expectedMinor) || !isSafeInt(warning.serverMinor)) continue;
        kept.push({ code: 'tax_rate_mismatch', ratePpm: warning.ratePpm, expectedMinor: warning.expectedMinor, serverMinor: warning.serverMinor });
        break;
      }
      case 'customer_ignored': {
        const { customerId } = warning;
        if (typeof customerId !== 'string' || customerId === '' || customerId.length > 64) continue;
        kept.push({ code: 'customer_ignored', customerId });
        break;
      }
      case 'cashier_check_refused': {
        const { code, cashierCheckId, reason } = warning;
        if (typeof cashierCheckId !== 'string' || cashierCheckId === '' || cashierCheckId.length > 255) continue;
        if (typeof reason !== 'string' || reason === '' || reason.length > 255) continue;
        kept.push({ code, cashierCheckId, reason });
        break;
      }
      case 'register_session_unknown': {
        const { sessionId } = warning;
        if (typeof sessionId !== 'string' || sessionId === '' || sessionId.length > 64) continue;
        kept.push({ code: 'register_session_unknown', sessionId });
        break;
      }
      case 'figures_mismatch': {
        const fields = figuresMismatchFields(warning.fields);
        if (fields !== null) kept.push({ code: 'figures_mismatch', fields });
        break;
      }
      case 'line_figures_mismatch': {
        const lines = lineFiguresMismatchLines(warning.lines);
        if (lines !== null) kept.push({ code: 'line_figures_mismatch', lines });
        break;
      }
      case 'payment_capture_failed':
      case 'payment_capture_uncertain': {
        const { clientPaymentId, paymentIntentId, holdReleased } = warning;
        if (typeof clientPaymentId !== 'string' || clientPaymentId === '' || clientPaymentId.length > 64) continue;
        if (typeof paymentIntentId !== 'string' || paymentIntentId === '' || paymentIntentId.length > 255) continue;
        if (warning.code === 'payment_capture_failed') {
          if (typeof holdReleased !== 'boolean') continue;
          kept.push({ code: warning.code, clientPaymentId, paymentIntentId, holdReleased });
        } else kept.push({ code: warning.code, clientPaymentId, paymentIntentId });
        break;
      }
      default:
        continue;
    }
  }
  return kept;
}
