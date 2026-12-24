import { fnv1a32 } from '@tallyui/core';
import { isUuid } from '../pos-order/uuidv7';

export function cashReturnId(paymentId: string, attempt: number): string {
  const tag = '8' + attempt.toString(16);
  if (isUuid(paymentId)) {
    const id = paymentId.toLowerCase();
    return id.slice(0, 14) + tag + id.slice(16);
  }
  const hex = [0, 1, 2, 3].map((n) => fnv1a32(`${n}:${paymentId}`, { pad: true })).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${tag}${hex.slice(14, 16)}-8${hex.slice(17, 20)}-${hex.slice(20)}`;
}

export function isCashReturnId(id: string): boolean {
  return isUuid(id) && id[14] === '8';
}
