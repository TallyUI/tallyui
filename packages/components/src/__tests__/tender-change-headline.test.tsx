import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { formatMoney } from '@tallyui/core';
import { I18nProvider } from '../i18n';
import { Tender } from '../sale/tender';
import { blue, click, pricing, SaleHarness, sale, traits } from './sale-harness';

afterEach(() => cleanup());

const settings = { ...pricing, taxRatesPpm: { default: 0 } };
const money = (amount: number) => formatMoney({ amount, currency: 'EUR' }) ?? '';
const text = (testID: string) => screen.getByTestId(testID).textContent;
const press = (label: string) => fireEvent.click(within(screen.getByTestId('tender-keypad')).getByLabelText(label));
function start(priceMinor: number, method: 'cash' | 'external' = 'cash', methods?: Parameters<typeof Tender>[0]['methods']) {
  render(<SaleHarness settings={settings}>{(sale) => <Tender sale={sale} methods={methods} />}</SaleHarness>);
  act(() => sale.add(blue, traits));
  act(() => sale.setUnitPrice(sale.order.lineItems[0].id, priceMinor));
  act(() => sale.startTender(method));
}

describe('Tender change headline', () => {
  it('leads with the change once cash covers more than the total', () => {
    start(3451);
    click(money(5000));
    expect(text('tender-entry-hint')).toBe(`Change ${money(1549)}`);
    expect(text('tender-tendered-line')).toBe(`Tendered ${money(5000)}`);
    expect(text('tender-entry-amount')).toBe(money(5000));
  });

  it('shows the tendered figure, not the change, while the cash does not cover the total', () => {
    start(3451);
    expect(screen.queryByTestId('tender-tendered-line')).toBeNull();
    expect(text('tender-entry-amount')).toBe(money(3451));
    for (const key of ['Clear', '2', '0', '0', '0']) press(key);
    expect(text('tender-entry-amount')).toBe(money(2000));
    expect(screen.queryByTestId('tender-tendered-line')).toBeNull();
    expect(text('tender-entry-hint')).not.toMatch(/^Change/);
  });

  it('names the total beside the tendered amount after a part payment', () => {
    start(5000);
    act(() => { sale.addTender({ method: 'cash', amountMinor: 1000 }); });
    click(money(5000));
    expect(text('tender-tendered-line')).toBe(`Tendered ${money(5000)} · Total ${money(5000)}`);
    expect(text('tender-entry-hint')).toBe(`Change ${money(1000)}`);
  });

  it('reads the total suffix from the catalogue', () => {
    render(<I18nProvider locale="fr" resources={{ fr: { 'pos_checkout.total_after_tendered': '(total {amount})' } }}>
      <SaleHarness settings={settings}>{(sale) => <Tender sale={sale} />}</SaleHarness>
    </I18nProvider>);
    act(() => sale.add(blue, traits));
    act(() => sale.setUnitPrice(sale.order.lineItems[0].id, 5000));
    act(() => sale.startTender('cash'));
    act(() => { sale.addTender({ method: 'cash', amountMinor: 1000 }); });
    click(money(5000));
    expect(text('tender-tendered-line')).toBe(`Tendered ${money(5000)} (total ${money(5000)})`);
  });

  it('keeps the translated Total word in the suffix', () => {
    render(<I18nProvider locale="fr" resources={{ fr: { 'common.total': 'Gesamt' } }}>
      <SaleHarness settings={settings}>{(sale) => <Tender sale={sale} />}</SaleHarness>
    </I18nProvider>);
    act(() => sale.add(blue, traits));
    act(() => sale.setUnitPrice(sale.order.lineItems[0].id, 5000));
    act(() => sale.startTender('cash'));
    act(() => { sale.addTender({ method: 'cash', amountMinor: 1000 }); });
    click(money(5000));
    expect(text('tender-tendered-line')).toBe(`Tendered ${money(5000)} · Gesamt ${money(5000)}`);
  });

  it('a method that gives no change never leads with change', () => {
    start(3451);
    fireEvent.click(screen.getByTestId('tender-method-external'));
    for (const key of ['Clear', '5', '0', '0', '0']) press(key);
    expect(screen.queryByTestId('tender-tendered-line')).toBeNull();
    expect(text('tender-entry-hint')).not.toMatch(/^Change/);
  });

  it('no change shows while a payment in motion covers the balance', () => {
    start(3125);
    act(() => { sale.addTender({ method: 'external', amountMinor: 3125, status: 'pending' }); });
    const noChange = () => {
      expect(screen.queryByTestId('tender-tendered-line')).toBeNull();
      expect(text('tender-entry-hint')).not.toMatch(/Change/);
      expect(screen.getByTestId('tender-take').getAttribute('aria-disabled')).toBe('true');
    };
    noChange();
    for (const key of ['Clear', '5', '0', '0', '0']) press(key);
    noChange();
  });

  it('no part payment hint while a payment in motion covers the balance', () => {
    start(3125);
    act(() => { sale.addTender({ method: 'external', amountMinor: 3125, status: 'pending' }); });
    fireEvent.click(screen.getByTestId('tender-method-external'));
    for (const key of ['Clear', '1', '0', '0', '0']) press(key);
    expect(text('tender-entry-amount')).toBe(money(1000));
    expect(text('tender-entry-hint')).toBe('');
    expect(screen.getByTestId('tender-take').getAttribute('aria-disabled')).toBe('true');
  });

  it('a part payment beside a payment in motion names what is left after both', () => {
    start(3125);
    act(() => { sale.addTender({ method: 'external', amountMinor: 1000, status: 'pending' }); });
    fireEvent.click(screen.getByTestId('tender-method-external'));
    for (const key of ['Clear', '1', '0', '0', '0']) press(key);
    expect(text('tender-entry-hint')).toBe(`Part payment · ${money(1125)} left after this`);
    expect(screen.getByTestId('tender-take').getAttribute('aria-disabled')).not.toBe('true');
  });

  it('a no-change method above what is still due names that due and Take still takes it, beside a payment in motion', () => {
    start(3125);
    act(() => { sale.addTender({ method: 'external', amountMinor: 1000, status: 'pending' }); });
    fireEvent.click(screen.getByTestId('tender-method-external'));
    for (const key of ['Clear', '3', '0', '0', '0']) press(key);
    expect(text('tender-entry-hint')).toContain(money(2125));
    expect(text('tender-entry-hint')).toMatch(/can't give change/);
    expect(screen.getByTestId('tender-take').getAttribute('aria-disabled')).not.toBe('true');
  });

  it('the untouched pre-fill beside a payment in motion names the due and leaves Take enabled', () => {
    start(3125);
    act(() => { sale.addTender({ method: 'external', amountMinor: 1000, status: 'pending' }); });
    fireEvent.click(screen.getByTestId('tender-method-external'));
    expect(text('tender-entry-hint')).toContain(money(2125));
    expect(text('tender-entry-hint')).toMatch(/can't give change/);
    expect(screen.getByTestId('tender-take').getAttribute('aria-disabled')).not.toBe('true');
  });

  it('an entry of exactly what is still due shows no part payment hint', () => {
    start(3125);
    act(() => { sale.addTender({ method: 'external', amountMinor: 1000, status: 'pending' }); });
    fireEvent.click(screen.getByTestId('tender-method-external'));
    for (const key of ['Clear', '2', '1', '2', '5']) press(key);
    expect(text('tender-entry-hint')).toBe('');
    expect(screen.getByTestId('tender-take').getAttribute('aria-disabled')).not.toBe('true');
  });

  it('change still leads when a payment in motion covers only part of the balance', () => {
    start(3125);
    act(() => { sale.addTender({ method: 'external', amountMinor: 1000, status: 'pending' }); });
    for (const key of ['Clear', '5', '0', '0', '0']) press(key);
    expect(text('tender-entry-hint')).toBe(`Change ${money(2875)}`);
    expect(screen.queryByTestId('tender-tendered-line')).not.toBeNull();
    expect(screen.getByTestId('tender-take').getAttribute('aria-disabled')).not.toBe('true');
  });
});
