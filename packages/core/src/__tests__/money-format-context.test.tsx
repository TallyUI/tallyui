import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MoneyFormatProvider, useCurrencySymbol, useFormatMoney, useFormatWholeMoney, useMoneyFormat } from '../context/money-format-context';
import { currencySymbol, formatMoney } from '../money';
import type { Money } from '../types/money';

function Probe({ money, locale }: { money: Money; locale?: string }) {
  const format = useFormatMoney();
  const symbol = useCurrencySymbol();
  return <><span data-testid="money">{format(money, locale)}</span><span data-testid="symbol">{symbol(money.currency, locale)}</span></>;
}

describe('MoneyFormatProvider', () => {
  it('uses the existing money formatter and currency symbol outside a provider', () => {
    const money = { amount: 1250, currency: 'CAD' };
    render(<Probe money={money} locale="en" />);
    expect(screen.getByTestId('money').textContent).toBe(formatMoney(money, 'en'));
    expect(screen.getByTestId('symbol').textContent).toBe(currencySymbol('CAD', 'en'));
  });

  it('provides the store format and input symbol', () => {
    render(<MoneyFormatProvider locale="en" format={{ position: 'left', symbol: '$' }}>
      <Probe money={{ amount: 1250, currency: 'CAD' }} />
    </MoneyFormatProvider>);
    expect(screen.getByTestId('money').textContent).toBe('$12.50');
    expect(screen.getByTestId('symbol').textContent).toBe('$');
  });

  it('uses the store locale unless an explicit locale is provided', () => {
    const money = { amount: 123450, currency: 'EUR' };
    const { rerender } = render(<MoneyFormatProvider locale="de-DE"><Probe money={money} /></MoneyFormatProvider>);
    expect(screen.getByTestId('money').textContent).toBe(formatMoney(money, 'de-DE'));
    rerender(<MoneyFormatProvider locale="de-DE"><Probe money={money} locale="en" /></MoneyFormatProvider>);
    expect(screen.getByTestId('money').textContent).toBe(formatMoney(money, 'en'));
  });
});

describe('useFormatWholeMoney', () => {
  function WholeProbe({ money }: { money: Money }) {
    const format = useFormatWholeMoney();
    return <span data-testid="whole">{format(money)}</span>;
  }

  it('WM1: rounds to whole units outside a provider', () => {
    const money = { amount: 85295, currency: 'USD' };
    render(<WholeProbe money={money} />);
    const text = screen.getByTestId('whole').textContent;
    expect(text).toBe(formatMoney(money, undefined, { decimals: 0 }));
    expect(text).toContain('853');
    expect(text).not.toContain('.95');
  });

  it('WM2: keeps the store format and locale inside a provider', () => {
    render(<MoneyFormatProvider locale="de-DE" format={{ position: 'right_space', symbol: '€', thousandSeparator: '.', decimalSeparator: ',' }}>
      <WholeProbe money={{ amount: 123450, currency: 'EUR' }} />
    </MoneyFormatProvider>);
    expect(screen.getByTestId('whole').textContent).toBe('1.235 €');
  });

  it('WM3: rounds a half away from zero', () => {
    const { rerender } = render(<WholeProbe money={{ amount: 1250, currency: 'USD' }} />);
    expect(screen.getByTestId('whole').textContent).toContain('13');
    rerender(<WholeProbe money={{ amount: -1250, currency: 'USD' }} />);
    const negative = screen.getByTestId('whole').textContent;
    expect(negative).toMatch(/^-/);
    expect(negative).toContain('13');
  });

  it('WM4: uses the provider locale when the store format sets no separators', () => {
    const money = { amount: 123450, currency: 'EUR' };
    render(<MoneyFormatProvider locale="de-DE">
      <WholeProbe money={money} />
    </MoneyFormatProvider>);
    const text = screen.getByTestId('whole').textContent;
    expect(text).toBe(formatMoney(money, 'de-DE', { decimals: 0 }));
    expect(text).not.toBe(formatMoney(money, 'en-US', { decimals: 0 }));
  });

  it('WM5: drops the decimals a store format carries', () => {
    render(<MoneyFormatProvider locale="en" format={{ position: 'left', symbol: '$', decimals: 2 }}>
      <WholeProbe money={{ amount: 85295, currency: 'USD' }} />
    </MoneyFormatProvider>);
    const text = screen.getByTestId('whole').textContent;
    expect(text).toBe(formatMoney({ amount: 85295, currency: 'USD' }, 'en', { position: 'left', symbol: '$', decimals: 0 }));
    expect(text).not.toContain('.95');
  });
});

describe('useMoneyFormat (#672)', () => {
  it('MF1: is undefined outside a provider or without a format, and the provider format inside one', () => {
    let seen: unknown = 'unset';
    function FormatProbe() { seen = useMoneyFormat(); return null; }
    render(<FormatProbe />);
    expect(seen).toBeUndefined();
    seen = 'unset';
    render(<MoneyFormatProvider locale="en"><FormatProbe /></MoneyFormatProvider>);
    expect(seen).toBeUndefined();
    const format = { decimalSeparator: ',', thousandSeparator: '.' };
    render(<MoneyFormatProvider format={format}><FormatProbe /></MoneyFormatProvider>);
    expect(seen).toBe(format);
  });
});
