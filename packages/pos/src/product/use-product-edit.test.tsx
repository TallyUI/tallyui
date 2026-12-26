import { afterEach, describe, expect, it, vi } from 'vitest';
import { Suspense, useEffect, useLayoutEffect, useState } from 'react';
import { act, render, renderHook } from '@testing-library/react';
import { ProductEditPricesChangedError, type Cashier, type ProductEdit, type ProductEditChange, type ProductEditField, type ProductEditResult, type ProductEditSnapshot, type SyncContext } from '@tallyui/core';
import { useProductEdit, type ProductEditCell, type ProductEditValue, type UseProductEditOptions } from './use-product-edit';

const context: SyncContext = { connectorId: 'fake', baseUrl: 'https://store.test', headers: {} };
const cashier: Cashier = { id: '1', name: 'Ana', permissions: ['editProducts'] };
const target = { productId: 'p1', variantId: 'v1' };
const targetOf = () => ({ ...target });
const doc = { amount: 1800 };
const original = { basePrice: { amount: 1800, currency: 'EUR', taxInclusive: false } };
const fresh = { basePrice: { ...original.basePrice, amount: 2000 } };
const idle = { phase: 'idle', snapshot: null, notice: null };
const catalogue = {
  ...original,
  stockOnHand: { quantity: 3 },
  name: { value: 'Mug' },
  sku: { value: 'MUG-1' },
  barcode: { value: '4006381333931' },
  status: { value: 'publish', options: [{ value: 'publish', label: 'Published', leavesTill: false }] },
  categories: { ids: ['c1', 'c2'], options: [{ id: 'c1', name: 'Cups' }, { id: 'c2', name: 'Gifts' }, { id: 'c3', name: 'Sale' }], label: 'Categories' },
  meta: { values: { origin: 'Italy' }, locked: ['gallery'], lockedPrefixes: ['_'] },
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((accept, fail) => { resolve = accept; reject = fail; });
  return { promise, resolve, reject };
}

function setup() {
  const reading = deferred<ProductEditSnapshot | null>();
  const saving = deferred<ProductEditResult>();
  const read = vi.fn<ProductEdit['read']>().mockReturnValue(reading.promise);
  const update = vi.fn<ProductEdit['update']>().mockReturnValue(saving.promise);
  const productEdit = { read, update };
  const { result, rerender, unmount } = renderHook((overrides: Partial<UseProductEditOptions> = {}) =>
    useProductEdit({ productEdit, context, cashier, targetOf, ...overrides }));
  const state = () => result.current!.stateOf(target);
  const open = (field: ProductEditField = 'basePrice') => act(() => { result.current!.open(target, field); });
  const commit = (field: ProductEditField, to: ProductEditValue) => act(() => { result.current!.commit(target, field, to); });
  async function opened(snapshot: ProductEditSnapshot = original, field: ProductEditField = 'basePrice') {
    open(field);
    await act(async () => reading.resolve(snapshot));
  }
  return { result, rerender, unmount, state, open, opened, commit, reading, saving, read, update };
}

describe('useProductEdit', () => {
  afterEach(() => { vi.useRealTimers(); });

  it('P1 gates editing on the surface, context and an explicit cashier grant', () => {
    const productEdit = { read: vi.fn(), update: vi.fn() };
    const options: UseProductEditOptions = { productEdit, context, cashier, targetOf };
    const { result, rerender } = renderHook(useProductEdit, { initialProps: options });
    for (const override of [{ productEdit: undefined }, { context: null }, { cashier: null }, { cashier: { ...cashier, permissions: [] } }]) {
      rerender({ ...options, ...override });
      expect(result.current).toBeNull();
    }
    rerender(options);
    expect(result.current?.targetOf).toBe(targetOf);
  });

  it('P2 reads once and moves from idle through reading to open', async () => {
    const edit = setup();
    expect(edit.state()).toEqual(idle);
    const before = edit.result.current;
    edit.open();
    expect(edit.read).toHaveBeenCalledExactlyOnceWith(context, target);
    expect(edit.state()).toEqual({ ...idle, phase: 'reading' });
    expect(edit.result.current).not.toBe(before);
    await act(async () => edit.reading.resolve(original));
    expect(edit.state()).toEqual({ phase: 'open', snapshot: original, notice: null });
    expect(edit.result.current!.stateOf({ productId: target.productId })).toEqual(idle);
  });

  it('P3 reports not_found when the read returns null', async () => {
    const edit = setup();
    edit.open('stockOnHand');
    await act(async () => edit.reading.resolve(null));
    expect(edit.state()).toEqual({ ...idle, notice: { kind: 'refused', field: 'stockOnHand', code: 'not_found' } });
  });

  it('P4 retains the error from a failed read', async () => {
    const edit = setup();
    const error = new Error('offline');
    edit.open();
    await act(async () => edit.reading.reject(error));
    const cell = edit.state();
    expect(cell).toEqual({ ...idle, notice: { kind: 'read_failed', field: 'basePrice', error } });
    expect(cell.notice?.kind === 'read_failed' && cell.notice.error).toBe(error);
  });

  it('P5 sends the base price amount and basis, then adopts the saved snapshot', async () => {
    const edit = setup();
    await edit.opened();
    edit.commit('basePrice', 2000);
    expect(edit.state()).toEqual({ phase: 'saving', snapshot: original, notice: null });
    expect(edit.update).toHaveBeenCalledExactlyOnceWith(context, target, {
      field: 'basePrice', from: 1800, to: 2000, basis: { currency: 'EUR', taxInclusive: false },
    });
    edit.open();
    expect(edit.read).toHaveBeenCalledTimes(1);
    await act(async () => edit.saving.resolve({ status: 'saved', snapshot: fresh }));
    expect(edit.state()).toEqual({ phase: 'open', snapshot: fresh, notice: null });
  });

  it('P6 clears the sale price on its own basis', async () => {
    const edit = setup();
    await edit.opened({ ...original, salePrice: { amount: 900, currency: 'USD', taxInclusive: true } }, 'salePrice');
    edit.commit('salePrice', null);
    expect(edit.update).toHaveBeenCalledExactlyOnceWith(context, target, {
      field: 'salePrice', from: 900, to: null, basis: { currency: 'USD', taxInclusive: true },
    });
  });

  it('P7 uses the snapshot stock count and location, including an absent location', async () => {
    const edit = setup();
    await edit.opened({ stockOnHand: { quantity: 3, location: { id: 'loc-1', name: 'Shop' } } }, 'stockOnHand');
    edit.commit('stockOnHand', 4);
    expect(edit.update).toHaveBeenCalledExactlyOnceWith(context, target, { field: 'stockOnHand', from: 3, to: 4, locationId: 'loc-1' });
    await act(async () => edit.saving.resolve({ status: 'saved', snapshot: { stockOnHand: { quantity: 4 } } }));
    edit.update.mockReturnValueOnce(deferred<ProductEditResult>().promise);
    edit.commit('stockOnHand', 5);
    expect(edit.update).toHaveBeenNthCalledWith(2, context, target, { field: 'stockOnHand', from: 4, to: 5, locationId: null });
  });

  it('P8 turns on stock management from inherit', async () => {
    const edit = setup();
    await edit.opened({ manageStock: { value: 'inherit' } }, 'manageStock');
    edit.commit('manageStock', 'on');
    expect(edit.update).toHaveBeenCalledExactlyOnceWith(context, target, { field: 'manageStock', from: 'inherit', to: 'on' });
  });

  it('P9 leaves an unchanged snapshot price alone even when the doc displayed 1800', async () => {
    const edit = setup();
    const snapshot = { basePrice: { ...original.basePrice, amount: 1750 } };
    await edit.opened(snapshot);
    const before = edit.result.current;
    edit.commit('basePrice', 1750);
    expect(edit.update).not.toHaveBeenCalled();
    expect(edit.result.current).toBe(before);
    expect(edit.state()).toEqual({ phase: 'open', snapshot, notice: null });
  });

  it('P10 sends nothing before open or for a field absent from the snapshot', async () => {
    const edit = setup();
    edit.commit('basePrice', 2000);
    expect(edit.read).not.toHaveBeenCalled();
    await edit.opened();
    edit.commit('stockOnHand', 7);
    expect(edit.update).not.toHaveBeenCalled();
    expect(edit.state()).toEqual({ phase: 'open', snapshot: original, notice: null });
  });

  it('P11 shows already and conflict with the snapshot returned by the store', async () => {
    const edit = setup();
    await edit.opened();
    edit.commit('basePrice', 2000);
    await act(async () => edit.saving.resolve({ status: 'already', snapshot: fresh }));
    expect(edit.state()).toEqual({ phase: 'open', snapshot: fresh, notice: { kind: 'already', field: 'basePrice', snapshot: fresh } });
    const next = deferred<ProductEditResult>();
    edit.update.mockReturnValueOnce(next.promise);
    edit.commit('basePrice', 2250);
    expect(edit.state()).toEqual({ phase: 'saving', snapshot: fresh, notice: null });
    await act(async () => next.resolve({ status: 'conflict', snapshot: original }));
    expect(edit.state()).toEqual({ phase: 'open', snapshot: original, notice: { kind: 'conflict', field: 'basePrice', snapshot: original } });
  });

  it('P12 keeps the snapshot editable after a forbidden write', async () => {
    const edit = setup();
    await edit.opened();
    edit.commit('basePrice', 2000);
    await act(async () => edit.saving.resolve({ status: 'refused', code: 'forbidden' }));
    expect(edit.state()).toEqual({ phase: 'open', snapshot: original, notice: { kind: 'refused', field: 'basePrice', code: 'forbidden' } });
    await act(async () => { edit.commit('basePrice', 2100); });
    expect(edit.update).toHaveBeenCalledTimes(2);
  });

  it('keeps the message and reason on a refused write notice', async () => {
    const edit = setup();
    await edit.opened();
    edit.commit('basePrice', 2000);
    await act(async () => edit.saving.resolve({
      status: 'refused', code: 'invalid', message: 'Sale price too high.', reason: 'sale_not_below_regular',
    }));
    expect(edit.state().notice).toStrictEqual({
      kind: 'refused', field: 'basePrice', code: 'invalid', message: 'Sale price too high.', reason: 'sale_not_below_regular',
    });
  });

  it('keeps a refusal message without adding a reason key', async () => {
    const edit = setup();
    await edit.opened();
    edit.commit('basePrice', 2000);
    await act(async () => edit.saving.resolve({ status: 'refused', code: 'invalid', message: 'Too many decimal places.' }));
    expect(edit.state().notice).toStrictEqual({ kind: 'refused', field: 'basePrice', code: 'invalid', message: 'Too many decimal places.' });
  });

  it('omits both message and reason when the refused write supplies neither', async () => {
    const edit = setup();
    await edit.opened();
    edit.commit('basePrice', 2000);
    await act(async () => edit.saving.resolve({ status: 'refused', code: 'invalid' }));
    expect(edit.state().notice).toStrictEqual({ kind: 'refused', field: 'basePrice', code: 'invalid' });
  });

  it('P13 drops the snapshot and keeps the original prices-changed error on an unconfirmed write', async () => {
    const edit = setup();
    const error = new ProductEditPricesChangedError(['p1']);
    await edit.opened();
    edit.commit('basePrice', 2000);
    await act(async () => edit.saving.reject(error));
    const cell = edit.state();
    expect(cell).toEqual({ ...idle, notice: { kind: 'unconfirmed', field: 'basePrice', error } });
    expect(cell.notice?.kind === 'unconfirmed' && cell.notice.error).toBe(error);
  });

  it.each([
    ['K1', 'read_failed'],
    ['K2', 'not_found'],
  ])('%s clears a %s read notice as soon as the next read starts', async (_, outcome) => {
    const edit = setup();
    edit.open();
    await act(async () => {
      if (outcome === 'read_failed') edit.reading.reject(new Error('offline'));
      else edit.reading.resolve(null);
    });
    expect(edit.state().notice).toMatchObject(outcome === 'read_failed' ? { kind: 'read_failed' } : { kind: 'refused', code: 'not_found' });
    const next = deferred<ProductEditSnapshot>();
    edit.read.mockReturnValueOnce(next.promise);
    edit.open();
    expect(edit.state()).toEqual({ ...idle, phase: 'reading' });
    await act(async () => next.resolve(fresh));
    expect(edit.state()).toEqual({ phase: 'open', snapshot: fresh, notice: null });
  });

  it('K3 shows the second error when both reads fail', async () => {
    const edit = setup();
    edit.open();
    await act(async () => edit.reading.reject(new Error('first')));
    const error = new Error('second');
    edit.read.mockRejectedValueOnce(error);
    await act(async () => { edit.open(); });
    expect(edit.state()).toEqual({ ...idle, notice: { kind: 'read_failed', field: 'basePrice', error } });
  });

  it('P14 ignores duplicate opens while reading, then reopens and keeps the notice', async () => {
    const edit = setup();
    act(() => {
      edit.result.current!.open(target, 'basePrice');
      edit.result.current!.open(target, 'basePrice');
    });
    expect(edit.read).toHaveBeenCalledExactlyOnceWith(context, target);
    await act(async () => edit.reading.resolve(original));
    edit.commit('basePrice', 2000);
    await act(async () => edit.saving.resolve({ status: 'already', snapshot: fresh }));
    const notice = edit.state().notice;
    expect(notice?.kind).toBe('already');
    const next = deferred<ProductEditSnapshot | null>();
    edit.read.mockReturnValueOnce(next.promise);
    edit.open();
    expect(edit.read).toHaveBeenCalledTimes(2);
    expect(edit.state()).toEqual({ phase: 'reading', snapshot: fresh, notice });
    await act(async () => next.resolve(original));
    expect(edit.state()).toEqual({ phase: 'open', snapshot: original, notice });
  });

  it('P15 keeps state for the target across row objects and dismisses only the notice', async () => {
    const edit = setup();
    await edit.opened();
    edit.rerender();
    expect(edit.state()).toEqual({ phase: 'open', snapshot: original, notice: null });
    await act(async () => { edit.open(); });
    expect(edit.state()).toEqual({ phase: 'open', snapshot: original, notice: null });
    edit.commit('basePrice', 2000);
    await act(async () => edit.saving.resolve({ status: 'conflict', snapshot: original }));
    expect(edit.state().notice?.kind).toBe('conflict');
    act(() => edit.result.current!.dismiss(target));
    expect(edit.state()).toEqual({ phase: 'open', snapshot: original, notice: null });
  });

  it("P16 a save's outcome survives a rerender with a different targetOf result object", async () => {
    const edit = setup();
    const error = new ProductEditPricesChangedError(['p1']);
    await edit.opened();
    edit.commit('basePrice', 2000);
    edit.rerender();
    const replacement = edit.result.current!.targetOf({ ...doc })!;
    expect(replacement).not.toBe(target);
    await act(async () => edit.saving.reject(error));
    const cell = edit.result.current!.stateOf(replacement);
    expect(cell).toEqual({ ...idle, notice: { kind: 'unconfirmed', field: 'basePrice', error } });
    expect(cell.notice?.kind === 'unconfirmed' && cell.notice.error).toBe(error);
  });

  it('P17 a notice dismissed while reading stays dismissed', async () => {
    const edit = setup();
    await edit.opened();
    edit.commit('basePrice', 2000);
    await act(async () => edit.saving.resolve({ status: 'already', snapshot: fresh }));
    const next = deferred<ProductEditSnapshot | null>();
    edit.read.mockReturnValueOnce(next.promise);
    edit.open();
    expect(edit.state().phase).toBe('reading');
    act(() => edit.result.current!.dismiss(target));
    await act(async () => next.resolve(original));
    expect(edit.state()).toEqual({ phase: 'open', snapshot: original, notice: null });
  });

  it('P18 an unanswered read ends in read_failed at 15 s and ignores a late answer', async () => {
    vi.useFakeTimers();
    const edit = setup();
    edit.open();
    await act(async () => { await vi.advanceTimersByTimeAsync(14_999); });
    expect(edit.state().phase).toBe('reading');
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    const expired = edit.state();
    expect(expired).toEqual({ ...idle, notice: { kind: 'read_failed', field: 'basePrice', error: expect.any(Error) } });
    expect(expired.notice?.kind === 'read_failed' && expired.notice.error).not.toBeInstanceOf(ProductEditPricesChangedError);
    await act(async () => edit.reading.resolve(original));
    expect(edit.state()).toEqual(expired);
  });

  it('P19 an unanswered write ends in unconfirmed at 15 s, drops the snapshot and ignores a late save', async () => {
    vi.useFakeTimers();
    const edit = setup();
    await edit.opened();
    edit.commit('basePrice', 2000);
    await act(async () => { await vi.advanceTimersByTimeAsync(14_999); });
    expect(edit.state().phase).toBe('saving');
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    const expired = edit.state();
    expect(expired).toEqual({ ...idle, notice: { kind: 'unconfirmed', field: 'basePrice', error: expect.any(Error) } });
    await act(async () => edit.saving.resolve({ status: 'saved', snapshot: fresh }));
    expect(edit.state()).toEqual(expired);
  });

  it('P20 a late read answer does not overwrite a newer read', async () => {
    vi.useFakeTimers();
    const edit = setup();
    edit.open();
    await act(async () => { await vi.advanceTimersByTimeAsync(15_000); });
    expect(edit.state().notice?.kind).toBe('read_failed');
    const next = deferred<ProductEditSnapshot | null>();
    edit.read.mockReturnValueOnce(next.promise);
    edit.open();
    await act(async () => next.resolve(original));
    const after = edit.state();
    expect(after.phase).toBe('open');
    expect(after.snapshot).toBe(original);
    await act(async () => edit.reading.resolve(fresh));
    expect(edit.state()).toEqual(after);
  });

  it('P21 an answer in time clears the wait', async () => {
    vi.useFakeTimers();
    const edit = setup();
    edit.open();
    await act(async () => { await vi.advanceTimersByTimeAsync(14_999); });
    await act(async () => edit.reading.resolve(original));
    const after = edit.state();
    expect(after).toEqual({ phase: 'open', snapshot: original, notice: null });
    expect(vi.getTimerCount()).toBe(0);
    await act(async () => { await vi.advanceTimersByTimeAsync(1_000); });
    expect(edit.state()).toEqual(after);
  });

  it('P22 a write that rejects after the expiry is ignored', async () => {
    vi.useFakeTimers();
    const edit = setup();
    await edit.opened();
    edit.commit('basePrice', 2000);
    await act(async () => { await vi.advanceTimersByTimeAsync(15_000); });
    const expired = edit.state();
    expect(expired.notice?.kind).toBe('unconfirmed');
    await act(async () => edit.saving.reject(new Error('late')));
    expect(edit.state()).toEqual(expired);
    const { notice } = edit.state();
    expect(notice?.kind === 'unconfirmed' && notice.error).toHaveProperty('message', 'The store did not answer within 15 seconds.');
  });

  it('P23 opens the whole snapshot, so any offered field commits after an open for another', async () => {
    const edit = setup();
    await edit.opened(catalogue, 'name');
    edit.commit('categories', ['c1', 'c3']);
    expect(edit.update).toHaveBeenCalledExactlyOnceWith(context, target, { field: 'categories', from: ['c1', 'c2'], to: ['c1', 'c3'] });
  });

  it('P24 sends the name exactly as given, and nothing for the same value, a number or a read-only name', async () => {
    const edit = setup();
    await edit.opened(catalogue, 'name');
    edit.commit('name', 'Mug');
    edit.commit('name', 3);
    expect(edit.update).not.toHaveBeenCalled();
    edit.commit('name', ' Mug ');
    expect(edit.update).toHaveBeenCalledExactlyOnceWith(context, target, { field: 'name', from: 'Mug', to: ' Mug ' });
    const readOnly = setup();
    await readOnly.opened({ readOnly: { name: { reason: 'Set by the parent product.' } } }, 'name');
    readOnly.commit('name', 'Cup');
    expect(readOnly.update).not.toHaveBeenCalled();
  });

  it('P25 sends a new sku or null to clear it, and nothing for the same value or an array', async () => {
    const edit = setup();
    await edit.opened(catalogue, 'sku');
    edit.commit('sku', 'MUG-1');
    edit.commit('sku', ['MUG-2']);
    expect(edit.update).not.toHaveBeenCalled();
    edit.commit('sku', 'MUG-2');
    expect(edit.update).toHaveBeenCalledExactlyOnceWith(context, target, { field: 'sku', from: 'MUG-1', to: 'MUG-2' });
    await act(async () => edit.saving.resolve({ status: 'saved', snapshot: catalogue }));
    edit.update.mockReturnValueOnce(deferred<ProductEditResult>().promise);
    edit.commit('sku', null);
    expect(edit.update).toHaveBeenNthCalledWith(2, context, target, { field: 'sku', from: 'MUG-1', to: null });
  });

  it('P30 commits a barcode change, sends nothing for the same value or a value of the wrong kind, and clears it with null', async () => {
    const edit = setup();
    await edit.opened(catalogue, 'barcode');
    edit.commit('barcode', '4006381333931');
    edit.commit('barcode', ['012345678905']);
    expect(edit.update).not.toHaveBeenCalled();
    edit.commit('barcode', '012345678905');
    expect(edit.update).toHaveBeenCalledExactlyOnceWith(context, target, { field: 'barcode', from: '4006381333931', to: '012345678905' });
    await act(async () => edit.saving.resolve({ status: 'saved', snapshot: catalogue }));
    edit.update.mockReturnValueOnce(deferred<ProductEditResult>().promise);
    edit.commit('barcode', null);
    expect(edit.update).toHaveBeenNthCalledWith(2, context, target, { field: 'barcode', from: '4006381333931', to: null });
  });

  it('P26 sends a status that is not among the options for core to decide, and nothing for the same value', async () => {
    const edit = setup();
    await edit.opened(catalogue, 'status');
    edit.commit('status', 'publish');
    expect(edit.update).not.toHaveBeenCalled();
    edit.commit('status', 'archived');
    expect(edit.update).toHaveBeenCalledExactlyOnceWith(context, target, { field: 'status', from: 'publish', to: 'archived' });
  });

  it('P27 compares categories as sets and sends copies of both id lists', async () => {
    const edit = setup();
    await edit.opened(catalogue, 'categories');
    edit.commit('categories', ['c2', 'c1']);
    edit.commit('categories', ['c1', 2] as unknown as string[]);
    edit.commit('categories', 'c1');
    expect(edit.update).not.toHaveBeenCalled();
    const ids = ['c3'];
    edit.commit('categories', ids);
    expect(edit.update).toHaveBeenCalledExactlyOnceWith(context, target, { field: 'categories', from: ['c1', 'c2'], to: ['c3'] });
    const change = edit.update.mock.calls[0][2] as { from: string[]; to: string[] };
    expect(change.from).not.toBe(catalogue.categories.ids);
    expect(change.to).not.toBe(ids);
  });

  it('P28 creates a new meta key from null, changes one from its current value and deletes one to null', async () => {
    const edit = setup();
    await edit.opened(catalogue, 'meta');
    const cases: [ProductEditValue, ProductEditChange][] = [
      [{ key: 'colour', value: 'blue' }, { field: 'meta', key: 'colour', from: null, to: 'blue' }],
      [{ key: 'origin', value: 'Spain' }, { field: 'meta', key: 'origin', from: 'Italy', to: 'Spain' }],
      [{ key: 'origin', value: null }, { field: 'meta', key: 'origin', from: 'Italy', to: null }],
    ];
    for (const [to, change] of cases) {
      edit.update.mockReturnValueOnce(Promise.resolve({ status: 'saved', snapshot: catalogue }));
      await act(async () => { edit.commit('meta', to); });
      expect(edit.update).toHaveBeenLastCalledWith(context, target, change);
    }
    expect(edit.update).toHaveBeenCalledTimes(3);
  });

  it('P29 sends no meta change for an unchanged, locked, internal or empty key, or a value of the wrong kind', async () => {
    const edit = setup();
    await edit.opened(catalogue, 'meta');
    const values: ProductEditValue[] = [
      { key: 'origin', value: 'Italy' },
      { key: 'gallery', value: 'x' },
      { key: '_sku', value: 'x' },
      { key: '', value: 'x' },
      'origin',
      null,
      ['origin'],
    ];
    for (const to of values) edit.commit('meta', to);
    expect(edit.update).not.toHaveBeenCalled();
  });

  it('P30 notices from a meta commit carry its key; a later basePrice or read notice does not', async () => {
    const edit = setup();
    const error = new Error('offline');
    await edit.opened(catalogue, 'meta');
    const results: ProductEditResult[] = [
      { status: 'already', snapshot: catalogue }, { status: 'conflict', snapshot: catalogue }, { status: 'refused', code: 'invalid' },
    ];
    for (const result of results) {
      edit.update.mockReturnValueOnce(Promise.resolve(result));
      await act(async () => { edit.commit('meta', { key: 'colour', value: 'red' }); });
      expect(edit.state().notice).toMatchObject({ kind: result.status, field: 'meta', key: 'colour' });
    }
    edit.update.mockReturnValueOnce(Promise.reject(error));
    await act(async () => { edit.commit('basePrice', 2000); });
    expect(edit.state().notice).toEqual({ kind: 'unconfirmed', field: 'basePrice', error });
    expect(edit.state().notice).not.toHaveProperty('key');

    edit.read.mockReturnValueOnce(Promise.resolve(catalogue));
    await act(async () => { edit.open('meta'); });
    edit.update.mockReturnValueOnce(Promise.reject(error));
    await act(async () => { edit.commit('meta', { key: 'colour', value: 'red' }); });
    expect(edit.state().notice).toEqual({ kind: 'unconfirmed', field: 'meta', key: 'colour', error });
    edit.read.mockReturnValueOnce(Promise.reject(error));
    await act(async () => { edit.open('meta'); });
    expect(edit.state().notice).toEqual({ kind: 'read_failed', field: 'meta', error });
    expect(edit.state().notice).not.toHaveProperty('key');
  });
});

describe('useProductEdit commits during a save', () => {
  afterEach(() => { vi.useRealTimers(); });

  const price: ProductEditChange = { field: 'basePrice', from: 1800, to: 2000, basis: { currency: 'EUR', taxInclusive: false } };
  const name: ProductEditChange = { field: 'name', from: 'Mug', to: 'Cup' };
  const priced = { ...catalogue, ...fresh };
  const renamed = { ...priced, name: { value: 'Cup' } };
  const savedPrice: ProductEditResult = { status: 'saved', snapshot: priced };
  const savedName: ProductEditResult = { status: 'saved', snapshot: renamed };
  const refused: ProductEditResult = { status: 'refused', code: 'forbidden' };

  async function start(...commits: [ProductEditField, ProductEditValue][]) {
    const edit = setup();
    const answers: ReturnType<typeof deferred<ProductEditResult>>[] = [];
    edit.update.mockImplementation(() => {
      const answer = deferred<ProductEditResult>();
      answers.push(answer);
      return answer.promise;
    });
    const calls = (...changes: ProductEditChange[]) => {
      expect(edit.update.mock.calls).toStrictEqual(changes.map((change) => [context, target, change]));
    };
    const answer = (index: number, result: ProductEditResult) => act(async () => {
      expect(answers[index]).toBeDefined();
      answers[index].resolve(result);
    });
    await edit.opened(catalogue);
    for (const [field, to] of commits) edit.commit(field, to);
    return { ...edit, answers, calls, answer };
  }

  const both = () => start(['basePrice', 2000], ['name', 'Cup']);

  it('Q1 sends the name only after the price answers and keeps the open snapshot until both finish', async () => {
    const edit = await both();
    edit.calls(price);
    expect(edit.state().phase).toBe('saving');
    await edit.answer(0, savedPrice);
    edit.calls(price, name);
    expect(edit.state().phase).toBe('saving');
    expect(edit.state().snapshot).toBe(catalogue);
    await edit.answer(1, savedName);
    edit.calls(price, name);
    expect(edit.state()).toEqual({ phase: 'open', snapshot: renamed, notice: null });
  });

  it('Q2 sends the name from the open snapshot even if the price answer includes a different name', async () => {
    const edit = await both();
    const changed = { ...priced, name: { value: 'Glass' } };
    await edit.answer(0, { status: 'saved', snapshot: changed });
    edit.calls(price, name);
    await edit.answer(1, { status: 'conflict', snapshot: changed });
    expect(edit.state().notice).toEqual({ kind: 'conflict', field: 'name', snapshot: changed });
  });

  it('T1 sends the waiting count from the open snapshot even if the price answer brings another count', async () => {
    const edit = await start(['basePrice', 2000], ['stockOnHand', 5]);
    const changed = { ...priced, stockOnHand: { quantity: 2 } };
    await edit.answer(0, { status: 'saved', snapshot: changed });
    edit.calls(price, { field: 'stockOnHand', from: 3, to: 5, locationId: null });
    await edit.answer(1, { status: 'conflict', snapshot: changed });
    expect(edit.state().notice).toEqual({ kind: 'conflict', field: 'stockOnHand', snapshot: changed });
  });

  it('Q3 keeps a refused price notice when the name saves', async () => {
    const edit = await both();
    const snapshot = { ...catalogue, name: renamed.name };
    await edit.answer(0, refused);
    await edit.answer(1, { status: 'saved', snapshot });
    edit.calls(price, name);
    expect(edit.state()).toEqual({ phase: 'open', snapshot, notice: { kind: 'refused', field: 'basePrice', code: 'forbidden' } });
    expect(edit.state()).not.toHaveProperty('earlierNotices');
  });

  it.each<'conflict' | 'already'>(['conflict', 'already'])('Q4 keeps a price %s notice when the name saves', async (status) => {
    const edit = await both();
    await edit.answer(0, { status, snapshot: priced });
    await edit.answer(1, savedName);
    edit.calls(price, name);
    expect(edit.state()).toEqual({ phase: 'open', snapshot: renamed, notice: { kind: status, field: 'basePrice', snapshot: priced } });
    expect(edit.state()).not.toHaveProperty('earlierNotices');
  });

  it('Q5 keeps the saved price snapshot when the name is refused', async () => {
    const edit = await both();
    await edit.answer(0, savedPrice);
    await edit.answer(1, refused);
    edit.calls(price, name);
    expect(edit.state()).toEqual({ phase: 'open', snapshot: priced, notice: { kind: 'refused', field: 'name', code: 'forbidden' } });
  });

  const priceRefusal = { kind: 'refused', field: 'basePrice', code: 'forbidden' };
  const nameRefusal = { kind: 'refused', field: 'name', code: 'invalid' };
  const twoNotices = { notice: nameRefusal, earlierNotices: [priceRefusal] };
  async function bothRefused(code: 'invalid' | 'not_found' = 'invalid') {
    const edit = await both();
    await edit.answer(0, refused);
    await edit.answer(1, { status: 'refused', code });
    return edit;
  }

  it('Q6 keeps the open snapshot and both refusals with the name first to dismiss', async () => {
    const edit = await bothRefused();
    edit.calls(price, name);
    expect(edit.state()).toStrictEqual({ phase: 'open', snapshot: catalogue, ...twoNotices });
  });

  it.each(['rejects', 'times out'])('Q7 drops the name when the price %s, even after a late answer or another save', async (failure) => {
    vi.useFakeTimers();
    const edit = await both();
    if (failure === 'rejects') await act(async () => edit.answers[0].reject(new Error('offline')));
    else await act(async () => { await vi.advanceTimersByTimeAsync(15_000); });
    expect(edit.state()).toEqual({ ...idle, notice: { kind: 'unconfirmed', field: 'basePrice', error: expect.any(Error) } });
    if (failure === 'times out') await edit.answer(0, savedPrice);
    edit.calls(price);
    await act(async () => { edit.open(); });
    edit.commit('basePrice', 2000);
    await edit.answer(1, savedPrice);
    edit.calls(price, price);
  });

  it.each(['rejects', 'times out'])('Q8 names the unconfirmed name field when the second write %s', async (failure) => {
    vi.useFakeTimers();
    const edit = await both();
    await edit.answer(0, savedPrice);
    if (failure === 'rejects') await act(async () => edit.answers[1].reject(new Error('offline')));
    else await act(async () => { await vi.advanceTimersByTimeAsync(15_000); });
    edit.calls(price, name);
    expect(edit.state()).toEqual({ ...idle, notice: { kind: 'unconfirmed', field: 'name', error: expect.any(Error) } });
  });

  it('Q9 ignores a second commit of the running price', async () => {
    const edit = await start(['basePrice', 2000], ['basePrice', 2000]);
    await edit.answer(0, savedPrice);
    edit.calls(price);
  });

  it('Q10 keeps the first of two waiting name commits', async () => {
    const edit = await both();
    edit.commit('name', 'Glass');
    await edit.answer(0, savedPrice);
    await edit.answer(1, savedName);
    edit.calls(price, name);
  });

  it('Q11 sends three fields one at a time in commit order', async () => {
    const edit = await both();
    edit.commit('sku', 'CUP-1');
    const sku: ProductEditChange = { field: 'sku', from: 'MUG-1', to: 'CUP-1' };
    edit.calls(price);
    await edit.answer(0, savedPrice);
    edit.calls(price, name);
    await edit.answer(1, savedName);
    edit.calls(price, name, sku);
    expect(edit.state().snapshot).toBe(catalogue);
    const snapshot = { ...renamed, sku: { value: 'CUP-1' } };
    await edit.answer(2, { status: 'saved', snapshot });
    edit.calls(price, name, sku);
    expect(edit.state()).toEqual({ phase: 'open', snapshot, notice: null });
  });

  it('Q12 sends distinct meta keys and ignores repeats of running and waiting keys', async () => {
    const edit = await start(
      ['meta', { key: 'origin', value: 'Spain' }], ['meta', { key: 'origin', value: 'France' }],
      ['meta', { key: 'colour', value: 'blue' }], ['meta', { key: 'colour', value: 'red' }],
    );
    const origin: ProductEditChange = { field: 'meta', key: 'origin', from: 'Italy', to: 'Spain' };
    edit.calls(origin);
    await edit.answer(0, refused);
    await edit.answer(1, refused);
    edit.calls(origin, { field: 'meta', key: 'colour', from: null, to: 'blue' });
    expect(edit.state().notice).toEqual({ kind: 'refused', field: 'meta', key: 'colour', code: 'forbidden' });
    expect(edit.state().earlierNotices).toEqual([{ kind: 'refused', field: 'meta', key: 'origin', code: 'forbidden' }]);
  });

  it('Q13 skips a name equal to the open value', async () => {
    const edit = await start(['basePrice', 2000], ['name', 'Mug']);
    await edit.answer(0, savedPrice);
    edit.calls(price);
  });

  it('Q14 gives each write its own 15 seconds', async () => {
    vi.useFakeTimers();
    const edit = await both();
    await act(async () => { await vi.advanceTimersByTimeAsync(14_000); });
    edit.calls(price);
    await edit.answer(0, savedPrice);
    await act(async () => { await vi.advanceTimersByTimeAsync(14_000); });
    edit.calls(price, name);
    expect(edit.state().phase).toBe('saving');
    await edit.answer(1, savedName);
    expect(edit.state()).toEqual({ phase: 'open', snapshot: renamed, notice: null });
  });

  it('Q15 sends no waiting change after unmount', async () => {
    const edit = await both();
    edit.unmount();
    await edit.answer(0, savedPrice);
    edit.calls(price);
  });

  it('Q16 sends another product immediately while the first has a waiting name', async () => {
    const edit = await both();
    const other = { productId: 'p2' };
    await act(async () => { edit.result.current!.open(other, 'name'); });
    act(() => edit.result.current!.commit(other, 'name', 'Cup'));
    expect(edit.update.mock.calls).toStrictEqual([[context, target, price], [context, other, name]]);
    const snapshot = { ...catalogue, name: renamed.name };
    await edit.answer(1, { status: 'saved', snapshot });
    expect(edit.result.current!.stateOf(other)).toEqual({ phase: 'open', snapshot, notice: null });
    expect(edit.state().phase).toBe('saving');
    await edit.answer(0, savedPrice);
    await edit.answer(2, savedName);
    expect(edit.update.mock.calls).toStrictEqual([[context, target, price], [context, other, name], [context, target, name]]);
    expect(edit.state()).toEqual({ phase: 'open', snapshot: renamed, notice: null });
  });

  it('H2 keeps the price conflict behind the stock refusal', async () => {
    const edit = await start(['basePrice', 2000], ['stockOnHand', 4]);
    await edit.answer(0, { status: 'conflict', snapshot: priced });
    await edit.answer(1, refused);
    edit.calls(price, { field: 'stockOnHand', from: 3, to: 4, locationId: null });
    expect(edit.state()).toEqual({ phase: 'open', snapshot: priced, notice: { kind: 'refused', field: 'stockOnHand', code: 'forbidden' },
      earlierNotices: [{ kind: 'conflict', field: 'basePrice', snapshot: priced }] });
  });

  it('H3 keeps the price refusal when the store already has the name', async () => {
    const edit = await both();
    const snapshot = { ...catalogue, name: renamed.name };
    await edit.answer(0, refused);
    await edit.answer(1, { status: 'already', snapshot });
    expect(edit.state()).toEqual({ phase: 'open', snapshot, notice: { kind: 'already', field: 'name', snapshot }, earlierNotices: [priceRefusal] });
  });

  it('H4 keeps both refusals when the sku saves', async () => {
    const edit = await both();
    edit.commit('sku', 'CUP-1');
    await edit.answer(0, refused);
    await edit.answer(1, { status: 'refused', code: 'invalid' });
    const snapshot = { ...catalogue, sku: { value: 'CUP-1' } };
    await edit.answer(2, { status: 'saved', snapshot });
    expect(edit.state()).toEqual({ phase: 'open', snapshot, ...twoNotices });
  });

  it('H5 keeps the price refusal when the name is unconfirmed', async () => {
    const edit = await both();
    await edit.answer(0, refused);
    const error = new Error('offline');
    await act(async () => edit.answers[1].reject(error));
    expect(edit.state()).toEqual({ ...idle, notice: { kind: 'unconfirmed', field: 'name', error }, earlierNotices: [priceRefusal] });
  });

  it.each(['price', 'name', 'both'])('H7 dismisses only the requested notices (%s)', async (which) => {
    const edit = await bothRefused();
    const { notice, earlierNotices } = edit.state();
    const earlier = earlierNotices?.[0];
    if (!notice || !earlier) throw new Error('Expected both notices');
    act(() => {
      if (which === 'both') edit.result.current?.dismiss(target);
      else edit.result.current?.dismiss(target, which === 'name' ? notice : earlier);
    });
    expect(edit.state().notice).toBe(which === 'both' ? null : which === 'name' ? earlier : notice);
    expect(edit.state()).not.toHaveProperty('earlierNotices');
  });

  it('H8 clears both notices as soon as a new save starts', async () => {
    const edit = await bothRefused();
    edit.commit('basePrice', 2000);
    expect(edit.state()).toStrictEqual({ phase: 'saving', snapshot: catalogue, notice: null });
    await edit.answer(2, savedPrice);
    expect(edit.state()).toStrictEqual({ phase: 'open', snapshot: priced, notice: null });
  });

  it.each([false, true])('H9 keeps notices across a read unless dismissed during it (dismiss=%s)', async (dismiss) => {
    const edit = await bothRefused();
    const next = deferred<ProductEditSnapshot>();
    edit.read.mockReturnValueOnce(next.promise);
    edit.open();
    expect(edit.state()).toEqual({ phase: 'reading', snapshot: catalogue, ...twoNotices });
    if (dismiss) act(() => edit.result.current?.dismiss(target, edit.state().earlierNotices?.[0]));
    await act(async () => next.resolve(priced));
    expect(edit.state()).toStrictEqual({ phase: 'open', snapshot: priced, ...(dismiss ? { notice: nameRefusal } : twoNotices) });
  });

  it('K4 keeps a not_found save refusal and the earlier refusal across a good read', async () => {
    const edit = await bothRefused('not_found');
    const notice = { kind: 'refused', field: 'name', code: 'not_found' };
    expect(edit.state()).toEqual({ phase: 'open', snapshot: catalogue, notice, earlierNotices: [priceRefusal] });
    edit.read.mockResolvedValueOnce(priced);
    await act(async () => { edit.open(); });
    expect(edit.state()).toEqual({ phase: 'open', snapshot: priced, notice, earlierNotices: [priceRefusal] });
  });

  it('K5 keeps an unconfirmed save across a good read', async () => {
    const edit = setup();
    await edit.opened();
    edit.commit('basePrice', 2000);
    const error = new Error('offline');
    await act(async () => edit.saving.reject(error));
    const notice = { kind: 'unconfirmed', field: 'basePrice', error };
    expect(edit.state()).toEqual({ ...idle, notice });
    edit.read.mockResolvedValueOnce(fresh);
    await act(async () => { edit.open(); });
    expect(edit.state()).toEqual({ phase: 'open', snapshot: fresh, notice });
  });

  it.each([savedPrice, refused])('H10 ignores another price while the name runs after a $status price', async (result) => {
    const edit = await both();
    await edit.answer(0, result);
    edit.commit('basePrice', 2100);
    await edit.answer(1, savedName);
    edit.calls(price, name);
  });

  it('H11 ignores another commit of a finished meta key', async () => {
    const edit = await start(['meta', { key: 'origin', value: 'Spain' }], ['name', 'Cup']);
    await edit.answer(0, refused);
    edit.commit('meta', { key: 'origin', value: 'France' });
    await edit.answer(1, savedName);
    edit.calls({ field: 'meta', key: 'origin', from: 'Italy', to: 'Spain' }, name);
  });

  it('H12 sends the same field again after the run ends', async () => {
    const edit = await bothRefused();
    edit.commit('basePrice', 2000);
    await edit.answer(2, savedPrice);
    edit.calls(price, name, price);
  });

  const otherStore = { ...context, baseUrl: 'https://other.test' };
  const otherConnector = { ...context, connectorId: 'other' };

  it.each(['context', 'productEdit', 'sign out', 'cashier id', 'permission'])('H13 drops the waiting name on a change of %s', async (change) => {
    const edit = await both();
    const replacement = { read: vi.fn<ProductEdit['read']>(), update: vi.fn<ProductEdit['update']>() };
    switch (change) {
      case 'context': edit.rerender({ context: otherStore }); break;
      case 'productEdit': edit.rerender({ context: otherConnector, productEdit: replacement }); break;
      case 'sign out': edit.rerender({ cashier: null }); break;
      case 'cashier id': edit.rerender({ cashier: { ...cashier, id: '2' } }); break;
      case 'permission': edit.rerender({ cashier: { ...cashier, permissions: [] } }); break;
    }
    await edit.answer(0, savedPrice);
    edit.calls(price);
    expect(replacement.update).not.toHaveBeenCalled();
    if (!edit.result.current) edit.rerender({});
    expect(edit.state()).toEqual(idle);
  });

  it('H14 ignores a sku committed in the new context while the old price runs', async () => {
    const edit = await both();
    edit.rerender({ context: otherStore });
    edit.commit('sku', 'CUP-1');
    edit.calls(price);
    await edit.answer(0, savedPrice);
    edit.calls(price);
  });

  it('H15 still sends the waiting name for the same cashier in a new object', async () => {
    const edit = await both();
    edit.rerender({ cashier: { ...cashier, permissions: ['editProducts'] } });
    await edit.answer(0, savedPrice);
    await edit.answer(1, savedName);
    edit.calls(price, name);
  });

  it('I1 keeps the waiting name across an equal context in a new object', async () => {
    const edit = await both();
    edit.rerender({ context: { ...context } });
    edit.calls(price);
    await edit.answer(0, savedPrice);
    edit.calls(price, name);
    await edit.answer(1, savedName);
  });

  it('I2 sends only the waiting name through the renewed connector and context', async () => {
    const edit = await both();
    const renewed = { ...context, headers: { Authorization: 'renewed' } };
    const update = vi.fn<ProductEdit['update']>().mockResolvedValue(savedName);
    edit.rerender({ context: renewed, productEdit: { read: edit.read, update } });
    expect(update).not.toHaveBeenCalled();
    await edit.answer(0, savedPrice);
    edit.calls(price);
    expect(update).toHaveBeenCalledExactlyOnceWith(renewed, target, name);
    expect(update.mock.calls[0][0]).toBe(renewed);
  });

  it.each(['connectorId', 'baseUrl', 'pricingContext', 'cashier id', 'permission'])('I3 ignores a read after a change of %s', async (part) => {
    const edit = setup();
    if (part === 'pricingContext') edit.rerender({ context: { ...context, pricingContext: { region: 'a' } } });
    edit.open();
    switch (part) {
      case 'connectorId': edit.rerender({ context: otherConnector }); break;
      case 'baseUrl': edit.rerender({ context: otherStore }); break;
      case 'pricingContext': edit.rerender({ context: { ...context, pricingContext: { region: 'b' } } }); break;
      case 'cashier id': edit.rerender({ cashier: { ...cashier, id: '2' } }); break;
      case 'permission':
        edit.rerender({ cashier: { ...cashier, permissions: [] } });
        expect(edit.result.current).toBeNull();
        edit.rerender({});
    }
    await act(async () => edit.reading.resolve(catalogue));
    expect(edit.state()).toEqual(idle);
    edit.commit('basePrice', 2000);
    expect(edit.update).not.toHaveBeenCalled();
  });

  it('I4 returns idle on the first render of a new session and requires another read', async () => {
    const cells: ProductEditCell[] = [];
    const read = vi.fn<ProductEdit['read']>().mockResolvedValue(catalogue);
    const update = vi.fn<ProductEdit['update']>().mockResolvedValueOnce(refused).mockResolvedValueOnce(savedPrice);
    const productEdit = { read, update };
    const { result, rerender } = renderHook((ctx: SyncContext) => {
      const edit = useProductEdit({ productEdit, context: ctx, cashier, targetOf })!;
      cells.push(edit.stateOf(target));
      return edit;
    }, { initialProps: context });
    await act(async () => result.current.open(target, 'basePrice'));
    await act(async () => result.current.commit(target, 'basePrice', 2000));
    expect(result.current.stateOf(target).notice).toEqual(priceRefusal);
    const first = cells.length;
    rerender(otherStore);
    expect(cells[first]).toEqual(idle);
    act(() => result.current.commit(target, 'basePrice', 2000));
    expect(update).toHaveBeenCalledTimes(1);
    await act(async () => result.current.open(target, 'basePrice'));
    await act(async () => result.current.commit(target, 'basePrice', 2000));
    expect(update.mock.calls).toStrictEqual([[context, target, price], [otherStore, target, price]]);
  });

  it.each(['saved', 'refused', 'rejected'])('I5 ignores a %s price and drops the waiting name after a switch', async (outcome) => {
    const edit = await both();
    edit.rerender({ context: otherStore });
    if (outcome === 'rejected') await act(async () => edit.answers[0].reject(new Error('offline')));
    else await edit.answer(0, outcome === 'saved' ? savedPrice : refused);
    edit.calls(price);
    expect(edit.state()).toEqual(idle);
  });

  it('I6 leaves the new session reading the same target when the old price answers', async () => {
    const edit = await both();
    const next = deferred<ProductEditSnapshot>();
    edit.read.mockReturnValueOnce(next.promise);
    edit.rerender({ context: otherStore });
    edit.open();
    expect(edit.read).toHaveBeenLastCalledWith(otherStore, target);
    await edit.answer(0, savedPrice);
    edit.calls(price);
    expect(edit.state()).toEqual({ ...idle, phase: 'reading' });
    await act(async () => next.resolve(renamed));
    expect(edit.state()).toEqual({ phase: 'open', snapshot: renamed, notice: null });
  });

  it('T2 still sends the waiting name of the new session after the old price answers', async () => {
    const edit = await start(['basePrice', 2000]);
    edit.read.mockResolvedValueOnce(catalogue);
    edit.rerender({ context: otherStore });
    await act(async () => edit.result.current!.open(target, 'basePrice'));
    edit.commit('basePrice', 2000);
    edit.commit('name', 'Cup');
    await edit.answer(0, savedPrice);
    expect(edit.state().phase).toBe('saving');
    expect(edit.update.mock.calls).toStrictEqual([[context, target, price], [otherStore, target, price]]);
    await edit.answer(1, savedPrice);
    expect(edit.update).toHaveBeenCalledTimes(3);
    expect(edit.update).toHaveBeenLastCalledWith(otherStore, target, name);
    await edit.answer(2, savedName);
    expect(edit.state()).toEqual({ phase: 'open', snapshot: renamed, notice: null });
  });

  it.each(['read', 'save'])('I7 ignores a late %s after switching away and back', async (operation) => {
    if (operation === 'read') {
      const edit = setup();
      edit.open();
      edit.rerender({ context: otherStore });
      edit.rerender({});
      await act(async () => edit.reading.resolve(catalogue));
      expect(edit.state()).toEqual(idle);
      edit.commit('basePrice', 2000);
      expect(edit.update).not.toHaveBeenCalled();
    } else {
      const edit = await both();
      edit.rerender({ context: otherStore });
      edit.rerender({});
      await edit.answer(0, savedPrice);
      edit.calls(price);
      expect(edit.state()).toEqual(idle);
    }
  });

  it.each(['I8 session change', 'I9 unmount'])('%s drops the waiting name before passive cleanup', async (change) => {
    const saving = deferred<ProductEditResult>();
    const passive = deferred<boolean>();
    const read = vi.fn<ProductEdit['read']>().mockResolvedValue(catalogue);
    const update = vi.fn<ProductEdit['update']>().mockReturnValue(saving.promise);
    const productEdit = { read, update };
    let edit!: NonNullable<ReturnType<typeof useProductEdit>>;
    let leave!: () => void;
    let answered = false;
    function Till({ ctx }: { ctx: SyncContext }) {
      edit = useProductEdit({ productEdit, context: ctx, cashier, targetOf })!;
      useLayoutEffect(() => () => saving.resolve(savedPrice), [ctx]);
      useEffect(() => () => passive.resolve(answered), [ctx]);
      return null;
    }
    function Screen() {
      const [left, setLeft] = useState(false);
      leave = () => setLeft(true);
      if (left && change === 'I9 unmount') return null;
      return <Till ctx={left ? otherStore : context} />;
    }
    render(<Screen />);
    await act(async () => edit.open(target, 'basePrice'));
    act(() => {
      edit.commit(target, 'basePrice', 2000);
      edit.commit(target, 'name', 'Cup');
    });
    void saving.promise.then(() => { answered = true; });
    // Outside act, React's scheduler lets the answer's microtasks run between layout and passive cleanup.
    const env = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
    const previous = env.IS_REACT_ACT_ENVIRONMENT;
    env.IS_REACT_ACT_ENVIRONMENT = false;
    try {
      leave();
      expect(await passive.promise).toBe(true);
    } finally {
      env.IS_REACT_ACT_ENVIRONMENT = previous;
    }
    expect(update).toHaveBeenCalledExactlyOnceWith(context, target, price);
  });

  it('I10 ignores a price committed from the render before a conflict changed it', async () => {
    const edit = await start(['basePrice', 2000]);
    const before = edit.result.current!;
    const snapshot = { ...catalogue, basePrice: { ...catalogue.basePrice, amount: 1900 } };
    await edit.answer(0, { status: 'conflict', snapshot });
    act(() => before.commit(target, 'basePrice', 2000));
    edit.calls(price);
  });

  it('I11 accepts a name committed from the render before the price saved', async () => {
    const edit = await start(['basePrice', 2000]);
    const before = edit.result.current!;
    await edit.answer(0, { status: 'saved', snapshot: { ...priced, name: { value: 'Mug' } } });
    act(() => before.commit(target, 'name', 'Cup'));
    edit.calls(price, name);
    await edit.answer(1, savedName);
  });

  it('I12 reads and writes once with an equal context on every render', async () => {
    const read = vi.fn<ProductEdit['read']>().mockResolvedValue(catalogue);
    const update = vi.fn<ProductEdit['update']>().mockResolvedValue(savedPrice);
    const productEdit = { read, update };
    const { result } = renderHook(() => {
      const pricingContext = read.mock.calls.length ? { region: 'a', channel: 'b' } : { channel: 'b', region: 'a' };
      return useProductEdit({ productEdit, context: { ...context, pricingContext }, cashier, targetOf })!;
    }, { reactStrictMode: true });
    await act(async () => result.current.open(target, 'basePrice'));
    await act(async () => result.current.commit(target, 'basePrice', 2000));
    expect(read).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledTimes(1);
    expect(result.current.stateOf(target)).toEqual({ phase: 'open', snapshot: priced, notice: null });
  });

  function suspendableEditor() {
    const gate = deferred<void>();
    const reading = deferred<ProductEditSnapshot>();
    const saving = deferred<ProductEditResult>();
    const read = vi.fn<ProductEdit['read']>().mockReturnValue(reading.promise);
    const update = vi.fn<ProductEdit['update']>().mockReturnValue(saving.promise);
    const productEdit = { read, update };
    let edit!: NonNullable<ReturnType<typeof useProductEdit>>;
    let visible = false;
    function Till({ ctx }: { ctx: SyncContext }) {
      const controller = useProductEdit({ productEdit, context: ctx, cashier, targetOf })!;
      useLayoutEffect(() => { edit = controller; });
      useLayoutEffect(() => {
        visible = true;
        return () => { visible = false; };
      }, []);
      return null;
    }
    function Gate({ hidden }: { hidden: boolean }) {
      if (hidden) throw gate.promise;
      return null;
    }
    const screen = (hidden: boolean, ctx = context) => (
      <Suspense fallback={null}>
        <Till ctx={ctx} />
        <Gate hidden={hidden} />
      </Suspense>
    );
    const { rerender } = render(screen(false));
    const hide = async () => {
      expect(visible).toBe(true);
      await act(async () => rerender(screen(true)));
      expect(visible).toBe(false);
    };
    const show = async (ctx = context) => {
      await act(async () => rerender(screen(false, ctx)));
      expect(visible).toBe(true);
    };
    const state = () => edit.stateOf(target);
    const open = () => act(() => edit.open(target, 'basePrice'));
    const commit = (field: ProductEditField, to: ProductEditValue) => act(() => edit.commit(target, field, to));
    async function opened() {
      open();
      await act(async () => reading.resolve(catalogue));
    }
    async function savePrice() {
      await opened();
      commit('basePrice', 2000);
      expect(update).toHaveBeenCalledExactlyOnceWith(context, target, price);
    }
    return { read, update, reading, saving, hide, show, state, open, opened, commit, savePrice };
  }

  it('J1 commits from the open snapshot after a hide and show without another read', async () => {
    const edit = suspendableEditor();
    await edit.opened();
    await edit.hide();
    await edit.show();
    expect(edit.state()).toEqual({ phase: 'open', snapshot: catalogue, notice: null });
    edit.commit('basePrice', 2000);
    expect(edit.read).toHaveBeenCalledTimes(1);
    expect(edit.update).toHaveBeenCalledExactlyOnceWith(context, target, price);
    await act(async () => edit.saving.resolve(savedPrice));
  });

  it('J2 opens with the snapshot read while hidden', async () => {
    const edit = suspendableEditor();
    edit.open();
    expect(edit.state().phase).toBe('reading');
    await edit.hide();
    await act(async () => edit.reading.resolve(priced));
    await edit.show();
    expect(edit.state()).toEqual({ phase: 'open', snapshot: priced, notice: null });
  });

  it.each(['saved', 'refused', 'rejected'])('J3 shows a price %s while hidden', async (outcome) => {
    const edit = suspendableEditor();
    await edit.savePrice();
    await edit.hide();
    const error = new Error('offline');
    await act(async () => {
      if (outcome === 'rejected') edit.saving.reject(error);
      else edit.saving.resolve(outcome === 'saved' ? savedPrice : refused);
    });
    await edit.show();
    if (outcome === 'rejected') {
      expect(edit.state()).toEqual({ ...idle, notice: { kind: 'unconfirmed', field: 'basePrice', error } });
    } else if (outcome === 'refused') {
      expect(edit.state()).toEqual({ phase: 'open', snapshot: catalogue, notice: priceRefusal });
    } else {
      expect(edit.state()).toEqual({ phase: 'open', snapshot: priced, notice: null });
    }
  });

  it('J4 drops the waiting name when the price answers while hidden', async () => {
    const edit = suspendableEditor();
    await edit.savePrice();
    edit.commit('name', 'Cup');
    await edit.hide();
    await act(async () => edit.saving.resolve(savedPrice));
    await edit.show();
    expect(edit.update).toHaveBeenCalledExactlyOnceWith(context, target, price);
    expect(edit.state()).toEqual({ phase: 'open', snapshot: priced, notice: null });
  });

  it('J5 drops the waiting name and sends the new sku only after the price answers', async () => {
    const edit = suspendableEditor();
    await edit.savePrice();
    edit.commit('name', 'Cup');
    await edit.hide();
    await edit.show();
    edit.update.mockResolvedValueOnce({ status: 'saved', snapshot: { ...priced, sku: { value: 'CUP-1' } } });
    edit.commit('sku', 'CUP-1');
    expect(edit.update).toHaveBeenCalledExactlyOnceWith(context, target, price);
    await act(async () => edit.saving.resolve(savedPrice));
    expect(edit.update.mock.calls).toStrictEqual([
      [context, target, price],
      [context, target, { field: 'sku', from: 'MUG-1', to: 'CUP-1' }],
    ]);
  });

  it('J6 ignores open after a hide and show while the save still runs', async () => {
    const edit = suspendableEditor();
    await edit.savePrice();
    await edit.hide();
    await edit.show();
    edit.open();
    expect(edit.read).toHaveBeenCalledTimes(1);
    await act(async () => edit.saving.resolve(savedPrice));
  });

  it('J7 reads once when a child opens in its mount effect in strict mode', async () => {
    const reading = deferred<ProductEditSnapshot>();
    const read = vi.fn<ProductEdit['read']>().mockReturnValue(reading.promise);
    const productEdit = { read, update: vi.fn() };
    let edit!: NonNullable<ReturnType<typeof useProductEdit>>;
    function Child() {
      useEffect(() => edit.open(target, 'basePrice'), []);
      return null;
    }
    function Till() {
      edit = useProductEdit({ productEdit, context, cashier, targetOf })!;
      return <Child />;
    }
    render(<Till />, { reactStrictMode: true });
    expect(read).toHaveBeenCalledExactlyOnceWith(context, target);
    await act(async () => reading.resolve(catalogue));
    expect(edit.stateOf(target)).toEqual({ phase: 'open', snapshot: catalogue, notice: null });
  });

  it.each(['before', 'after'])('J8 starts idle when the old price answers %s showing another session', async (when) => {
    const edit = suspendableEditor();
    await edit.savePrice();
    edit.commit('name', 'Cup');
    await edit.hide();
    if (when === 'before') await act(async () => edit.saving.resolve(savedPrice));
    await edit.show(otherStore);
    expect(edit.state()).toEqual(idle);
    if (when === 'after') await act(async () => edit.saving.resolve(savedPrice));
    expect(edit.state()).toEqual(idle);
    edit.commit('sku', 'CUP-1');
    expect(edit.update).toHaveBeenCalledExactlyOnceWith(context, target, price);
  });

  it.each([{ taxInclusive: true }, { currency: 'USD' }])('J9 ignores a price from before a basis change to %o', async (basis) => {
    const edit = setup();
    await edit.opened();
    const before = edit.result.current!;
    const snapshot = { basePrice: { ...original.basePrice, ...basis } };
    edit.read.mockResolvedValueOnce(snapshot);
    await act(async () => before.open(target, 'basePrice'));
    expect(edit.state()).toEqual({ phase: 'open', snapshot, notice: null });
    act(() => before.commit(target, 'basePrice', 2000));
    expect(edit.update).not.toHaveBeenCalled();
  });

  it('J10 ignores a count from before a stock location change at the same quantity', async () => {
    const edit = setup();
    await edit.opened({ stockOnHand: { quantity: 3, location: { id: 'loc-1', name: 'Shop' } } }, 'stockOnHand');
    const before = edit.result.current!;
    const snapshot = { stockOnHand: { quantity: 3, location: { id: 'loc-2', name: 'Shop' } } };
    edit.read.mockResolvedValueOnce(snapshot);
    await act(async () => before.open(target, 'stockOnHand'));
    expect(edit.state()).toEqual({ phase: 'open', snapshot, notice: null });
    act(() => before.commit(target, 'stockOnHand', 5));
    expect(edit.update).not.toHaveBeenCalled();
  });

  type Settled = NonNullable<UseProductEditOptions['onSettled']>;

  async function settling(...commits: [ProductEditField, ProductEditValue][]) {
    const edit = await start();
    const onSettled = vi.fn<Settled>();
    edit.rerender({ onSettled });
    for (const [field, to] of commits) edit.commit(field, to);
    return { ...edit, onSettled };
  }

  it.each<'saved' | 'already' | 'conflict'>(['saved', 'already', 'conflict'])('S1-S3 reports a %s change once with its target', async (status) => {
    const edit = await settling(['basePrice', 2000]);
    expect(edit.onSettled).not.toHaveBeenCalled();
    await edit.answer(0, { status, snapshot: priced });
    expect(edit.onSettled).toHaveBeenCalledExactlyOnceWith(target, status);
  });

  it('S4 reports a write that rejects as unconfirmed', async () => {
    const edit = await settling(['basePrice', 2000]);
    await act(async () => edit.answers[0].reject(new Error('offline')));
    expect(edit.onSettled).toHaveBeenCalledExactlyOnceWith(target, 'unconfirmed');
  });

  it('S5 reports an unanswered write as unconfirmed at 15 s and nothing for the late answer', async () => {
    vi.useFakeTimers();
    const edit = await settling(['basePrice', 2000]);
    await act(async () => { await vi.advanceTimersByTimeAsync(14_999); });
    expect(edit.onSettled).not.toHaveBeenCalled();
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(edit.onSettled).toHaveBeenCalledExactlyOnceWith(target, 'unconfirmed');
    await edit.answer(0, savedPrice);
    expect(edit.onSettled).toHaveBeenCalledTimes(1);
  });

  it('S6 reports nothing for a refused price, then the saved name', async () => {
    const edit = await settling(['basePrice', 2000], ['name', 'Cup']);
    await edit.answer(0, refused);
    edit.calls(price, name);
    expect(edit.onSettled).not.toHaveBeenCalled();
    await edit.answer(1, savedName);
    expect(edit.onSettled).toHaveBeenCalledExactlyOnceWith(target, 'saved');
  });

  it('S7 reports nothing for a read that succeeds, finds nothing or fails', async () => {
    const edit = await settling();
    edit.read.mockResolvedValueOnce(priced).mockResolvedValueOnce(null).mockRejectedValueOnce(new Error('offline'));
    for (const kind of [undefined, 'refused', 'read_failed']) {
      await act(async () => edit.result.current!.open(target, 'basePrice'));
      expect(edit.state().notice?.kind).toBe(kind);
    }
    expect(edit.read).toHaveBeenCalledTimes(4);
    expect(edit.onSettled).not.toHaveBeenCalled();
  });

  it('S8 reports nothing for a commit that sends nothing', async () => {
    const edit = await settling(['basePrice', 1800], ['salePrice', 900]);
    await act(async () => {});
    edit.calls();
    expect(edit.onSettled).not.toHaveBeenCalled();
    edit.commit('basePrice', 2000);
    edit.commit('basePrice', 2100);
    await edit.answer(0, savedPrice);
    edit.calls(price);
    expect(edit.onSettled).toHaveBeenCalledExactlyOnceWith(target, 'saved');
  });

  it.each<'already' | 'conflict'>(['already', 'conflict'])('S9 reports a price %s before the name is sent, then the name as saved', async (status) => {
    const edit = await settling(['basePrice', 2000], ['name', 'Cup']);
    const sent: number[] = [];
    edit.onSettled.mockImplementation(() => { sent.push(edit.update.mock.calls.length); });
    await edit.answer(0, { status, snapshot: priced });
    await edit.answer(1, savedName);
    edit.calls(price, name);
    expect(edit.onSettled.mock.calls).toEqual([[target, status], [target, 'saved']]);
    expect(sent).toEqual([1, 2]);
    expect(edit.state().notice).toEqual({ kind: status, field: 'basePrice', snapshot: priced });
  });

  it('S10 reports a change that is answered after unmount', async () => {
    const edit = await settling(['basePrice', 2000]);
    edit.unmount();
    await edit.answer(0, savedPrice);
    expect(edit.onSettled).toHaveBeenCalledExactlyOnceWith(target, 'saved');
  });

  it.each<[string, Partial<UseProductEditOptions>]>([
    ['store', { context: otherStore }],
    ['cashier', { cashier: { ...cashier, id: '2' } }],
    ['permission', { cashier: { ...cashier, permissions: [] } }],
  ])('S11 reports nothing when the %s changed before the answer', async (_, change) => {
    const edit = await settling(['basePrice', 2000]);
    edit.rerender({ onSettled: edit.onSettled, ...change });
    await edit.answer(0, savedPrice);
    expect(edit.onSettled).not.toHaveBeenCalled();
  });

  it('S12 sends the waiting name when the host throws on the price', async () => {
    const edit = await settling(['basePrice', 2000], ['name', 'Cup']);
    edit.onSettled.mockImplementationOnce(() => { throw new Error('host'); });
    await edit.answer(0, savedPrice);
    expect(edit.onSettled).toHaveBeenCalledExactlyOnceWith(target, 'saved');
    edit.calls(price, name);
    await edit.answer(1, savedName);
    expect(edit.onSettled).toHaveBeenCalledTimes(2);
    expect(edit.state()).toEqual({ phase: 'open', snapshot: renamed, notice: null });
  });

  it('S13 keeps the controller across new functions and calls the newest', async () => {
    const edit = await settling(['basePrice', 2000]);
    const controller = edit.result.current;
    const newest = vi.fn<Settled>();
    for (const onSettled of [vi.fn<Settled>(), newest]) {
      edit.rerender({ onSettled });
      expect(edit.result.current).toBe(controller);
    }
    await edit.answer(0, savedPrice);
    expect(edit.onSettled).not.toHaveBeenCalled();
    expect(newest).toHaveBeenCalledExactlyOnceWith(target, 'saved');
  });
});
