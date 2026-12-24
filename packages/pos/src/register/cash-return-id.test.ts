import { expect, it } from 'vitest';
import { createUuidv7, isUuid, uuidv7 } from '../pos-order/uuidv7';
import { cashReturnId, isCashReturnId } from './cash-return-id';

it('E4 makes stable, distinct version 8 ids for each payment and attempt', () => {
  const next = createUuidv7({ now: () => 1700000000000 });
  const upper = 'ABCDEF12-3456-4ABC-BDEF-0123456789AB';
  const ids = [crypto.randomUUID(), uuidv7(), upper, '', 'leg-1', next(), next()];
  const seen = new Set<string>();
  for (const id of ids) {
    for (const attempt of [0, 15]) {
      const result = cashReturnId(id, attempt);
      expect(isUuid(result)).toBe(true);
      expect(isCashReturnId(result)).toBe(true);
      expect(result.slice(14, 16)).toBe(attempt === 0 ? '80' : '8f');
      expect(cashReturnId(id, attempt)).toBe(result);
      if (isUuid(id)) expect(result.slice(16)).toBe(id.slice(16).toLowerCase());
      seen.add(result);
    }
  }
  expect(seen.size).toBe(ids.length * 2);
  expect(cashReturnId(upper, 15)).toBe('abcdef12-3456-8fbc-bdef-0123456789ab');
  expect(cashReturnId('', 0)).toBe('17ed628f-15eb-80d2-87f2-a93d8df05ae8');
  expect(cashReturnId('leg-1', 15)).toBe('6c8bcf87-12f3-8f08-8b87-8d357804d9ce');
  expect(isCashReturnId('00000000-0000-8000-0000-000000000000')).toBe(false);
  for (let i = 0; i < 200; i++) {
    expect(isCashReturnId(crypto.randomUUID())).toBe(false);
    expect(isCashReturnId(uuidv7())).toBe(false);
  }
});
