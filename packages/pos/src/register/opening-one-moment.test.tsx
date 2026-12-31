import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createRxDatabase, type RxCollection, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { addPosOrderCollection } from '../pos-order/open';
import type { PosOrder } from '../pos-order/types';
import { ensureRegister } from './register-document';
import { cashMovementSchema, closureSchema, registerSessionCreator } from './schemas';
import { businessDayOf, openSession, type CashMovementCollection, type ClosureCollection, type RegisterSessionCollection } from './session-store';
import { useRegisterSession } from './use-register-session';

let db: RxDatabase<{
  register_sessions: RegisterSessionCollection; cash_movements: CashMovementCollection;
  closures: ClosureCollection; pos_orders: RxCollection<PosOrder>;
}>;
beforeEach(async () => {
  const created: RxDatabase = await createRxDatabase({
    name: `onemoment${Math.random().toString(36).slice(2)}`,
    storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }), multiInstance: false,
  });
  await created.addCollections({
    register_sessions: registerSessionCreator(), cash_movements: { schema: cashMovementSchema }, closures: { schema: closureSchema },
  });
  await addPosOrderCollection(created);
  db = created as unknown as typeof db;
  await ensureRegister(db.register_sessions, 'web');
});
afterEach(async () => {
  cleanup();
  vi.restoreAllMocks();
  await db.remove();
});

it('O1 a register opened at the store midnight gets the day of its own opening time', async () => {
  const zone = 'Pacific/Auckland';
  const before = '2026-12-27T10:59:59.999Z'; // 23:59:59.999 on the 27th in Auckland.
  const after = '2026-12-27T11:00:00.001Z';
  expect([businessDayOf(before, zone), businessDayOf(after, zone)]).toEqual(['2026-12-27', '2026-12-28']);
  const { result } = renderHook(() => useRegisterSession({
    sessions: db.register_sessions, movements: db.cash_movements, closures: db.closures, orders: db.pos_orders, register: db.register_sessions,
    storeKey: 'store', registerId: 'register', enabled: true, actor: { id: '7', name: 'Pat' },
    timezone: zone, softwareVersion: '1.0.0', tenderInProgress: false, drafts: null, liveSale: null,
  }));
  await waitFor(() => expect(result.current.loading).toBe(false));
  // The clock check reads the clock first, then the opening does. The clock passes midnight right after that.
  let reads = 0;
  vi.spyOn(Date.prototype, 'toISOString').mockImplementation(() => (reads++ < 2 ? before : after));
  await act(() => result.current.actions.openSession({ expectedFloatMinor: 10000, countedFloatMinor: 10000 }));
  vi.restoreAllMocks();
  const [row] = await db.register_sessions.find({ selector: { status: 'open' } }).exec();
  expect(row.business_day).toBe(businessDayOf(row.opened_at_gmt, zone));
  expect(row.business_day).toBe('2026-12-27');
  expect(row.opened_at_gmt).toBe(before);
});

it('O2 the store dates an opening without openedAt now, and one with it at that moment', async () => {
  const input = { storeKey: 'store', expectedFloatMinor: null, countedFloatMinor: 0, openedBy: '7', businessDay: { year: 2026, month: 12, day: 27 } };
  const from = Date.now();
  const now = await openSession(db.register_sessions, { ...input, registerId: 'a' });
  const at = new Date(now.opened_at_gmt).getTime();
  expect(at).toBeGreaterThanOrEqual(from);
  expect(at).toBeLessThanOrEqual(Date.now());
  const openedAt = '2026-12-27T10:59:59.999Z';
  expect((await openSession(db.register_sessions, { ...input, registerId: 'b', openedAt })).opened_at_gmt).toBe(openedAt);
});
