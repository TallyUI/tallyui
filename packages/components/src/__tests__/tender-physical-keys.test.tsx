import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { formatMoney } from '@tallyui/core';
import { PortalHost } from '@tallyui/primitives';
import { Cart } from '../sale/cart';
import { claimTake, releaseTake } from '../sale/take-in-flight';
import { Tender } from '../sale/tender';
import { useTender } from '../sale/use-tender';
import { blue, click, pricing, SaleHarness, sale, traits } from './sale-harness';

afterEach(() => cleanup());

const settings = { ...pricing, taxRatesPpm: { default: 0 } };
const money = (amount: number) => formatMoney({ amount, currency: 'EUR' }) ?? '';
const press = (label: string) => fireEvent.click(within(screen.getByTestId('tender-keypad')).getByLabelText(label));
const key = (init: KeyboardEventInit, target: Element = document.body) => fireEvent.keyDown(target, init);
const entry = () => screen.getByTestId('tender-entry-amount').textContent;
function start(priceMinor: number, inDialog = false) {
  const harness = <><SaleHarness settings={settings}>{(sale) => <Tender sale={sale} confirmVoid />}</SaleHarness><PortalHost /></>;
  render(inDialog ? <div role="dialog">{harness}</div> : harness);
  act(() => sale.add(blue, traits));
  act(() => sale.setUnitPrice(sale.order.lineItems[0].id, priceMinor));
  act(() => sale.startTender('cash'));
}

describe('Tender physical keys on the web', () => {
  it('K1: digits shift in, Backspace removes one, and Delete and Escape clear', () => {
    start(1500);
    for (const digit of '2000') expect(key({ key: digit })).toBe(false);
    expect(entry()).toBe(money(2000));
    expect(key({ key: 'Backspace' })).toBe(false);
    expect(entry()).toBe(money(200));
    expect(key({ key: 'Delete' })).toBe(false);
    const deleted = entry();
    press('2');
    press('Clear');
    expect(deleted).toBe(entry());
    key({ key: '5' });
    expect(key({ key: 'Escape' })).toBe(false);
    expect(entry()).toBe(deleted);
  });

  it('K2: decimal separators are left alone', () => {
    start(1500);
    key({ key: '1' });
    for (const separator of ['.', ',']) expect(key({ key: separator })).toBe(true);
    expect(entry()).toBe(money(1));
  });

  it('K3: modified digits are left alone', () => {
    start(1500);
    key({ key: '1' });
    for (const modifier of ['ctrlKey', 'metaKey', 'altKey']) expect(key({ key: '5', [modifier]: true })).toBe(true);
    expect(entry()).toBe(money(1));
  });

  it('K4: IME composition owns its keys', () => {
    start(1500);
    expect(key({ key: '5', isComposing: true })).toBe(true);
  });

  it('K5: editable targets keep their keys', () => {
    start(1500);
    render(<><input data-testid="outside-input" /><div data-testid="outside-editable" contentEditable suppressContentEditableWarning /></>);
    const before = entry();
    for (const id of ['outside-input', 'outside-editable']) expect(key({ key: '5' }, screen.getByTestId(id))).toBe(true);
    expect(entry()).toBe(before);
  });

  it('K6: a dialog outside the pane keeps its keys', () => {
    start(1500);
    render(<div role="dialog"><button data-testid="dlg-btn" /></div>);
    expect(key({ key: '5' }, screen.getByTestId('dlg-btn'))).toBe(true);
  });

  it('K7: a pane inside a dialog accepts keys', () => {
    start(1500, true);
    expect(key({ key: '7' }, screen.getByTestId('tender-keypad'))).toBe(false);
    expect(entry()).toBe(money(7));
  });

  it('K8: a take in flight leaves the entry unchanged', () => {
    start(1500);
    const before = entry();
    act(() => { claimTake(sale.order.id); });
    key({ key: '5' });
    act(() => releaseTake(sale.order.id));
    expect(entry()).toBe(before);
  });

  it('K9: keys are left alone once nothing is due', () => {
    start(1500);
    for (const digit of '1500') key({ key: digit });
    click(`Take ${money(1500)} in Cash`);
    expect(screen.queryByTestId('tender-keypad')).toBeNull();
    expect(key({ key: '5' })).toBe(true);
  });

  it('K10: keys are left alone after unmount', () => {
    start(1500);
    cleanup();
    expect(key({ key: '5' })).toBe(true);
  });

  it('K11: keys are left alone while the pick list shows', () => {
    function SharedTender() {
      const tender = useTender(sale);
      return <Tender sale={sale} tender={tender} pickList={<Cart sale={sale} showTotal={false} picker={tender.picker} />} />;
    }
    render(<SaleHarness>{() => <SharedTender />}</SaleHarness>);
    act(() => { sale.add(blue, traits); });
    act(() => sale.setQuantity(sale.order.lineItems[0].id, 2));
    act(() => sale.startTender('cash'));

    fireEvent.click(screen.getByTestId('tender-split-chip'));
    fireEvent.click(screen.getByTestId('tender-pick-items'));
    expect(screen.queryByTestId('tender-keypad')).toBeNull();
    expect(key({ key: '5' })).toBe(true);
    fireEvent.click(screen.getByTestId('tender-pick-items'));
    expect(key({ key: '5' })).toBe(false);
  });

  it('K12: a key another handler already handled is left alone', () => {
    start(1500);
    key({ key: '1' });
    const stop = (event: KeyboardEvent) => event.preventDefault();
    document.addEventListener('keydown', stop, true);
    try {
      key({ key: '5' });
    } finally {
      document.removeEventListener('keydown', stop, true);
    }
    expect(entry()).toBe(money(1));
  });
});
