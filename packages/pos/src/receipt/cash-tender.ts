import type { Payment } from '../order/types';
import type { ReceiptData } from './types';

/** Only live orders have a pool of change to assign, last cash leg first as in finalizeOrder. */
export function cashTenders(legs: readonly Pick<Payment, 'method' | 'amountMinor' | 'tenderedMinor' | 'changeMinor'>[], unrecordedChangeMinor?: number) {
  const tenders: ReceiptData['payments'][number]['tender'][] = legs.map(() => undefined);
  for (let i = legs.length - 1; i >= 0; i--) {
    const leg = legs[i];
    if (leg.method !== 'cash') continue;
    let { amountMinor: paidMinor, tenderedMinor, changeMinor = 0 } = leg;
    if (tenderedMinor === undefined) {
      if (unrecordedChangeMinor === undefined) continue;
      tenderedMinor = paidMinor;
      changeMinor = Math.min(unrecordedChangeMinor, tenderedMinor);
      paidMinor -= changeMinor;
      unrecordedChangeMinor -= changeMinor;
    }
    if (tenderedMinor > 0 && tenderedMinor === paidMinor + changeMinor) {
      tenders[i] = { paidMinor, tenderedMinor, changeMinor };
    }
  }
  return tenders;
}

export function changeLeftMinor(receipt: ReceiptData): number {
  return Math.max(0, receipt.changeDueMinor - receipt.payments.reduce((sum, p) => sum + (p.tender?.changeMinor ?? 0), 0));
}
