import * as React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { paymentMethodOf, type PaymentMethodDescriptor } from '@tallyui/core';
import {
  createPaymentDriverRegistry, createSimulatedDriver, SIMULATED_PROVIDER,
  type DriverAvailability, type PaymentDriver, type PaymentDriverRegistry,
} from '@tallyui/pos';
import { TenderPane, type TenderPaneProps } from '../sale/tender-pane';
import { openingMethodId, useTender } from '../sale/use-tender';
import { blue, pricing, SaleHarness, sale, traits } from './sale-harness';

type Props = Omit<TenderPaneProps, 'sale' | 'state' | 'dispatch'>;
const reader: PaymentMethodDescriptor = {
  ...paymentMethodOf('external'), id: 'reader', title: 'Simulated card reader',
  capture: { mode: 'device', provider: SIMULATED_PROVIDER, hardware: { discovery: 'sdk', transports: [{ transport: 'bluetooth', offline: 'none', tips: 'none' }] } },
};
const card = { ...paymentMethodOf('external'), unavailable: { message: 'Card machine is offline' } };
const till2 = { ...paymentMethodOf('cash'), id: 'till-2', title: 'Till 2 cash' };
const cashOut = { ...paymentMethodOf('cash'), unavailable: { message: 'Drawer is locked' } };
const press = (id: string) => fireEvent.click(screen.getByTestId(id));
const disabled = (id: string) => screen.getByTestId(id).getAttribute('aria-disabled') === 'true';
const driverOf = (availability?: DriverAvailability) => createSimulatedDriver({ timing: { connectMs: 0, decisionMs: 0, readWindowMs: 0 }, availability });
afterEach(cleanup);

function Pane(props: Props) {
  const { state, dispatch } = useTender(sale, props.methods);
  return <TenderPane sale={sale} state={state} dispatch={dispatch} {...props} />;
}

function registryOf(driver: PaymentDriver): PaymentDriverRegistry {
  const registry = createPaymentDriverRegistry();
  registry.register(driver);
  return registry;
}

function start(props: Props) {
  const tree = (extra: Props) => <SaleHarness settings={{ ...pricing, taxRatesPpm: { default: 0 } }} capabilities={{ orderCreate: 12, cashRounding: true }}>
    {() => <Pane {...props} {...extra} />}
  </SaleHarness>;
  const root = render(tree({}));
  act(() => sale.add(blue, traits));
  act(() => sale.setUnitPrice(sale.order.lineItems[0].id, 1000));
  act(() => sale.startTender('cash'));
  return (extra: Props) => root.rerender(tree(extra));
}

it('a descriptor-unavailable method leaves the grid with its own message', { timeout: 20_000 }, () => {
  start({ methods: [paymentMethodOf('cash'), card] });
  expect(screen.queryByTestId('tender-method-external')).toBeNull();
  expect(screen.getByTestId('tender-method-cash')).not.toBeNull();
  expect(disabled('tender-method-cash')).toBe(false);
  expect(screen.getByTestId('tender-unavailable-toggle').textContent).toBe('Card terminal is not available right now');
  press('tender-unavailable-toggle');
  expect(screen.getByTestId('tender-unavailable-external-reason').textContent).toBe('Card machine is offline');
});

it('descriptor and driver reasons fold together', { timeout: 20_000 }, () => {
  start({ methods: [paymentMethodOf('cash'), card, reader], drivers: registryOf(driverOf({ available: false, reason: 'bluetooth_off' })) });
  expect(screen.getByTestId('tender-unavailable-toggle').textContent).toBe('2 not available right now');
  press('tender-unavailable-toggle');
  expect(screen.getByTestId('tender-unavailable-external-reason').textContent).toBe('Card machine is offline');
  expect(screen.getByTestId('tender-unavailable-reader-reason').textContent).toBe('Turn on Bluetooth to use the reader');
});

it('the descriptor message wins over the driver', { timeout: 20_000 }, () => {
  const methods = [paymentMethodOf('cash'), { ...reader, unavailable: { message: 'Reader is in for repair' } }];
  for (const driver of [driverOf(), driverOf({ available: false, reason: 'bluetooth_off' })]) {
    start({ methods, drivers: registryOf(driver) });
    expect(screen.queryByTestId('tender-method-reader')).toBeNull();
    press('tender-unavailable-toggle');
    expect(screen.getByTestId('tender-unavailable-reader-reason').textContent).toBe('Reader is in for repair');
    cleanup();
  }
});

it('the opening method skips an unavailable cash method', { timeout: 20_000 }, () => {
  start({ methods: [cashOut, till2, paymentMethodOf('external')] });
  expect(screen.getByTestId('tender-method-till-2').getAttribute('aria-selected')).toBe('true');
  expect(screen.getByTestId('tender-take')).not.toBeNull();
  expect(openingMethodId('cash', [cashOut, till2])).toBe('till-2');
});

it('no Take on an unavailable opening method until another is picked', { timeout: 20_000 }, () => {
  start({ methods: [cashOut, paymentMethodOf('external')] });
  expect(screen.queryByTestId('tender-take')).toBeNull();
  expect(screen.queryByTestId('tender-method-cash')).toBeNull();
  press('tender-method-external');
  expect(screen.getByTestId('tender-take')).not.toBeNull();
});

it('a leg taken before the method became unavailable stays voidable', { timeout: 20_000 }, async () => {
  const rerender = start({ methods: [paymentMethodOf('cash'), paymentMethodOf('external')] });
  press('tender-method-external');
  await act(async () => { press('tender-take'); });
  const id = sale.order.payments[0].id;
  rerender({ methods: [paymentMethodOf('cash'), card] });
  expect(screen.getByTestId(`tender-leg-${id}`)).not.toBeNull();
  expect(screen.getByTestId(`tender-leg-${id}-void`)).not.toBeNull();
});
