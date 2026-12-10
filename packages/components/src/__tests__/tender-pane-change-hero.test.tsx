import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { formatMoney } from '@tallyui/core';
import { Tender } from '../sale/tender';
import { tillChangeMinor } from '../sale/till-change';
import { blue, pricing, SaleHarness, sale, traits } from './sale-harness';

// #1955 Q2: once Take leaves nothing due (the sale not yet completed), the change, or Paid in full, is the headline's hero.
afterEach(() => cleanup());

const settings = { ...pricing, taxRatesPpm: { default: 0 } };
const money = (amount: number) => formatMoney({ amount, currency: 'EUR' }) ?? '';
const text = (id: string) => screen.getByTestId(id).textContent;
const press = (id: string) => fireEvent.click(screen.getByTestId(id));
// jsdom renders no NativeWind classes: read the className the nearest component above the host node was rendered with
// (as catalogue-poster-tile.test.tsx does).
function classes(id: string) {
  const node = screen.getByTestId(id);
  const key = Object.keys(node).find((name) => name.startsWith('__reactFiber$'))!;
  type Fiber = { type?: unknown; memoizedProps?: { className?: string }; return?: Fiber };
  let fiber = (node as unknown as Record<string, Fiber>)[key];
  while (fiber && (typeof fiber.type === 'string' || fiber.memoizedProps?.className === undefined)) fiber = fiber.return!;
  return (fiber?.memoizedProps?.className ?? '').split(/\s+/);
}

/** A 12.50 sale at the tender stage, the pane on its own. */
function start() {
  render(<SaleHarness settings={settings}>{(sale) => <Tender sale={sale} />}</SaleHarness>);
  act(() => sale.add(blue, traits));
  act(() => sale.setUnitPrice(sale.order.lineItems[0].id, 1250));
  act(() => sale.startTender('cash'));
}

/** Types an amount on the keypad and takes it in cash, as the cashier does. */
function takeCash(minor: number) {
  for (const digit of String(minor)) press(`tender-keypad-key-${digit}`);
  expect(text('tender-entry-amount')).toBe(money(minor));
  press('tender-take');
}

it('H1: cash 20.00 on 12.50 makes the change the hero', () => {
  start();
  takeCash(2000);
  expect(sale.order.balanceDueMinor).toBe(0);
  expect(text('tender-change')).toBe(`Change ${money(750)}`);
  expect(classes('tender-change')).toEqual(expect.arrayContaining(['text-4xl', 'font-bold', 'text-success']));
  expect(screen.queryByTestId('tender-paid-in-full')).toBeNull();
});

it('H2: exact cash 12.50 on 12.50 makes Paid in full the hero and shows no Change 0.00', () => {
  start();
  takeCash(1250);
  expect(sale.order.balanceDueMinor).toBe(0);
  expect(text('tender-paid-in-full')).toBe('Paid in full');
  expect(classes('tender-paid-in-full')).toContain('text-4xl');
  expect(screen.queryByTestId('tender-change')).toBeNull();
});

it('H3: card only, the full 12.50, makes Paid in full the hero', () => {
  start();
  act(() => { sale.addTender({ method: 'external', amountMinor: 1250 }); });
  expect(sale.order.balanceDueMinor).toBe(0);
  expect(text('tender-paid-in-full')).toBe('Paid in full');
  expect(classes('tender-paid-in-full')).toContain('text-4xl');
  expect(screen.queryByTestId('tender-change')).toBeNull();
});

it('H4: a part payment of cash 5.00 on 12.50 keeps the entry figure and has no hero', () => {
  start();
  takeCash(500);
  expect(sale.order.balanceDueMinor).toBe(750);
  expect(screen.queryByTestId('tender-paid-in-full')).toBeNull();
  expect(screen.getByTestId('tender-figure')).toBeTruthy();
  expect(screen.queryByTestId('tender-change')).toBeNull();
});

it('H5: card 10.00 then cash 5.00 on 12.50 makes the 2.50 change the hero, as the ledger records it', () => {
  start();
  act(() => { sale.addTender({ method: 'external', amountMinor: 1000 }); });
  takeCash(500);
  expect(sale.order.balanceDueMinor).toBe(0);
  expect(sale.order.payments.at(-1)).toMatchObject({ method: 'cash', amountMinor: 250, changeMinor: 250 });
  expect(tillChangeMinor(sale.order, sale.paymentMethods)).toBe(250);
  expect(text('tender-change')).toBe(`Change ${money(250)}`);
  expect(classes('tender-change')).toEqual(expect.arrayContaining(['text-4xl', 'font-bold', 'text-success']));
  expect(screen.queryByTestId('tender-paid-in-full')).toBeNull();
});

it('H6: the hero sits after the caption and before the paid line', () => {
  start();
  takeCash(2000);
  const hero = screen.getByTestId('tender-change');
  expect(screen.getByTestId('tender-caption').compareDocumentPosition(hero) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(hero.compareDocumentPosition(screen.getByTestId('tender-paid')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});
