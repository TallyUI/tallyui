import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createRxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { createOrderBuilder, createTaxContext, NOTHING_DUE, orderDraftSchema, REGISTER_CLOSING, taxProviderProps, uuidv7, writeOrderDraft } from '@tallyui/pos';
import { closingByRegister } from '@tallyui/pos/register/closing';
import { TenderPane, type TenderPaneProps } from '../sale/tender-pane';
import { useTender } from '../sale/use-tender';
import { blue, pricing, SaleHarness, sale, traits } from './sale-harness';

type Props = Omit<TenderPaneProps, 'sale' | 'state' | 'dispatch'> & { unavailable?: boolean };
type Completed = NonNullable<Parameters<typeof SaleHarness>[0]['onSaleCompleted']>;
const settings = { ...pricing, taxRatesPpm: { default: 0 } };
const cancelView = () => screen.queryByTestId('tender-cancel-view');
const back = async () => { await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Back' })); }); };
const press = async (id: string) => { await act(async () => { fireEvent.click(screen.getByTestId(id)); }); };

let complete: ReturnType<typeof vi.fn<() => Promise<void>>>;
beforeEach(() => { complete = vi.fn(() => sale.complete()); });
afterEach(() => { cleanup(); closingByRegister.delete('register-1'); });

function Pane({ unavailable, ...props }: Props) {
  const { state, dispatch } = useTender(sale, props.methods);
  const order = unavailable ? { ...sale.order, lineItems: sale.order.lineItems.map((line) => ({ ...line, unavailable: true as const })) } : sale.order;
  return <TenderPane sale={{ ...sale, complete, order }} state={state} dispatch={dispatch} {...props} />;
}

function start(props: Props = {}, onSaleCompleted?: Completed, method: 'cash' | 'external' = 'cash') {
  const tree = (next: Props) => <SaleHarness settings={settings} capabilities={{ orderCreate: 12, cashRounding: true }} onSaleCompleted={onSaleCompleted}>
    {() => <Pane {...next} />}
  </SaleHarness>;
  const root = render(tree(props));
  act(() => sale.add(blue, traits));
  act(() => sale.setUnitPrice(sale.order.lineItems[0].id, 1000));
  act(() => sale.startTender(method));
  return (next: Props) => root.rerender(tree(next));
}

function cash(amountMinor = 1000) {
  act(() => { expect(sale.addTender({ method: 'cash', amountMinor })).not.toBeNull(); });
}

function receipt() {
  expect(sale.stage.kind).toBe('receipt');
  if (sale.stage.kind !== 'receipt') throw new Error('no receipt');
  return sale.stage.order;
}

function hangingSave() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => { resolve = done; });
  return { onSaleCompleted: vi.fn(() => promise), resolve };
}

it('X1: Back completes over-tendered cash once with the same change as Complete sale', async () => {
  start();
  cash(1200);
  await back();
  expect(complete).toHaveBeenCalledTimes(1);
  expect(cancelView()).toBeNull();
  const order = receipt();
  expect(order.payments).toMatchObject([{ method: 'cash', amountMinor: 1000, tenderedMinor: 1200, changeMinor: 200 }]);

  cleanup();
  start();
  cash(1200);
  await press('tender-complete');
  expect(receipt().payments[0].changeMinor).toBe(order.payments[0].changeMinor);
});

it('X2: Back on a part payment opens the cancel view', async () => {
  start();
  cash(400);
  await back();
  expect(cancelView()).not.toBeNull();
  expect(complete).not.toHaveBeenCalled();
  expect(sale.stage.kind).toBe('tender');
});

it('X3: Back with nothing taken returns to the cart', async () => {
  start();
  await back();
  expect(cancelView()).toBeNull();
  expect(complete).not.toHaveBeenCalled();
  expect(sale.stage.kind).toBe('cart');
});

it('X4: Back on a fully paid offline sale opens the cancel view', async () => {
  start({ offline: true });
  cash();
  await back();
  expect(cancelView()).not.toBeNull();
  expect(complete).not.toHaveBeenCalled();
  expect(sale.stage.kind).toBe('tender');
});

it('X5: Back on a part-paid offline sale opens the cancel view', async () => {
  start({ offline: true });
  cash(400);
  await back();
  expect(cancelView()).not.toBeNull();
  expect(complete).not.toHaveBeenCalled();
  expect(sale.stage.kind).toBe('tender');
});

it('X6: Back during a hanging Complete sale leaves that save to finish once', async () => {
  const save = hangingSave();
  start({}, save.onSaleCompleted);
  cash();
  await press('tender-complete');
  expect(sale.saving).toBe(true);
  await back();
  expect(cancelView()).toBeNull();
  expect(complete).toHaveBeenCalledTimes(1);
  expect(sale.stage.kind).toBe('tender');
  await act(async () => { save.resolve(); });
  expect(sale.stage.kind).toBe('receipt');
  expect(save.onSaleCompleted).toHaveBeenCalledTimes(1);
});

it('X7: two clicks on Back in one act complete and save only once', async () => {
  const save = hangingSave();
  start({}, save.onSaleCompleted);
  cash();
  const button = screen.getByRole('button', { name: 'Back' });
  await act(async () => {
    fireEvent.click(button);
    fireEvent.click(button);
  });
  expect(complete).toHaveBeenCalledTimes(1);
  expect(cancelView()).toBeNull();
  await act(async () => { save.resolve(); });
  expect(save.onSaleCompleted).toHaveBeenCalledTimes(1);
  expect(sale.stage.kind).toBe('receipt');
});

it('X7: two host backRequest changes complete and save only once', async () => {
  const save = hangingSave();
  const request = start({ back: false }, save.onSaleCompleted);
  cash();
  request({ back: false, backRequest: 1 });
  expect(complete).toHaveBeenCalledTimes(1);
  request({ back: false, backRequest: 2 });
  expect(complete).toHaveBeenCalledTimes(1);
  expect(cancelView()).toBeNull();
  await act(async () => { save.resolve(); });
  expect(save.onSaleCompleted).toHaveBeenCalledTimes(1);
  expect(sale.stage.kind).toBe('receipt');
});

it('X8: a second Back after the first save rejects opens the cancel view', async () => {
  const onSaleCompleted = vi.fn<Completed>().mockRejectedValue(new Error('disk full'));
  start({}, onSaleCompleted);
  cash();
  await back();
  expect(complete).toHaveBeenCalledTimes(1);
  expect(sale.error).toContain('disk full');
  expect(sale.saving).toBe(true);
  expect(cancelView()).toBeNull();
  await back();
  expect(cancelView()).not.toBeNull();
  expect(complete).toHaveBeenCalledTimes(1);
  expect(onSaleCompleted).toHaveBeenCalledTimes(1);
  expect(sale.stage.kind).toBe('tender');
});

it('X9: Back after Complete sale fails opens the cancel view without retrying', async () => {
  const onSaleCompleted = vi.fn<Completed>().mockRejectedValue(new Error('disk full'));
  start({}, onSaleCompleted);
  cash();
  await press('tender-complete');
  expect(sale.error).toContain('disk full');
  expect(sale.saving).toBe(true);
  await back();
  expect(cancelView()).not.toBeNull();
  expect(complete).toHaveBeenCalledTimes(1);
  expect(sale.stage.kind).toBe('tender');
});

it('X10: after a refused Back, voiding and paying again gives Back a new try', async () => {
  start();
  cash();
  closingByRegister.set('register-1', new Map([[{}, new Promise(() => {}) as never]]));
  await back();
  expect(complete).toHaveBeenCalledTimes(1);
  expect(sale.error).toBe(REGISTER_CLOSING);
  expect(sale.saving).toBe(false);
  expect(sale.stage.kind).toBe('tender');
  closingByRegister.delete('register-1');
  act(() => { expect(sale.voidTender(sale.order.payments[0].id)).toBe(true); });
  expect(sale.order.balanceDueMinor).toBe(1000);
  cash();
  await back();
  expect(complete).toHaveBeenCalledTimes(2);
  expect(sale.stage.kind).toBe('receipt');
});

it('X11: Back completes a paid split once with both legs on the receipt', async () => {
  start();
  cash(400);
  act(() => { sale.addTender({ method: 'external', amountMinor: 600 }); });
  await back();
  expect(complete).toHaveBeenCalledTimes(1);
  expect(receipt().payments).toMatchObject([{ method: 'cash', amountMinor: 400 }, { method: 'external', amountMinor: 600 }]);
});

it('X12a: Back does nothing while completeOnPaid is saving', async () => {
  const save = hangingSave();
  start({ completeOnPaid: true }, save.onSaleCompleted);
  await press('tender-take');
  expect(sale.saving).toBe(true);
  await back();
  expect(cancelView()).toBeNull();
  expect(complete).toHaveBeenCalledTimes(1);
  expect(sale.stage.kind).toBe('tender');
  await act(async () => { save.resolve(); });
  expect(sale.stage.kind).toBe('receipt');
  expect(save.onSaleCompleted).toHaveBeenCalledTimes(1);
});

it('X12b: Back after completeOnPaid fails opens the cancel view without retrying', async () => {
  const onSaleCompleted = vi.fn<Completed>().mockRejectedValue(new Error('disk full'));
  start({ completeOnPaid: true }, onSaleCompleted);
  await press('tender-take');
  expect(sale.error).toContain('disk full');
  expect(sale.saving).toBe(true);
  await back();
  expect(cancelView()).not.toBeNull();
  expect(complete).toHaveBeenCalledTimes(1);
  expect(sale.stage.kind).toBe('tender');
});

it('X13: Back with only the pre-filled card leg returns to the cart', async () => {
  start({}, undefined, 'external');
  expect(sale.order.balanceDueMinor).toBe(0);
  expect(sale.order.payments).toMatchObject([{ method: 'external', amountMinor: 1000 }]);
  expect(sale.order.payments[0].takenAt).toBeUndefined();
  await back();
  expect(complete).not.toHaveBeenCalled();
  expect(sale.stage.kind).toBe('cart');
});

it('X15: Back opens the cancel view when an unavailable line prevents completion', async () => {
  start({ unavailable: true });
  cash();
  expect(screen.getByTestId('tender-complete').getAttribute('aria-disabled')).toBe('true');
  expect(sale.order.balanceDueMinor).toBe(0);
  await back();
  expect(cancelView()).not.toBeNull();
  expect(complete).not.toHaveBeenCalled();
  expect(sale.stage.kind).toBe('tender');
});

it('X17: after Keep taking payment, Back can complete when back online', async () => {
  const rerender = start({ offline: true });
  cash();
  await back();
  expect(cancelView()).not.toBeNull();
  expect(complete).not.toHaveBeenCalled();
  expect(sale.stage.kind).toBe('tender');
  await press('tender-cancel-keep');
  rerender({ offline: false });
  await back();
  expect(complete).toHaveBeenCalledTimes(1);
  expect(sale.stage.kind).toBe('receipt');
});

it('X18: Back completes a paid sale once after a refused extra payment', async () => {
  start();
  cash();
  act(() => { sale.addTender({ method: 'cash', amountMinor: 100 }); });
  expect(sale.error).toBe(NOTHING_DUE);
  await back();
  expect(complete).toHaveBeenCalledTimes(1);
  expect(cancelView()).toBeNull();
  expect(sale.stage.kind).toBe('receipt');
});

it('X19: Back completes after the register stops blocking Complete sale', async () => {
  start();
  cash();
  closingByRegister.set('register-1', new Map([[{}, new Promise(() => {}) as never]]));
  await press('tender-complete');
  expect(complete).toHaveBeenCalledTimes(1);
  expect(sale.error).toBe(REGISTER_CLOSING);
  expect(sale.saving).toBe(false);
  closingByRegister.delete('register-1');
  await back();
  expect(complete).toHaveBeenCalledTimes(2);
  expect(sale.stage.kind).toBe('receipt');
});

it('X20: a second Back while the register is still closing opens the cancel view without retrying', async () => {
  start();
  cash();
  closingByRegister.set('register-1', new Map([[{}, new Promise(() => {}) as never]]));
  await back();
  expect(complete).toHaveBeenCalledTimes(1);
  expect(sale.error).toBe(REGISTER_CLOSING);
  expect(sale.saving).toBe(false);
  expect(cancelView()).toBeNull();
  await back();
  expect(cancelView()).not.toBeNull();
  expect(complete).toHaveBeenCalledTimes(1);
  expect(sale.stage.kind).toBe('tender');
});

it('X21: Back during a save started by the host leaves that save to finish once', async () => {
  const save = hangingSave();
  start({}, save.onSaleCompleted);
  cash();
  await act(async () => { void sale.complete(); });
  expect(sale.saving).toBe(true);
  await back();
  expect(cancelView()).toBeNull();
  expect(complete).not.toHaveBeenCalled();
  expect(sale.stage.kind).toBe('tender');
  await act(async () => { save.resolve(); });
  expect(sale.stage.kind).toBe('receipt');
  expect(save.onSaleCompleted).toHaveBeenCalledTimes(1);
});

it('X22: Back with cash taken and a pre-filled card opens the cancel view', async () => {
  start();
  cash(400);
  act(() => sale.startTender('external'));
  expect(sale.order.balanceDueMinor).toBe(0);
  expect(sale.order.payments[1]).toMatchObject({ method: 'external', amountMinor: 600 });
  expect(sale.order.payments[1].takenAt).toBeUndefined();
  await back();
  expect(complete).not.toHaveBeenCalled();
  expect(cancelView()).not.toBeNull();
});

it('X23: Cancel and void returns to the cart with the cash voided and the pre-filled card removed', async () => {
  start();
  cash(400);
  act(() => sale.startTender('external'));
  await back();
  await press('tender-cancel-confirm');
  expect(complete).not.toHaveBeenCalled();
  expect(sale.stage.kind).toBe('cart');
  expect(sale.order.payments).toMatchObject([{ method: 'cash', amountMinor: 400, status: 'voided' }]);
});

it('X24: after Keep taking payment, Complete sale confirms the pre-filled card once', async () => {
  start();
  cash(400);
  act(() => sale.startTender('external'));
  await back();
  await press('tender-cancel-keep');
  expect(complete).not.toHaveBeenCalled();
  await press('tender-complete');
  expect(complete).toHaveBeenCalledTimes(1);
  expect(receipt().payments).toMatchObject([{ method: 'cash', amountMinor: 400 }, { method: 'external', amountMinor: 600 }]);
});

it('X25: Back with cash taken and the remaining cash filled in opens the cancel view', async () => {
  start();
  cash(400);
  act(() => sale.setTender({ method: 'cash', amountMinor: 600 }));
  expect(sale.order.balanceDueMinor).toBe(0);
  expect(sale.order.payments[1].takenAt).toBeUndefined();
  await back();
  expect(complete).not.toHaveBeenCalled();
  expect(cancelView()).not.toBeNull();
});

it('X26: Back does nothing while Complete sale saves cash and a pre-filled card', async () => {
  const save = hangingSave();
  start({}, save.onSaleCompleted);
  cash(400);
  act(() => sale.startTender('external'));
  await press('tender-complete');
  expect(sale.saving).toBe(true);
  await back();
  expect(cancelView()).toBeNull();
  expect(complete).toHaveBeenCalledTimes(1);
  expect(sale.stage.kind).toBe('tender');
  await act(async () => { save.resolve(); });
  expect(receipt().payments).toMatchObject([{ method: 'cash', amountMinor: 400 }, { method: 'external', amountMinor: 600 }]);
  expect(save.onSaleCompleted).toHaveBeenCalledTimes(1);
});

it('X27: Back opens the cancel view without retrying after saving cash and a pre-filled card fails', async () => {
  const onSaleCompleted = vi.fn<Completed>().mockRejectedValue(new Error('disk full'));
  start({}, onSaleCompleted);
  cash(400);
  act(() => sale.startTender('external'));
  await press('tender-complete');
  expect(sale.error).toContain('disk full');
  expect(sale.saving).toBe(true);
  await back();
  expect(cancelView()).not.toBeNull();
  expect(complete).toHaveBeenCalledTimes(1);
  expect(sale.stage.kind).toBe('tender');
});

it('X28: Back completes once with a resumed cash payment held without takenAt and the rest taken now', async () => {
  const db = await createRxDatabase({ name: `held${uuidv7().replaceAll('-', '')}`, storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }), multiInstance: false });
  try {
    await db.addCollections({ pos_drafts: { schema: orderDraftSchema } });
    const builder = createOrderBuilder({ currency: 'EUR', taxContext: createTaxContext(taxProviderProps(settings)) });
    builder.addLine({ productId: 'shirt', name: 'Shirt', unitPrice: { amount: 1000, currency: 'EUR' } });
    builder.addPayment({ method: 'cash', amountMinor: 400 });
    const id = await writeOrderDraft(db.pos_drafts, builder.getSnapshot());
    render(<SaleHarness settings={settings} capabilities={{ orderCreate: 12, cashRounding: true }} drafts={db.pos_drafts}>{() => <Pane />}</SaleHarness>);
    await act(async () => { expect(await sale.resume(id)).toBeNull(); });
    act(() => sale.startTender('cash'));
    cash(600);
    const [old] = sale.order.payments;
    expect(old).toMatchObject({ method: 'cash', amountMinor: 400 });
    expect(old.takenAt).toBeUndefined();
    expect(sale.tenderHeld(old.id)).toBe(true);
    expect(complete).not.toHaveBeenCalled();
    await back();
    expect(complete).toHaveBeenCalledTimes(1);
    expect(sale.stage.kind).toBe('receipt');
  } finally {
    cleanup();
    await db.remove();
  }
});
