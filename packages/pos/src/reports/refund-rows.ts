import type { ReportRefund } from './types';

export function refundRowAmount({ kind, amountMinor }: Pick<ReportRefund, 'kind' | 'amountMinor'>): number | undefined {
  if (!Number.isSafeInteger(amountMinor)) return undefined;
  if ((kind === undefined && amountMinor >= 0) || (kind === 'correction' && amountMinor <= 0)) {
    return amountMinor === 0 ? 0 : amountMinor;
  }
  return undefined;
}
