import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { formatMoney } from '@tallyui/core';
import type { Payment } from '@tallyui/pos';
import { Cart } from '../sale/cart';
import { Tender } from '../sale/tender';
import { blue, pricing, SaleHarness, sale, traits } from './sale-harness';

afterEach(() => cleanup());

const settings = { ...pricing, taxRatesPpm: { default: 0 } };
const money = (amount: number) => formatMoney({ amount, currency: 'EUR' }) ?? '';
const text = (id: string) => screen.getByTestId(id).textContent;
const press = (id: string) => fireEvent.click(screen.getByTestId(id));

function start(legNote?: (leg: Payment) => string | null, paneOnly = false) {
  render(<SaleHarness settings={settings}>{(sale) => paneOnly ? <Tender sale={sale} /> : <>
    <Tender sale={sale} ledger={false} /><Cart sale={sale} showTotal={false} tenderLedger={{ legNote }} />
  </>}</SaleHarness>);
  act(() => sale.add(blue, traits));
  act(() => sale.setUnitPrice(sale.order.lineItems[0].id, 1500));
  act(() => sale.startTender('cash'));
}

function takeCash(minor: number) {
  for (const digit of String(minor)) press(`tender-keypad-key-${digit}`);
  expect(text('tender-entry-amount')).toBe(money(minor));
  press('tender-take');
  return `tender-leg-${sale.order.payments.at(-1)!.id}`;
}

it('M1: the host note is inside only the leg the host marked', () => {
  start((leg) => leg.id === sale.order.payments[0].id ? 'Recorded offline' : null);
  const first = takeCash(500);
  const second = takeCash(1000);
  expect(within(screen.getByTestId(first)).getByTestId(`${first}-note`).textContent).toBe('Recorded offline');
  expect(screen.queryByTestId(`${second}-note`)).toBeNull();
});

it.each([undefined, () => ''])('M2: no note is drawn for an absent or empty note (%s)', (legNote) => {
  start(legNote);
  takeCash(1500);
  expect(screen.queryByTestId(/^tender-leg-.*-note$/)).toBeNull();
});

it('M3, M6: overpaid cash shows tendered before time and Change between Paid and the lead', () => {
  start();
  const leg = takeCash(2000);
  const tendered = screen.getByTestId(`${leg}-tendered`);
  expect(tendered.textContent).toBe(`Tendered ${money(2000)} · change ${money(500)}`);
  expect(tendered.compareDocumentPosition(screen.getByTestId(`${leg}-time`)) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(text('tender-ledger-change')).toBe(`Change${money(500)}`);
  expect(text('tender-ledger-totals')).toBe(`Total${money(1500)}Paid${money(1500)}Change${money(500)}${text('tender-ledger-lead')}`);
});

it('M4, M7: an empty ledger and exact cash omit Change; exact cash still shows zero change on the leg', () => {
  start();
  expect(screen.queryByTestId('tender-ledger-change')).toBeNull();
  const leg = takeCash(1500);
  expect(text(`${leg}-tendered`)).toBe(`Tendered ${money(1500)} · change ${money(0)}`);
  expect(screen.queryByTestId('tender-ledger-change')).toBeNull();
});

it('M5: external legs and cancelled cash legs omit Tendered', () => {
  start();
  act(() => { sale.addTender({ method: 'external', amountMinor: 500 }); });
  const cash = takeCash(1000);
  expect(screen.queryByTestId(`tender-leg-${sale.order.payments[0].id}-tendered`)).toBeNull();
  press(`${cash}-void`);
  expect(text(`${cash}-status`)).toBe('Cancelled');
  expect(screen.queryByTestId(`${cash}-tendered`)).toBeNull();
});

it('M5b: an external leg with a tendered amount omits Tendered', () => {
  start();
  act(() => { sale.addTender({ method: 'external', amountMinor: 500, tenderedMinor: 500 }); });
  expect(sale.order.payments[0].tenderedMinor).toBe(500);
  expect(screen.queryByTestId(`tender-leg-${sale.order.payments[0].id}-tendered`)).toBeNull();
});

it('M8: the pane alone still shows the cash handed back', () => {
  start(undefined, true);
  takeCash(2000);
  expect(text('tender-change')).toBe(`Change ${money(500)}`);
});

it('M9: the pane ledger has no Tendered line', () => {
  start(undefined, true);
  const leg = takeCash(2000);
  expect(screen.getByTestId(leg)).toBeTruthy();
  expect(screen.queryByTestId(`${leg}-tendered`)).toBeNull();
});
