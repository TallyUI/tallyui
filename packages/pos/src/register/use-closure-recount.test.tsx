import { act, renderHook } from '@testing-library/react';
import type { ClosureReads, SyncContext, TallyConnector } from '@tallyui/core';
import { describe, expect, it, vi } from 'vitest';
import { useClosureRecount, type RecountResult } from './use-closure-recount';

const context: SyncContext = { connectorId: 'fake', baseUrl: 'https://store.test', headers: {} };
const input = { counted: { cash: 100, stripe: 200 }, reason: 'Found a note' };
const approval = { username: 'manager', password: 'test-password' };
const refused = { refused: 'approval_required' } as const;

function setup() {
  const send = vi.fn<ClosureReads['recount']>().mockResolvedValue({});
  const connector = { closures: { recount: send } } as unknown as TallyConnector;
  const { result } = renderHook(() => useClosureRecount(connector, context));
  return { send, result, ids: () => send.mock.calls.map(([, , request]) => request.correctionId) };
}

describe('useClosureRecount', () => {
  it('U1: does not offer recount without closures or context', () => {
    expect(renderHook(() => useClosureRecount({} as TallyConnector, context)).result.current.recount).toBeUndefined();
    const connector = { closures: { recount: vi.fn() } } as unknown as TallyConnector;
    expect(renderHook(() => useClosureRecount(connector, null)).result.current.recount).toBeUndefined();
  });
  it('U2: credentials and tender order do not change the id on retry', async () => {
    const { send, result, ids } = setup();
    send.mockResolvedValueOnce(refused);
    await act(async () => { expect(await result.current.recount!('c1', input)).toEqual(refused); });
    await act(async () => { await result.current.recount!('c1', { ...input, counted: { stripe: 200, cash: 100 }, approval }); });
    expect(send.mock.calls[0][2].approval).toBeUndefined();
    expect(send.mock.calls[1][2].approval).toEqual(approval);
    expect(ids()[1]).toBe(ids()[0]);
  });
  it('U3: changing counted after a refusal starts a new correction', async () => {
    const { send, result, ids } = setup();
    send.mockResolvedValueOnce(refused);
    await act(async () => { await result.current.recount!('c1', input); });
    await act(async () => { await result.current.recount!('c1', { ...input, counted: { ...input.counted, cash: 101 } }); });
    expect(ids()[1]).not.toBe(ids()[0]);
  });
  it('U4: identical input after success starts a new correction', async () => {
    const { result, ids } = setup();
    await act(async () => { await result.current.recount!('c1', input); });
    await act(async () => { await result.current.recount!('c1', input); });
    expect(ids()[1]).not.toBe(ids()[0]);
  });
  it('U5: propagates rejection and keeps the id for replay', async () => {
    const { send, result, ids } = setup();
    const offline = new Error('offline');
    send.mockRejectedValueOnce(offline);
    await act(async () => { await expect(result.current.recount!('c1', input)).rejects.toBe(offline); });
    expect(result.current.busy).toBe(false);
    await act(async () => { await result.current.recount!('c1', input); });
    expect(ids()[1]).toBe(ids()[0]);
  });
  it('U6: overlapping calls share the in-flight promise until it settles', async () => {
    const { send, result } = setup();
    let resolve!: (value: RecountResult) => void;
    send.mockReturnValueOnce(new Promise(done => { resolve = done; }));
    let first!: Promise<RecountResult>, second!: Promise<RecountResult>;
    act(() => { first = result.current.recount!('c1', input); });
    act(() => { second = result.current.recount!('c1', input); });
    expect(send).toHaveBeenCalledTimes(1);
    expect(second).toBe(first);
    expect(result.current.busy).toBe(true);
    await act(async () => { resolve(refused); expect(await Promise.all([first, second])).toEqual([refused, refused]); });
    expect(result.current.busy).toBe(false);
  });
  it('U7: passes the input and lowercase id to the store without exposing credentials', async () => {
    const { send, result } = setup();
    await act(async () => { await result.current.recount!('c1', { ...input, approval }); });
    expect(send).toHaveBeenCalledExactlyOnceWith(context, 'c1', { ...input, approval,
      correctionId: expect.stringMatching(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/) });
    expect(JSON.stringify(result.current)).not.toContain(approval.password);
  });
  it('U8: rejects a different pending input without changing the first correction id', async () => {
    const { send, result, ids } = setup();
    let resolve!: (value: RecountResult) => void;
    send.mockReturnValueOnce(new Promise(done => { resolve = done; }));
    let first!: Promise<RecountResult>;
    act(() => { first = result.current.recount!('c1', input); });
    await expect(result.current.recount!('c2', input)).rejects.toThrow('A recount is already in flight');
    await expect(result.current.recount!('c1', { ...input, counted: { cash: 101 } })).rejects.toThrow('A recount is already in flight');
    expect(send).toHaveBeenCalledTimes(1);
    expect(result.current.busy).toBe(true);
    await act(async () => { resolve(refused); expect(await first).toEqual(refused); });
    expect(result.current.busy).toBe(false);
    await act(async () => { await result.current.recount!('c1', input); });
    expect(ids()[1]).toBe(ids()[0]);
  });
});
