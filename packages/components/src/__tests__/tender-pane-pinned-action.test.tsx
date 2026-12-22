import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { defaultPaymentMethods, paymentMethodOf, type PaymentMethodDescriptor } from '@tallyui/core';
import { createPaymentDriverRegistry, createSimulatedDriver, SIMULATED_PROVIDER } from '@tallyui/pos';
import { Tender } from '../sale/tender';
import { blue, click, SaleHarness, sale, traits } from './sale-harness';

afterEach(() => { cleanup(); vi.useRealTimers(); });

type Props = Omit<Parameters<typeof Tender>[0], 'sale'>;
function start(props: Props, overrides: Partial<typeof sale> = {}) {
  const tree = (options: Props, extra: Partial<typeof sale>) => <SaleHarness capabilities={{ orderCreate: 12, cashRounding: true }}>
    {(current) => <Tender sale={{ ...current, ...extra }} {...options} />}
  </SaleHarness>;
  const root = render(tree(props, overrides));
  act(() => sale.add(blue, traits));
  act(() => sale.startTender('cash'));
  return (options: Props, extra = overrides) => root.rerender(tree(options, extra));
}

const press = (id: string) => fireEvent.click(screen.getByTestId(id));
const scroll = () => within(screen.getByTestId('tender-scroll'));
const pinned = () => within(screen.getByTestId('tender-pinned'));

it('T1 keeps the original pane without pinnedAction or with false', () => {
  const rerender = start({});
  for (const props of [{}, { pinnedAction: false }]) {
    rerender(props);
    expect(screen.queryByTestId('tender-scroll')).toBeNull();
    expect(screen.queryByTestId('tender-pinned')).toBeNull();
    expect(within(screen.getByTestId('tender-entry')).getByTestId('tender-take')).toBe(screen.getByTestId('tender-take'));
    expect(screen.getByTestId('tender-complete').parentElement).toBe(screen.getByTestId('tender-pane'));
  }
});

it('T2 pins the refusal and Take, and submits the same payment as the original pane', () => {
  const addTender = vi.fn<typeof sale.addTender>((input) => sale.addTender(input)).mockReturnValueOnce(null);
  const rerender = start({}, { addTender });
  act(() => { sale.addTender({ method: 'cash', amountMinor: 100 }); });
  press('tender-take');
  rerender({ pinnedAction: true });
  for (const id of ['headline', 'figure', 'ledger', 'methods', 'split-chip', 'quick', 'keypad']) {
    expect(scroll().getByTestId(`tender-${id}`)).toBeTruthy();
  }
  expect(scroll().getByRole('button', { name: 'Back' })).toBeTruthy();
  expect(scroll().getByTestId('tender-complete')).toBe(screen.getByTestId('tender-complete'));
  expect(pinned().getByRole('alert').textContent).toContain("payment wasn't taken");
  expect(pinned().getByTestId('tender-take')).toBe(screen.getByTestId('tender-take'));
  press('tender-take');
  expect(addTender).toHaveBeenCalledTimes(2);
  expect(addTender.mock.calls[1]).toEqual(addTender.mock.calls[0]);
  expect(sale.order.balanceDueMinor).toBe(0);
});

it('T3 scrolls the pick list in place of the keypad and keeps Take pinned', () => {
  start({ pinnedAction: true, pickList: <div>Items</div> });
  press('tender-split-chip');
  press('tender-pick-items');
  expect(scroll().getByTestId('tender-pick-list').textContent).toBe('Items');
  expect(screen.queryByTestId('tender-keypad')).toBeNull();
  expect(screen.queryByTestId('tender-quick')).toBeNull();
  expect(scroll().getByTestId('tender-complete')).toBe(screen.getByTestId('tender-complete'));
  expect(pinned().getByTestId('tender-take')).toBe(screen.getByTestId('tender-take'));
});

it('T4 omits an empty pinned area and keeps alerts when no method is selected', () => {
  const noCash = { pinnedAction: true, methods: [paymentMethodOf('external')] };
  const rerender = start(noCash, { addTender: () => null });
  expect(screen.queryByTestId('tender-pinned')).toBeNull();
  expect(screen.queryByTestId('tender-take')).toBeNull();
  rerender({ pinnedAction: true });
  press('tender-take');
  rerender(noCash);
  expect(screen.queryByTestId('tender-take')).toBeNull();
  expect(pinned().getByRole('alert').textContent).toContain("payment wasn't taken");
  expect(scroll().getByTestId('tender-keypad')).toBeTruthy();
  expect(scroll().getByTestId('tender-complete')).toBe(screen.getByTestId('tender-complete'));
});

it('T5 keeps the scroll mounted and pins completion and save notices once paid', () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const rerender = start({ pinnedAction: true }, { complete: () => new Promise<void>(() => {}) });
  const original = screen.getByTestId('tender-scroll');
  press('tender-take');
  expect(screen.getByTestId('tender-scroll')).toBe(original);
  expect(scroll().getByTestId('tender-headline')).toBeTruthy();
  expect(scroll().getByTestId('tender-ledger')).toBeTruthy();
  expect(scroll().getByRole('button', { name: 'Back' })).toBeTruthy();
  expect(screen.queryByTestId('tender-take')).toBeNull();
  expect(pinned().getByTestId('tender-complete')).toBe(screen.getByTestId('tender-complete'));
  press('tender-complete');
  act(() => { vi.advanceTimersByTime(4000); });
  expect(pinned().getByTestId('tender-slow-save')).toBeTruthy();
  rerender({ pinnedAction: true }, { error: 'Save failed', canContinue: true });
  expect(pinned().getByRole('alert').textContent).toBe('Save failed');
  expect(pinned().getByRole('button', { name: 'Continue' })).toBe(screen.getByRole('button', { name: 'Continue' }));
});

it('T6 scrolls cancel payment and terminal collection without a pinned area', async () => {
  const driver = createSimulatedDriver({ timing: { connectMs: 0, decisionMs: 0, readWindowMs: 0 } });
  const drivers = createPaymentDriverRegistry();
  drivers.register(driver);
  const reader: PaymentMethodDescriptor = {
    ...paymentMethodOf('external'), id: 'reader', title: 'Reader',
    capture: { mode: 'device', provider: SIMULATED_PROVIDER, hardware: { discovery: 'sdk', transports: [{ transport: 'bluetooth', offline: 'none', tips: 'none' }] } },
  };
  start({ pinnedAction: true, drivers, methods: [...defaultPaymentMethods(), reader] });
  act(() => { sale.addTender({ method: 'cash', amountMinor: 100 }); });
  click('Back');
  expect(scroll().getByTestId('tender-cancel-view')).toBeTruthy();
  expect(screen.queryByTestId('tender-pinned')).toBeNull();
  expect(screen.queryByTestId('tender-take')).toBeNull();
  expect(screen.queryByTestId('tender-complete')).toBeNull();
  press('tender-cancel-keep');
  await act(async () => {
    const found = (await driver.discoverReaders!('bluetooth')).find((r) => r.id === 'sim-cancel')!;
    await driver.connect!(found, null);
  });
  press('tender-method-reader');
  await act(async () => { press('tender-take'); });
  expect(scroll().getByTestId('terminal-leg')).toBeTruthy();
  expect(screen.queryByTestId('tender-pinned')).toBeNull();
  expect(screen.queryByTestId('tender-take')).toBeNull();
  expect(screen.queryByTestId('tender-complete')).toBeNull();
  await act(async () => { press('terminal-leg-cancel'); });
  await screen.findByTestId('terminal-leg-another');
}, 20_000);
