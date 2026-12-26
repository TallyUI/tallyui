import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { closingByRegister } from '@tallyui/pos/register/closing';
import { TenderPane, type TenderPaneProps } from '../sale/tender-pane';
import { useTender } from '../sale/use-tender';
import { blue, pricing, SaleHarness, sale, traits } from './sale-harness';

type Props = Omit<TenderPaneProps, 'sale' | 'state' | 'dispatch'> & { canContinue?: boolean };
type Completed = NonNullable<Parameters<typeof SaleHarness>[0]['onSaleCompleted']>;
const press = (id: string) => fireEvent.click(screen.getByTestId(id));
const take = async () => { await act(async () => { press('tender-take'); }); };
const advance = async (ms: number) => { await act(async () => { vi.advanceTimersByTime(ms); }); };
const notice = () => screen.queryByTestId('tender-slow-save');

let complete: ReturnType<typeof vi.fn<() => Promise<void>>>;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  complete = vi.fn(() => sale.complete());
});
afterEach(() => { cleanup(); closingByRegister.delete('register-1'); vi.useRealTimers(); });

function Pane({ canContinue = sale.canContinue, ...props }: Props) {
  const { state, dispatch } = useTender(sale, props.methods);
  return <TenderPane sale={{ ...sale, complete, canContinue }} state={state} dispatch={dispatch} {...props} />;
}

function start(props: Props, onSaleCompleted: Completed) {
  render(<SaleHarness settings={{ ...pricing, taxRatesPpm: { default: 0 } }} capabilities={{ orderCreate: 12, cashRounding: true }} onSaleCompleted={onSaleCompleted}>
    {() => <Pane {...props} />}
  </SaleHarness>);
  act(() => sale.add(blue, traits));
  act(() => sale.setUnitPrice(sale.order.lineItems[0].id, 1000));
  act(() => sale.startTender('cash'));
}

function hangingSave() {
  let resolve!: () => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<void>((done, fail) => { resolve = done; reject = fail; });
  return { onSaleCompleted: () => promise, resolve, reject };
}

it('SS1: automatic completion shows the slow-save alert at four seconds until receipt', { timeout: 20_000 }, async () => {
  const save = hangingSave();
  start({ completeOnPaid: true }, save.onSaleCompleted);
  await take();
  await advance(3999);
  expect(notice()).toBeNull();
  await advance(1);
  expect(notice()).toBe(screen.getByRole('alert'));
  expect(notice()?.textContent).toBe("The store isn't answering. Keep waiting.");
  expect(complete).toHaveBeenCalledTimes(1);
  await act(async () => { save.resolve(); });
  expect(sale.stage.kind).toBe('receipt');
  expect(notice()).toBeNull();
});

it('SS2: pressing Complete sale starts the same four-second notice', { timeout: 20_000 }, async () => {
  const save = hangingSave();
  start({}, save.onSaleCompleted);
  await take();
  await advance(4000);
  expect(notice()).toBeNull();
  await act(async () => { press('tender-complete'); });
  await advance(3999);
  expect(notice()).toBeNull();
  await advance(1);
  expect(notice()).not.toBeNull();
  await act(async () => { save.resolve(); });
  expect(notice()).toBeNull();
});

it('SS3: a completion that settles at one second never shows the notice', { timeout: 20_000 }, async () => {
  const save = hangingSave();
  start({ completeOnPaid: true }, save.onSaleCompleted);
  const timersBefore = vi.getTimerCount();
  await take();
  await advance(1000);
  expect(notice()).toBeNull();
  await act(async () => { save.resolve(); });
  expect(sale.stage.kind).toBe('receipt');
  expect(vi.getTimerCount()).toBe(timersBefore);
  await advance(5000);
  expect(notice()).toBeNull();
  expect(sale.stage.kind).toBe('receipt');
});

it('SS4: a slow failure clears the notice and offers Retry with the save error', { timeout: 20_000 }, async () => {
  const save = hangingSave();
  start({ completeOnPaid: true }, save.onSaleCompleted);
  await take();
  await advance(4000);
  expect(notice()).not.toBeNull();
  await advance(1000);
  await act(async () => { save.reject(new Error('disk full')); });
  expect(notice()).toBeNull();
  expect(screen.getAllByRole('alert').map((alert) => alert.textContent)).toContain('The sale could not be saved: disk full');
  expect(screen.getByTestId('tender-complete').textContent).toBe('Retry');
});

it('SS5: Retry starts a fresh four seconds and leaves the old error visible while saving', { timeout: 20_000 }, async () => {
  const save = hangingSave();
  const onSaleCompleted = vi.fn<Completed>(save.onSaleCompleted).mockImplementationOnce(() => { throw new Error('disk full'); });
  start({ completeOnPaid: true }, onSaleCompleted);
  await take();
  expect(notice()).toBeNull();
  await advance(10000);
  expect(notice()).toBeNull();
  expect(screen.getByTestId('tender-complete').textContent).toBe('Retry');
  await act(async () => { press('tender-complete'); });
  await advance(3999);
  expect(notice()).toBeNull();
  await advance(1);
  expect(notice()).not.toBeNull();
  expect(screen.getAllByRole('alert').map((alert) => alert.textContent)).toContain('The sale could not be saved: disk full');
  await act(async () => { save.resolve(); });
  expect(sale.stage.kind).toBe('receipt');
  expect(notice()).toBeNull();
  expect(complete).toHaveBeenCalledTimes(2);
});

it('SS6: a second Complete press shares the save without restarting its timer', { timeout: 20_000 }, async () => {
  const save = hangingSave();
  start({}, save.onSaleCompleted);
  await take();
  await act(async () => { press('tender-complete'); });
  await advance(2000);
  await act(async () => { press('tender-complete'); });
  expect(complete).toHaveBeenCalledTimes(2);
  expect(complete.mock.results[1].value).toBe(complete.mock.results[0].value);
  await advance(1999);
  expect(notice()).toBeNull();
  await advance(1);
  expect(notice()).not.toBeNull();
  await act(async () => { save.resolve(); });
  expect(sale.stage.kind).toBe('receipt');
});

it('SS7: a refusal during register close preserves the original save timer', { timeout: 20_000 }, async () => {
  const save = hangingSave();
  start({}, save.onSaleCompleted);
  await take();
  await act(async () => { press('tender-complete'); });
  await advance(2000);
  closingByRegister.set('register-1', new Map([[{}, new Promise(() => {}) as never]]));
  await act(async () => { press('tender-complete'); });
  expect(complete).toHaveBeenCalledTimes(2);
  expect(screen.getByRole('alert').textContent).toBe('The register is closing. Wait for the close to finish, then try again.');
  await advance(2000);
  expect(notice()).not.toBeNull();
  await act(async () => { save.resolve(); });
  expect(sale.stage.kind).toBe('receipt');
});

it('SS8: a stored sale offers Continue instead of the slow-save notice', { timeout: 20_000 }, async () => {
  const save = hangingSave();
  start({ canContinue: true }, save.onSaleCompleted);
  await take();
  await act(async () => { press('tender-complete'); });
  expect(complete).toHaveBeenCalledTimes(1);
  await advance(4000);
  expect(notice()).toBeNull();
  expect(screen.getByText('This sale is stored and will be sent. Continue to the next sale.')).toBeTruthy();
  await act(async () => { save.resolve(); });
});

it('SS9: a hanging save that fails after a refused press clears the notice and offers Retry', { timeout: 20_000 }, async () => {
  const save = hangingSave();
  const onSaleCompleted = vi.fn<Completed>(save.onSaleCompleted).mockImplementationOnce(() => { throw new Error('first attempt failed'); });
  start({ completeOnPaid: true }, onSaleCompleted);
  await take();
  await act(async () => { press('tender-complete'); });
  await advance(2000);
  closingByRegister.set('register-1', new Map([[{}, new Promise(() => {}) as never]]));
  await act(async () => { press('tender-complete'); });
  expect(screen.getByRole('alert').textContent).toBe('The register is closing. Wait for the close to finish, then try again.');
  closingByRegister.delete('register-1');
  await advance(2000);
  expect(notice()).not.toBeNull();
  await act(async () => { save.reject(new Error('disk full')); });
  expect(notice()).toBeNull();
  expect(screen.getAllByRole('alert').map((alert) => alert.textContent)).toContain('The sale could not be saved: disk full');
  expect(screen.getByTestId('tender-complete').textContent).toBe('Retry');
});
