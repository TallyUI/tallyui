import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { paymentMethodOf, type PaymentMethodDescriptor } from '@tallyui/core';
import { TenderPane, type TenderPaneProps } from '../sale/tender-pane';
import { TenderLedger } from '../sale/tender-ledger';
import { Tender } from '../sale/tender';
import { useTender } from '../sale/use-tender';
import { blue, pricing, SaleHarness, sale, traits } from './sale-harness';

type Props = Omit<TenderPaneProps, 'sale' | 'state' | 'dispatch'>;
const cash = paymentMethodOf('cash');
const card = paymentMethodOf('external');
const press = (id: string) => fireEvent.click(screen.getByTestId(id));
const take = () => press('tender-take');
const disabled = (id: string) => screen.getByTestId(id).getAttribute('aria-disabled') === 'true';
const enter = (minor: number) => { for (const digit of String(minor)) press(`tender-keypad-key-${digit}`); };
const notes = () => document.querySelectorAll('[data-testid^="tender-leg-"][data-testid$="-note"]');
const cashLater = (method: PaymentMethodDescriptor) => method.kind === 'cash';
afterEach(cleanup);

function Pane(props: Props) {
  const { state, dispatch } = useTender(sale, props.methods);
  return <TenderPane sale={sale} state={state} dispatch={dispatch} {...props} />;
}

function start(props: Props = {}, wrapper = false) {
  const tree = (show: boolean) => <SaleHarness settings={{ ...pricing, taxRatesPpm: { default: 0 } }} capabilities={{ orderCreate: 12, cashRounding: true }}>
    {(current) => <>{show ? wrapper ? <Tender sale={current} {...props} /> : <Pane {...props} /> : null}
      {props.ledger === false ? <TenderLedger sale={current} /> : null}</>}
  </SaleHarness>;
  const root = render(tree(true));
  act(() => sale.add(blue, traits));
  act(() => sale.setUnitPrice(sale.order.lineItems[0].id, 1000));
  act(() => sale.startTender('cash'));
  return (visible: boolean) => root.rerender(tree(visible));
}

/** Takes 4.00 of the 10.00 balance in cash and returns the leg's id. */
function takePartCash(): string {
  enter(400);
  take();
  expect(sale.order.payments).toHaveLength(1);
  return sale.order.payments[0].id;
}

const recordedOffline: NonNullable<Props['legNote']> = (leg) => leg.method === 'cash' ? 'Recorded offline' : null;

it('L1: TenderPane passes legNote to its ledger', () => {
  start({ legNote: recordedOffline, methods: [cash, card] });
  const id = takePartCash();
  expect(screen.getByTestId(`tender-leg-${id}-note`).textContent).toBe('Recorded offline');
});

it('L2: Tender passes legNote through to the pane', () => {
  start({ legNote: recordedOffline, methods: [cash, card] }, true);
  const id = takePartCash();
  expect(screen.getByTestId(`tender-leg-${id}-note`).textContent).toBe('Recorded offline');
});

it('L3: a legNote returning null draws no note', () => {
  start({ legNote: () => null, methods: [cash, card] });
  const id = takePartCash();
  expect(screen.getByTestId(`tender-leg-${id}`)).not.toBeNull();
  expect(notes()).toHaveLength(0);
});

it('O1: offline without settlesLater shows the header word and today\'s tile line', () => {
  start({ offline: true, methods: [cash, card] });
  expect(screen.getByTestId('tender-offline').textContent).toBe('Offline');
  for (const method of [cash, card]) {
    expect(screen.getByTestId(`tender-method-${method.id}-offline`).textContent).toBe('Offline');
    expect(screen.queryByTestId(`tender-method-${method.id}-sent-later`)).toBeNull();
    expect(screen.queryByTestId(`tender-method-${method.id}-needs-connection`)).toBeNull();
    expect(disabled(`tender-method-${method.id}`)).toBe(false);
  }
});

it('O2: settlesLater picks the settles-later pair or Needs a connection per tile', () => {
  start({ offline: true, settlesLater: cashLater, methods: [cash, card] });
  const later = screen.getByTestId(`tender-method-${cash.id}-sent-later`);
  expect(Array.from(later.children, (line) => line.textContent)).toEqual(['Sent when back online', 'Store may refuse']);
  expect(screen.queryByTestId(`tender-method-${cash.id}-offline`)).toBeNull();
  expect(screen.queryByTestId(`tender-method-${cash.id}-needs-connection`)).toBeNull();
  expect(screen.getByTestId(`tender-method-${card.id}-needs-connection`).textContent).toBe('Needs a connection');
  expect(screen.queryByTestId(`tender-method-${card.id}-offline`)).toBeNull();
  expect(screen.queryByTestId(`tender-method-${card.id}-sent-later`)).toBeNull();
  expect(screen.getByTestId('tender-offline').textContent).toBe('Offline');
});

it('O3: a tile that needs a connection still takes: nothing is disabled', () => {
  const onTaken = vi.fn();
  start({ offline: true, settlesLater: cashLater, onTaken, methods: [cash, card] });
  expect(disabled(`tender-method-${card.id}`)).toBe(false);
  press(`tender-method-${card.id}`);
  expect(screen.getByTestId(`tender-method-${card.id}-needs-connection`)).not.toBeNull();
  expect(disabled('tender-take')).toBe(false);
  take();
  expect(sale.order.payments).toMatchObject([{ method: 'external', amountMinor: 1000 }]);
  expect(onTaken).toHaveBeenCalledTimes(1);
});

it('O4: a settlesLater that throws reads as Needs a connection', () => {
  const settlesLater = vi.fn((method: PaymentMethodDescriptor): boolean => { throw new Error(`no policy for ${method.id}`); });
  start({ offline: true, settlesLater, methods: [cash, card] });
  expect(screen.getByTestId('tender-pane')).not.toBeNull();
  for (const method of [cash, card]) {
    expect(screen.getByTestId(`tender-method-${method.id}-needs-connection`).textContent).toBe('Needs a connection');
    expect(screen.queryByTestId(`tender-method-${method.id}-sent-later`)).toBeNull();
  }
  expect(settlesLater).toHaveBeenCalled();
});

it('O5: online, settlesLater is never called and no offline line shows', () => {
  const settlesLater = vi.fn(cashLater);
  start({ settlesLater, methods: [cash, card] });
  expect(screen.getByTestId('tender-pane')).not.toBeNull();
  expect(settlesLater).not.toHaveBeenCalled();
  expect(screen.queryByTestId('tender-offline')).toBeNull();
  for (const method of [cash, card]) {
    for (const line of ['offline', 'sent-later', 'needs-connection']) expect(screen.queryByTestId(`tender-method-${method.id}-${line}`)).toBeNull();
  }
});

it('O6: Tender passes offline and settlesLater through to the pane', () => {
  start({ offline: true, settlesLater: cashLater, methods: [cash, card] }, true);
  const later = screen.getByTestId(`tender-method-${cash.id}-sent-later`);
  expect(Array.from(later.children, (line) => line.textContent)).toEqual(['Sent when back online', 'Store may refuse']);
  expect(screen.getByTestId(`tender-method-${card.id}-needs-connection`).textContent).toBe('Needs a connection');
});
