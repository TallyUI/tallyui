import type { useSale } from '@tallyui/pos';

export function refusalOf(sale: ReturnType<typeof useSale>, id: string) {
  const refusal = sale.voidRefusal(id);
  return refusal === 'earlier_session' ? undefined : refusal;
}

export function voidLeg(sale: ReturnType<typeof useSale>, id: string) {
  return sale.isEarlierCash(id) ? sale.voidEarlierCash(id) : sale.voidTender(id);
}
