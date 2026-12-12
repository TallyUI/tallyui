import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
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
const pane = () => screen.queryByTestId('tender-pane') ?? document.body;
const key = (init: KeyboardEventInit, target: Element = pane()) => fireEvent.keyDown(target, init);
const entry = () => screen.getByTestId('tender-entry-amount').textContent;
function start(priceMinor: number, inDialog = false, physicalKeys?: boolean) {
  const harness = <><SaleHarness settings={settings}>{(sale) => <Tender sale={sale} confirmVoid physicalKeys={physicalKeys} />}</SaleHarness><PortalHost /></>;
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
    const editable = document.createElement('div');
    editable.setAttribute('contenteditable', 'true');
    const fields = [document.createElement('input'), document.createElement('textarea'), document.createElement('select'), editable];
    screen.getByTestId('tender-pane').append(...fields);
    const before = entry();
    for (const el of fields) expect(key({ key: '5' }, el)).toBe(true);
    for (const el of fields) el.remove();
    expect(entry()).toBe(before);
  });

  it('K6: keys from outside the pane are left alone', () => {
    start(1500);
    render(<button data-testid="outside-btn" />);
    const before = entry();
    expect(key({ key: '5' }, document.body)).toBe(true);
    expect(key({ key: '5' }, screen.getByTestId('outside-btn'))).toBe(true);
    expect(entry()).toBe(before);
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
    const removed = vi.spyOn(document, 'removeEventListener');
    cleanup();
    expect(removed).toHaveBeenCalledWith('keydown', expect.any(Function));
    removed.mockRestore();
    expect(key({ key: '5' }, document.body)).toBe(true);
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

  it('K13: an open dialog outside the pane holds the keys', () => {
    start(1500);
    const { container } = render(<div role="dialog" data-testid="open-dlg" />);
    const before = entry();
    expect(key({ key: '5' })).toBe(true);
    expect(entry()).toBe(before);
    const dialog = screen.getByTestId('open-dlg');
    dialog.remove();
    expect(key({ key: '5' })).toBe(false);
    expect(entry()).toBe(money(5));
    container.append(dialog);
  });

  it('K14: a pane inside a dialog leaves Escape to the dialog', () => {
    start(1500, true);
    key({ key: '5' });
    expect(key({ key: 'Escape' })).toBe(true);
    expect(entry()).toBe(money(5));
    expect(key({ key: 'Delete' })).toBe(false);
  });

  it('K15: physicalKeys false leaves keys alone', () => {
    start(1500, false, false);
    const before = entry();
    expect(key({ key: '5' })).toBe(true);
    expect(entry()).toBe(before);
  });
});
