import { expect, it } from 'vitest';
import type { RegisterCommand } from '../register/register-commands';
import { closureSending } from './register-outbox';

const row = (seq: number, type: string, sessionId: string, syncStatus: string, code?: string, change: Record<string, unknown> = {}) => ({
  key: `${{ 'register.session.open': 'session.open', 'register.closure.submit': 'closure.submit' }[type] ?? `row-${seq}`}:${sessionId}`,
  seq, type, registerId: 'r1', syncStatus, payload: { sessionId }, ...(code ? { error: { code, message: 'No' } } : {}), ...change,
}) as unknown as RegisterCommand;
const opening = (seq: number, sessionId: string, status: string, code?: string, change?: Record<string, unknown>) => row(seq, 'register.session.open', sessionId, status, code, change);
const closing = (seq: number, sessionId: string, status: string, code?: string, change?: Record<string, unknown>) => row(seq, 'register.closure.submit', sessionId, status, code, change);
const movement = (seq: number, status: string, code?: string, change?: Record<string, unknown>) => row(seq, 'register.movement.record', 's2', status, code, change);

const closure = { id: 's2', session_id: 's2', register_id: 'r1' };
const ask = (rows: RegisterCommand[], sessions: Array<{ id: string; status: string }> = []) => closureSending(closure, rows, sessions);

it('CNS1 the store has applied it: nothing to say', () => {
  expect(ask([opening(1, 's2', 'applied'), closing(2, 's2', 'applied')])).toBeUndefined();
});

it('CNS2 not sent yet: waiting', () => {
  expect(ask([opening(1, 's2', 'applied'), closing(2, 's2', 'pending')])).toBe('waiting');
});

it.each([['CNS3', 'invalid_payload'], ['CNS4', 'register_approval_required'], ['CNS5', 'register_session_superseded'], ['CNS6', 'register_command_dropped']])(
  '%s the store refused it with %s: refused', (_, code) => {
    expect(ask([opening(1, 's2', 'applied'), closing(2, 's2', 'rejected', code)])).toBe('refused');
  });

it('CNS7 its opening was refused, so it is held back: refused', () => {
  expect(ask([opening(1, 's2', 'rejected', 'invalid_payload'), closing(2, 's2', 'pending')])).toBe('refused');
});

it('CNS8 a cash movement before it was refused: refused', () => {
  expect(ask([opening(1, 's2', 'applied'), movement(2, 'rejected', 'invalid_payload'), closing(3, 's2', 'pending')])).toBe('refused');
});

it('CNS9 an earlier closing was refused for its approval: refused', () => {
  expect(ask([closing(1, 's1', 'rejected', 'register_approval_invalid'), opening(2, 's2', 'applied'), closing(3, 's2', 'pending')])).toBe('refused');
});

it('CNS10 the refused row comes after it: waiting', () => {
  expect(ask([closing(2, 's2', 'pending'), opening(3, 's3', 'rejected', 'invalid_payload')])).toBe('waiting');
});

it('CNS11 rows in any order: the number counts, not the place in the list', () => {
  expect(ask([closing(3, 's2', 'pending'), movement(2, 'rejected', 'invalid_payload')])).toBe('refused');
});

it.each([['CNS12', 'register_command_dropped'], ['CNS13', 'register_session_superseded'], ['CNS14', 'register_session_abandoned']])(
  '%s an earlier row refused with %s stops nothing: waiting', (_, code) => {
    expect(ask([movement(1, 'rejected', code), closing(2, 's2', 'pending')])).toBe('waiting');
  });

it('CNS15 an earlier movement refused for its approval stops only closings, this one too: refused', () => {
  expect(ask([movement(1, 'rejected', 'register_approval_required'), closing(2, 's2', 'pending')])).toBe('refused');
});

it('CNS16 an opening refused as already open: refused, but not once that session was abandoned', () => {
  const rows = [opening(1, 's1', 'rejected', 'register_session_already_open'), closing(2, 's2', 'pending')];
  expect(ask(rows, [{ id: 's1', status: 'conflict' }])).toBe('refused');
  expect(ask(rows, [{ id: 's1', status: 'abandoned' }])).toBe('waiting');
});

it('CNS17 another register\'s refusal is not this one\'s', () => {
  expect(ask([opening(1, 's9', 'rejected', 'invalid_payload', { registerId: 'r2' }), closing(2, 's2', 'pending')])).toBe('waiting');
});

it('CNS18 no row for it yet, its session is being sent: waiting, or refused when the opening was', () => {
  expect(ask([opening(1, 's2', 'applied')])).toBe('waiting');
  expect(ask([opening(1, 's2', 'pending')])).toBe('waiting');
  expect(ask([opening(1, 's2', 'rejected', 'invalid_payload')])).toBe('refused');
});

it('CNS19 closed before the till sent its registers to the store: nothing to say', () => {
  expect(ask([])).toBeUndefined();
  expect(ask([opening(1, 's3', 'rejected', 'invalid_payload')])).toBeUndefined();
});
