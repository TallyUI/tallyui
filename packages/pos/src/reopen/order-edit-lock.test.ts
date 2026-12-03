import { describe, expect, it } from 'vitest';
import type { OrderReopenEnvelope } from '@tallyui/core';
import type { CommandTransport, TransportOutcome } from '../outbox/types';
import { orderEditLock } from './order-edit-lock';
import { sendOrderReopen } from './send-order-reopen';

const base = { online: true, storageDegraded: false, storeOrderId: 'order-1', rows: [] };
const row = (syncStatus: 'pending' | 'applied' | 'rejected', code?: string, storeOrderId: string | null = 'order-1') =>
  ({ syncStatus, ...(storeOrderId === null ? {} : { storeOrderId }), ...(code ? { error: { code, message: code } } : {}) });

describe('orderEditLock (ADR-100 d5, d9)', () => {
  it('(k1) is unlocked online, storage fine and no rows', () => {
    expect(orderEditLock(base)).toBeNull();
  });

  it('(k2) locks offline before storage', () => {
    expect(orderEditLock({ ...base, online: false })).toBe('offline');
    expect(orderEditLock({ ...base, storageDegraded: true })).toBe('storage');
    expect(orderEditLock({ ...base, online: false, storageDegraded: true })).toBe('offline');
  });

  it('(k3) locks on a pending reopened sale of this order only', () => {
    expect(orderEditLock({ ...base, rows: [row('pending')] })).toBe('reopen');
    expect(orderEditLock({ ...base, rows: [row('pending', undefined, 'order-2')] })).toBeNull();
  });

  it('(k4) locks on a requeueable rejection, not on one that needs a fresh reopen', () => {
    expect(orderEditLock({ ...base, rows: [row('rejected', 'server_error')] })).toBe('reopen');
    expect(orderEditLock({ ...base, rows: [row('rejected', 'revision_conflict')] })).toBeNull();
    expect(orderEditLock({ ...base, rows: [row('rejected', 'reopen_required')] })).toBeNull();
  });

  it('(k5) is unlocked by an applied row', () => {
    expect(orderEditLock({ ...base, rows: [row('applied')] })).toBeNull();
  });

  it('(k6) locks while a reopen of this order is in flight, and clears after it settles', async () => {
    let resolve!: (outcome: TransportOutcome) => void;
    const transport: CommandTransport<OrderReopenEnvelope> = { send: () => new Promise((done) => { resolve = done; }) };
    const envelope: OrderReopenEnvelope = {
      id: '019d0e2e-0000-7000-8000-0000000000e1', type: 'order.reopen', version: 1, createdAt: '2026-12-03T10:00:00.000Z',
      deviceId: 'till-1', attempt: 1,
      payload: { orderId: 'order-1', baseRevision: 'r1', cashierRef: '7', registerId: 'register-1', createdAt: '2026-12-03T10:00:00.000Z' },
    };
    const sent = sendOrderReopen(transport, envelope);
    expect(orderEditLock(base)).toBe('reopen');
    expect(orderEditLock({ ...base, storeOrderId: 'order-2' })).toBeNull();
    resolve({ kind: 'retry', reason: 'network' });
    await sent;
    expect(orderEditLock(base)).toBeNull();
  });

  it('(k7) is unlocked by a pending new sale with no storeOrderId', () => {
    expect(orderEditLock({ ...base, rows: [row('pending', undefined, null)] })).toBeNull();
  });

  it('(k8) locks while this till holds the reopened sale, after offline', () => {
    expect(orderEditLock({ ...base, heldHere: true })).toBe('held');
    expect(orderEditLock({ ...base, heldHere: true, rows: [row('pending')] })).toBe('held');
    expect(orderEditLock({ ...base, heldHere: false })).toBeNull();
    expect(orderEditLock({ ...base, heldHere: true, online: false })).toBe('offline');
  });
});
