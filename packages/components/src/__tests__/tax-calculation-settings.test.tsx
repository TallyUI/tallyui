import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PortalHost } from '@tallyui/primitives';
import { TaxCalculationSettings, type TaxCalculationSettingsProps } from '../settings';
import { Button } from '../ui/button';
import { findFiber, renderedClasses } from './fiber';

afterEach(cleanup);

function setup(props: Partial<TaxCalculationSettingsProps> = {}) {
  render(<><TaxCalculationSettings taxBasedOn="base" {...props} /><PortalHost /></>);
}
const trigger = () => screen.getByTestId('settings-tax-based-on');
const value = (id: string) => screen.getByTestId(`settings-tax-locked-${id}-value`).textContent;

describe('TaxCalculationSettings', () => {
  it('draws one chevron on the based-on select, not a text glyph as well', () => {
    setup();
    expect(trigger().textContent).not.toContain('▼');
    expect(trigger().querySelectorAll('svg')).toHaveLength(1);
  });

  it('BC8 uses text-sm for the Set in WooCommerce link label', () => {
    setup({ pricesIncludeTax: true, onOpenStoreTaxSettings: vi.fn() });
    const link = screen.getByTestId('settings-tax-locked-prices_include_tax-link');
    const classes = renderedClasses(within(link).getByText('Set in WooCommerce'));
    expect(classes).toContain('text-sm');
    expect(classes).not.toContain('text-xs');
  });

  it('is the Calculation group, and offers the three bases in order', () => {
    setup({ onTaxBasedOnChange: vi.fn() });
    expect(screen.getByText('Calculation')).toBeTruthy();
    expect(screen.getByText('Calculate tax based on')).toBeTruthy();
    expect(trigger().textContent).toContain('Shop base address');
    fireEvent.click(trigger());
    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual([
      'Customer shipping address', 'Customer billing address', 'Shop base address']);
  });

  it('choosing "Customer billing address" calls onTaxBasedOnChange("billing")', () => {
    const onTaxBasedOnChange = vi.fn();
    setup({ onTaxBasedOnChange });
    fireEvent.click(trigger());
    fireEvent.click(screen.getByTestId('settings-tax-based-on-billing'));
    expect(onTaxBasedOnChange).toHaveBeenCalledExactlyOnceWith('billing');
  });

  it('choosing the option already selected does not call onTaxBasedOnChange', () => {
    const onTaxBasedOnChange = vi.fn();
    setup({ taxBasedOn: 'billing', onTaxBasedOnChange });
    fireEvent.click(trigger());
    fireEvent.click(screen.getByTestId('settings-tax-based-on-billing'));
    expect(onTaxBasedOnChange).not.toHaveBeenCalled();
  });

  it('without the callback the select is disabled, still shows its value, and does not open', () => {
    setup();
    expect(trigger().getAttribute('aria-disabled')).toBe('true');
    expect(trigger().textContent).toContain('Shop base address');
    fireEvent.click(trigger());
    expect(screen.queryAllByRole('option')).toHaveLength(0);
  });

  it('shows the placeholder for no matching value', () => {
    setup({ taxBasedOn: 'nope' as TaxCalculationSettingsProps['taxBasedOn'] });
    expect(trigger().textContent).toContain('Select tax based on');
  });

  it('the locked rows show their values; inherit is "Based on cart items", a slug its class name', () => {
    setup({ pricesIncludeTax: true, shippingTaxClass: 'inherit', taxRoundAtSubtotal: false });
    expect(value('prices_include_tax')).toBe('Yes');
    expect(value('shipping_tax_class')).toBe('Based on cart items');
    expect(value('tax_round_at_subtotal')).toBe('No');
    expect(screen.getByTestId('settings-tax-locked-prices_include_tax').textContent).toContain('Prices entered with tax');
    expect(screen.getByTestId('settings-tax-locked-tax_round_at_subtotal').textContent).toContain('Round tax at subtotal level');
    expect(screen.getAllByText('Set in WooCommerce')).toHaveLength(3);
    expect(screen.queryAllByRole('link')).toHaveLength(0);
    cleanup();
    setup({ shippingTaxClass: 'reduced-rate' });
    expect(value('shipping_tax_class')).toBe('Reduced rate');
    cleanup();
    setup({ shippingTaxClass: 'standard' });
    expect(value('shipping_tax_class')).toBe('Standard');
  });

  it('a row whose prop is undefined is absent', () => {
    setup({ pricesIncludeTax: false });
    expect(screen.getByTestId('settings-tax-locked-prices_include_tax')).toBeTruthy();
    expect(screen.queryByTestId('settings-tax-locked-shipping_tax_class')).toBeNull();
    expect(screen.queryByTestId('settings-tax-locked-tax_round_at_subtotal')).toBeNull();
  });

  it('"Set in WooCommerce" is a link that calls onOpenStoreTaxSettings when given', () => {
    const onOpenStoreTaxSettings = vi.fn();
    setup({ pricesIncludeTax: true, taxRoundAtSubtotal: true, onOpenStoreTaxSettings });
    const links = screen.getAllByRole('link', { name: 'Set in WooCommerce' });
    expect(links).toHaveLength(2);
    fireEvent.click(links[1]);
    expect(onOpenStoreTaxSettings).toHaveBeenCalledTimes(1);
  });
});

function finePointer() {
  window.matchMedia = vi.fn((media: string) => ({
    media, matches: media === '(pointer: fine)' || media === '(hover: hover)',
    addEventListener: vi.fn(), removeEventListener: vi.fn(),
  }) as unknown as MediaQueryList);
}

describe('TaxCalculationSettings help link height', () => {
  it('TL1: under a coarse pointer each "Set in WooCommerce" link is h-11', () => {
    setup({ pricesIncludeTax: true, shippingTaxClass: 'standard', taxRoundAtSubtotal: true, onOpenStoreTaxSettings: vi.fn() });
    for (const id of ['prices_include_tax', 'shipping_tax_class', 'tax_round_at_subtotal']) {
      const el = screen.getByTestId(`settings-tax-locked-${id}-link`);
      const className = findFiber(el, (f) => f.type === Button)?.memoizedProps?.className;
      expect(className).toMatch(/\bh-11\b/);
      expect(className).not.toContain('h-auto');
      expect(className).not.toMatch(/\bpy-0\b/);
    }
  });

  it('TL2: under a fine pointer each "Set in WooCommerce" link is text height, not h-11', () => {
    const matchMedia = window.matchMedia;
    try {
      finePointer();
      setup({ pricesIncludeTax: true, shippingTaxClass: 'standard', taxRoundAtSubtotal: true, onOpenStoreTaxSettings: vi.fn() });
      for (const id of ['prices_include_tax', 'shipping_tax_class', 'tax_round_at_subtotal']) {
        const el = screen.getByTestId(`settings-tax-locked-${id}-link`);
        const className = findFiber(el, (f) => f.type === Button)?.memoizedProps?.className;
        expect(className).toContain('h-auto');
        expect(className).toMatch(/\bpy-0\b/);
        expect(className).not.toMatch(/\bh-11\b/);
      }
    } finally {
      window.matchMedia = matchMedia;
    }
  });
});
