import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { useLayoutEffect } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRxDatabase, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import type { RegisterCommandEnvelope } from '@tallyui/core';
import { createOrderBuilder } from '../order/order-builder';
import { finalizeOrder, posOrderCollection, uuidv7 } from '../pos-order';
import { registerCommandCollection, type RegisterCommand, type RegisterCommandCollection } from '../register/register-commands';
import { registerSessionCreator } from '../register/schemas';
import { createBackendNotFound } from './backend-not-found';
import type { CommandTransport, OutboxState } from './types';
import { useRegisterOutbox, type UseRegisterOutboxOptions } from './use-register-outbox';

const databases: RxDatabase[] = [];
async function collection(): Promise<RegisterCommandCollection> {
  const db = await createRxDatabase({ name: `registeroutbox${uuidv7().replaceAll('-', '')}`,
    storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }), multiInstance: false });
  databases.push(db);
  const { register_commands } = await db.addCollections({ register_commands: registerCommandCollection() });
  return register_commands;
}
function command(seq: number): RegisterCommand {
  return { key: `session.open:register-${seq}`, registerId: 'register-1', seq, commandId: uuidv7(),
    type: 'register.session.open', version: 1, payload: { sessionId: `session-${seq}`, registerId: 'register-1', countedFloatMinor: 0 },
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), syncStatus: 'pending' };
}
const send = vi.fn<CommandTransport<RegisterCommandEnvelope>['send']>();
const transport = vi.fn(() => ({ send }));
function options(commands: RegisterCommandCollection | null): UseRegisterOutboxOptions {
  return { commands, deviceId: 'device-1', transport };
}
afterEach(async () => {
  cleanup();
  for (const db of databases.splice(0)) await db.close();
  send.mockReset(); transport.mockClear();
});

describe('useRegisterOutbox', () => {
  it('requeue resends a rejected command; without commands it resolves to 0', async () => {
    const view = renderHook((props: UseRegisterOutboxOptions) => useRegisterOutbox(props), { initialProps: options(null) });
    expect(await act(() => view.result.current.requeue())).toBe(0);
    const commands = await collection();
    const rejected = { ...command(1), syncStatus: 'rejected' as const, error: { code: 'unsupported_version', message: 'x' } };
    await commands.insert(rejected);
    send.mockImplementation(async (batch) => ({ kind: 'results', results: batch.map(({ id }) => ({ id, status: 'applied' })) }));
    view.rerender(options(commands));
    expect(await act(() => view.result.current.requeue())).toBe(1);
    await waitFor(async () => expect((await commands.findOne(rejected.key).exec())?.syncStatus).toBe('applied'));
  });

  it("passes sessions through: an abandoned session's refused open does not block", async () => {
    const commands = await collection();
    const { register_sessions: sessions } = await commands.database.addCollections({ register_sessions: registerSessionCreator() });
    const error = { code: 'register_session_already_open', message: 'already open' };
    const refused = { ...command(1), syncStatus: 'rejected' as const, error };
    const pending = command(2);
    await commands.bulkInsert([refused, pending]);
    await sessions.insert({ id: 'session-1', register_id: 'register-1', status: 'abandoned',
      opened_at_gmt: new Date().toISOString(), counted_float_minor: 0 });
    send.mockImplementation(async (batch) => ({ kind: 'results', results: batch.map(({ id }) => ({ id, status: 'applied' })) }));
    renderHook(() => useRegisterOutbox({ ...options(commands), sessions }));
    await waitFor(async () => expect((await commands.findOne(pending.key).exec())?.syncStatus).toBe('applied'));
    expect(send.mock.calls.map(([batch]) => batch.map(({ id }) => id))).toEqual([[pending.commandId]]);
    expect((await commands.findOne(refused.key).exec())?.toJSON()).toMatchObject({ syncStatus: 'rejected', error });
  });

  it('resends a refused command when reopened over the same collection', async () => {
    const commands = await collection();
    const pending = command(1);
    await commands.insert(pending);
    send.mockResolvedValueOnce({ kind: 'refused', status: 403, reason: 'status_403' })
      .mockImplementation(async (batch) => ({ kind: 'results', results: batch.map(({ id }) => ({ id, status: 'applied' })) }));
    const first = renderHook(() => useRegisterOutbox(options(commands)));
    await waitFor(() => expect(first.result.current.state.refused).toEqual({ status: 403, reason: 'status_403' }));
    expect(send).toHaveBeenCalledTimes(1);
    expect((await commands.findOne(pending.key).exec())?.syncStatus).toBe('pending');
    first.unmount();

    const reopened = renderHook(() => useRegisterOutbox(options(commands)));
    await waitFor(() => expect(reopened.result.current.state.pending).toBe(0));
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls.map(([batch]) => batch[0].id)).toEqual([pending.commandId, pending.commandId]);
    expect((await commands.findOne(pending.key).exec())?.syncStatus).toBe('applied');
  });

  it('stays idle without commands, then stops the old collection and starts a new one', async () => {
    const first = await collection();
    const second = await collection();
    const pending = command(2);
    await second.insert(pending);
    send.mockImplementation(async (batch) => ({ kind: 'results', results: batch.map(({ id }) => ({ id, status: 'applied' })) }));
    const view = renderHook((props: UseRegisterOutboxOptions) => useRegisterOutbox(props), { initialProps: options(null) });
    expect(view.result.current.state).toEqual({ pending: 0, sending: false });
    expect(transport).not.toHaveBeenCalled();

    view.rerender(options(first));
    await waitFor(() => expect(transport).toHaveBeenCalledTimes(1));
    view.rerender(options(second));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    expect(send.mock.calls[0][0][0].id).toBe(pending.commandId);
    await act(async () => { await second.insert(command(4)); });
    await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    await act(async () => { await first.insert(command(1)); });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(send).toHaveBeenCalledTimes(2);
    view.unmount();
    await second.insert(command(3));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('a new device id restarts the outbox and sends with it', async () => {
    const commands = await collection();
    send.mockImplementation(async (batch) => ({ kind: 'results', results: batch.map(({ id }) => ({ id, status: 'applied' })) }));
    const view = renderHook((props: UseRegisterOutboxOptions) => useRegisterOutbox(props), { initialProps: options(commands) });
    const first = command(1);
    await act(async () => { await commands.insert(first); });
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    expect(send.mock.calls[0][0][0]).toMatchObject({ id: first.commandId, deviceId: 'device-1' });
    await waitFor(() => expect(view.result.current.state.pending).toBe(0));

    view.rerender({ ...options(commands), deviceId: 'device-2' });
    const second = command(2);
    await act(async () => { await commands.insert(second); });
    await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    expect(send.mock.calls[1][0][0]).toMatchObject({ id: second.commandId, deviceId: 'device-2' });
    expect(transport).toHaveBeenCalledTimes(2);
  });

  it('the latest isEnabled and onResult are used without a restart', async () => {
    const commands = await collection();
    const pending = command(1);
    await commands.insert(pending);
    const first = vi.fn();
    const second = vi.fn();
    send.mockImplementation(async (batch) => ({ kind: 'results', results: batch.map(({ id }) => ({ id, status: 'applied' })) }));
    const view = renderHook((props: UseRegisterOutboxOptions) => useRegisterOutbox(props), {
      initialProps: { ...options(commands), isEnabled: (): boolean => false, onResult: first },
    });
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)); });
    expect(send).not.toHaveBeenCalled();

    view.rerender({ ...options(commands), isEnabled: () => true, onResult: second });
    await act(() => view.result.current.flush());
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    expect(second).toHaveBeenCalledWith(expect.objectContaining({ commandId: pending.commandId }),
      { id: pending.commandId, status: 'applied' });
    expect(first).not.toHaveBeenCalled();
    expect(transport).toHaveBeenCalledTimes(1);
  });

  /** Till orders with one pending sale of session-1, and a closing report of it. */
  async function pendingSale() {
    const commands = await collection();
    const { pos_orders: orders } = await commands.database.addCollections({ pos_orders: posOrderCollection() });
    const builder = createOrderBuilder({ currency: 'EUR', taxContext: { pricesIncludeTax: false, getTaxRatePpm: () => 0 } });
    builder.addLine({ productId: 'shirt', name: 'Shirt', unitPrice: { amount: 1200, currency: 'EUR' } });
    builder.addPayment({ method: 'cash', amountMinor: 1200 });
    const order = { ...finalizeOrder(builder.getSnapshot(), { recordId: uuidv7(), now: new Date() }), sessionId: 'session-1' };
    await orders.insert(order);
    const closure: RegisterCommand = { ...command(1), key: 'closure.submit:register-1', type: 'register.closure.submit' };
    await commands.insert(closure);
    send.mockImplementation(async (batch) => ({ kind: 'results', results: batch.map(({ id }) => ({ id, status: 'applied' })) }));
    const answer = () => act(async () => { await (await orders.findOne(order.id).exec())!.incrementalPatch({ syncStatus: 'applied' }); });
    return { commands, orders, closure, answer };
  }
  const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)); });

  it('H1 sends nothing while the orders open, then starts and waits for the sale', async () => {
    const { commands, orders, closure, answer } = await pendingSale();
    const backendNotFound = createBackendNotFound();
    const opening: UseRegisterOutboxOptions = { ...options(commands), closureWaitsForSales: { orders: null, backendNotFound } };
    const view = renderHook((props: UseRegisterOutboxOptions) => useRegisterOutbox(props), { initialProps: opening });
    await settle();
    await act(() => view.result.current.flush());
    expect(view.result.current.state).toEqual({ pending: 0, sending: false });
    expect(transport).not.toHaveBeenCalled();
    view.rerender({ ...options(commands), closureWaitsForSales: { orders, backendNotFound } });
    await waitFor(() => expect(view.result.current.state).toMatchObject({ pending: 1, sending: false, closureWaitsForSales: 1 }));
    expect(transport).toHaveBeenCalledTimes(1);
    expect(send).not.toHaveBeenCalled();
    await answer();
    await waitFor(() => expect(view.result.current.state.pending).toBe(0));
    expect(send.mock.calls.map(([batch]) => batch.map(({ id }) => id))).toEqual([[closure.commandId]]);
  });

  it('H2 a new option object with the same orders does not restart the outbox; other orders do', async () => {
    const [first, second] = [await pendingSale(), await pendingSale()];
    const backendNotFound = createBackendNotFound();
    const props = (orders: typeof first.orders) => ({ ...options(first.commands), closureWaitsForSales: { orders, backendNotFound } });
    const view = renderHook((next: UseRegisterOutboxOptions) => useRegisterOutbox(next), { initialProps: props(first.orders) });
    await waitFor(() => expect(view.result.current.state.closureWaitsForSales).toBe(1));
    view.rerender(props(first.orders));
    await settle();
    expect(transport).toHaveBeenCalledTimes(1);
    view.rerender(props(second.orders));
    await waitFor(() => expect(view.result.current.state.closureWaitsForSales).toBe(1));
    expect(transport).toHaveBeenCalledTimes(2);
    await first.answer();
    await settle();
    expect(send).not.toHaveBeenCalled();
    await second.answer();
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
  });

  it('R14 with other orders the state and flush belong to the new outbox, also before the effect ran', async () => {
    const [first, second] = [await pendingSale(), await pendingSale()];
    const backendNotFound = createBackendNotFound();
    const renders: Array<{ orders: typeof first.orders; state: OutboxState }> = [];
    const early: Array<Promise<void>> = [];
    const view = renderHook(({ orders }: { orders: typeof first.orders }) => {
      const result = useRegisterOutbox({ ...options(first.commands), closureWaitsForSales: { orders, backendNotFound } });
      renders.push({ orders, state: result.state });
      // A layout effect runs before the hook's own effect: the old outbox is still there.
      // eslint-disable-next-line react-hooks/exhaustive-deps
      useLayoutEffect(() => { if (orders === second.orders) early.push(result.flush()); }, [orders]);
      return result;
    }, { initialProps: { orders: first.orders } });
    await waitFor(() => expect(view.result.current.state.closureWaitsForSales).toBe(1));
    await settle();
    const ofFirst = vi.spyOn(first.orders.storageInstance, 'query');
    view.rerender({ orders: second.orders });
    expect(renders.find(({ orders }) => orders === second.orders)?.state).toEqual({ pending: 0, sending: false });
    expect(early).toHaveLength(1);
    await act(() => early[0]);
    await waitFor(() => expect(view.result.current.state.closureWaitsForSales).toBe(1));
    await settle();
    const ofSecond = vi.spyOn(second.orders.storageInstance, 'query');
    await act(() => view.result.current.flush());
    expect(ofSecond).toHaveBeenCalled();
    expect(ofFirst).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
    await second.answer();
    await waitFor(() => expect(view.result.current.state.pending).toBe(0));
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('H3 without the option a closing report is sent with its sale still pending', async () => {
    const { commands, closure } = await pendingSale();
    const view = renderHook(() => useRegisterOutbox(options(commands)));
    await waitFor(() => expect(view.result.current.state.pending).toBe(0));
    expect(send.mock.calls.map(([batch]) => batch.map(({ id }) => id))).toEqual([[closure.commandId]]);
    expect(view.result.current.state).not.toHaveProperty('closureWaitsForSales');
  });

  it('flushes without a collection as a no-op', async () => {
    const view = renderHook(() => useRegisterOutbox(options(null)));
    await act(async () => { await view.result.current.flush(); });
    expect(view.result.current.state).toEqual({ pending: 0, sending: false });
    expect(transport).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });
});
