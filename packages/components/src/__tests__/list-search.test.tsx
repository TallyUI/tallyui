import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PortalHost } from '@tallyui/primitives';
import { AddressFields } from '../customer/address-fields';
import { ComboboxPill } from '../filter/filter-pills';
import { DiscountForm } from '../sale/discount-form';

const dimensions = { width: 1280, height: 800, scale: 1, fontScale: 1 };
vi.mock('react-native', async (importOriginal) => ({
  ...await importOriginal<typeof import('react-native')>(),
  useWindowDimensions: () => dimensions,
}));
afterEach(() => cleanup());

const press = (testID: string) => fireEvent.click(screen.getByTestId(testID));
const type = (testID: string, value: string) => fireEvent.change(screen.getByTestId(testID), { target: { value } });
const rows = () => screen.queryAllByRole('option').map((row) => row.getAttribute('data-testid')!.split('-').at(-1));

describe('list search (#2945)', { timeout: 20_000 }, () => {
  function coupons() {
    const onApplyCoupon = vi.fn().mockResolvedValue('refused');
    render(<><DiscountForm layout="dialog" currency="EUR" onApply={vi.fn()} onClose={vi.fn()} onApplyCoupon={onApplyCoupon}
      coupons={[{ code: 'SUMMER10', detail: 'Beach sale' }, { code: 'X5', detail: "Soldes d'été" }, { code: 'VIP' }]} /><PortalHost /></>);
    press('add-discount-kind-coupon');
    press('add-coupon-combobox');
    return onApplyCoupon;
  }
  it.each([
    ['SF12', 'summer 10', ['SUMMER10']],
    ['SF13', 'ete', ['X5']],
    ['SF14', 'beach summer', ['SUMMER10']],
    ['SF21', '   ', ['SUMMER10', 'X5', 'VIP']],
  ])('(%s) coupons: "%s"', (_row, text, expected) => {
    coupons();
    type('add-coupon-search-input', text);
    expect(rows()).toEqual(expected);
  });
  it.each([['summer10', 'SUMMER10'], ['súmmer10', 'súmmer10']])('(SF15) coupons: Enter on %s applies %s', async (typed, applied) => {
    const onApplyCoupon = coupons();
    type('add-coupon-search-input', typed);
    expect(rows()).toEqual(['SUMMER10']);
    await act(async () => { fireEvent.keyDown(screen.getByTestId('add-coupon-search-input'), { key: 'Enter' }); });
    expect(onApplyCoupon).toHaveBeenCalledExactlyOnceWith(applied);
  });

  function chip(props: { customer?: boolean; onSearch?: (text: string) => void } = {}) {
    render(<><ComboboxPill id="chip" offLabel="Pick" placeholder="Search" onPick={vi.fn()} onClear={vi.fn()} {...props}
      options={[{ value: 'cafe', label: 'Café' }, { value: 'jane', label: 'Jane Smith', secondaryLabel: 'js@shop.test' }]} /><PortalHost /></>);
    press('chip');
  }
  it.each([
    ['SF16', 'cafe', false, ['cafe']],
    ['SF17', 'shop.test jane', true, ['jane']],
    ['SF18', 'shop.test', false, []],
    ['SF21', '   ', false, ['cafe', 'jane']],
  ])('(%s) filter chip: "%s", customer chip %s', (_row, text, customer, expected) => {
    chip({ customer });
    type('chip-search', text);
    expect(rows()).toEqual(expected);
  });
  it("(SF19) customer chip: the app's own search keeps the app's rows", () => {
    const onSearch = vi.fn();
    chip({ customer: true, onSearch });
    type('chip-search', 'nobody');
    expect(onSearch).toHaveBeenCalledWith('nobody');
    expect(rows()).toEqual(['cafe', 'jane']);
  });

  it.each([
    ['SF20', 'country', 'cote ivoire', ['CI']],
    ['SF20', 'state', 'kedougou', ['KE']],
    ['SF21', 'country', '   ', ['CI', 'SN']],
    ['SF21', 'state', '   ', ['KE', 'DK']],
  ])('(%s) %s: "%s"', (_row, part, text, expected) => {
    render(<><AddressFields value={{ country: 'SN' }} onChange={vi.fn()} countries={[{ value: 'CI', label: "Côte d'Ivoire" }, { value: 'SN', label: 'Senegal' }]}
      statesFor={() => [{ value: 'KE', label: 'Kédougou' }, { value: 'DK', label: 'Dakar' }]} /><PortalHost /></>);
    press(`address-fields-${part}`);
    type(`address-fields-${part}-search`, text);
    expect(rows()).toEqual(expected);
  });
});
