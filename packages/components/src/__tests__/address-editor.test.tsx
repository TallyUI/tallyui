import { useState } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi, type Mock } from 'vitest';
import { PortalHost } from '@tallyui/primitives';
import { AddressEditor, type AddressEditorProps, type AddressEditorValue } from '../customer/address-editor';

afterEach(() => cleanup());

type Extra = Omit<Partial<AddressEditorProps>, 'value' | 'onChange'>;
const type = (label: string, value: string) => fireEvent.change(screen.getByRole('textbox', { name: label }), { target: { value } });
const press = (testID: string) => fireEvent.click(screen.getByTestId(testID));
const ids = (pattern: RegExp) => screen.queryAllByTestId(pattern).map((node) => node.getAttribute('data-testid'));
const last = (spy: Mock) => spy.mock.calls.at(-1)?.[0];

function Harness({ initial, onChange, ...props }: { initial: AddressEditorValue; onChange: Mock } & Extra) {
  const [value, setValue] = useState(initial);
  return <><AddressEditor {...props} value={value} onChange={(next) => { onChange(next); setValue(next); }} /><PortalHost /></>;
}
function mount(initial: AddressEditorValue, props: Extra = {}) {
  const onChange = vi.fn();
  render(<Harness initial={initial} onChange={onChange} {...props} />);
  return onChange;
}

const BILLING = { firstName: 'Ada', address1: '1 High St', city: 'Leeds', postcode: 'LS1', country: 'GB', email: 'a@b.co' };

describe('AddressEditor', { timeout: 20_000 }, () => {
  it('E1 billing is an add button that starts the address in defaultCountry and opens its parts', () => {
    const onChange = mount({}, { defaultCountry: 'GB' });
    expect(screen.getByTestId('address-editor-billing-add').textContent).toBe('Add Billing Address');
    expect(ids(/^address-editor-billing-address1$/)).toStrictEqual([]);
    press('address-editor-billing-add');
    expect(last(onChange)).toStrictEqual({ billing: { country: 'GB' } });
    expect(screen.getByTestId('address-editor-billing-address1')).toBeTruthy();
    expect(screen.queryByTestId('address-editor-billing-add')).toBeNull();
    cleanup();
    const plain = mount({});
    press('address-editor-billing-add');
    expect(last(plain)).toStrictEqual({ billing: {} });
    expect(screen.getByTestId('address-editor-billing-address1')).toBeTruthy();
  });

  it('E2 the summary joins the set parts with ", " in order, else the name', () => {
    mount({ billing: { address2: 'Flat 2', country: 'GB', city: 'Leeds', address1: '1 High St', state: 'West Yorks', postcode: 'LS1', firstName: 'Ada' } });
    expect(screen.getByTestId('address-editor-billing-summary').textContent).toBe('1 High St, Flat 2, Leeds, West Yorks, LS1, GB');
    cleanup();
    mount({ billing: { firstName: 'Ada', lastName: 'Lovelace', company: 'Engines' } });
    expect(screen.getByTestId('address-editor-billing-summary').textContent).toBe('Ada Lovelace');
    cleanup();
    mount({ billing: { company: 'Engines' } });
    expect(screen.getByTestId('address-editor-billing-summary').textContent).toBe('Engines');
  });

  it('E3 Edit toggles the parts; Remove clears billing and keeps shipping', () => {
    const shipping = { address1: '9 Low Rd', city: 'York' };
    const onChange = mount({ billing: BILLING, shipping });
    expect(screen.queryByTestId('address-editor-billing-address1')).toBeNull();
    press('address-editor-billing-edit');
    expect(screen.getByTestId('address-editor-billing-address1')).toBeTruthy();
    press('address-editor-billing-edit');
    expect(screen.queryByTestId('address-editor-billing-address1')).toBeNull();
    press('address-editor-billing-edit');
    press('address-editor-billing-remove');
    expect(last(onChange)).toStrictEqual({ billing: undefined, shipping });
    expect(screen.queryByTestId('address-editor-billing-address1')).toBeNull();
    expect(screen.getByTestId('address-editor-billing-add')).toBeTruthy();
  });

  it('E4 a billing part writes the merged billing, and billing has Email', () => {
    const onChange = mount({ billing: BILLING });
    press('address-editor-billing-edit');
    expect(screen.getByTestId('address-editor-billing-email')).toBeTruthy();
    type('City', 'York');
    expect(last(onChange)).toStrictEqual({ billing: { ...BILLING, city: 'York' } });
    type('Email', 'z@y.co');
    expect(last(onChange)).toStrictEqual({ billing: { ...BILLING, city: 'York', email: 'z@y.co' } });
  });

  it('E5 with billing, shipping is Same as billing until a different address copies billing without email', () => {
    const onChange = mount({ billing: BILLING });
    expect(screen.getByTestId('address-editor-shipping-linked').textContent).toBe('Same as billing');
    expect(screen.queryByTestId('address-editor-shipping-add')).toBeNull();
    press('address-editor-shipping-different');
    const { email: _email, ...own } = BILLING;
    expect(last(onChange)).toStrictEqual({ billing: BILLING, shipping: own });
    expect(screen.getByTestId('address-editor-shipping-fields-address1')).toHaveProperty('value', '1 High St');
  });

  it('E6 without billing, shipping has its own add button, and then a row with Remove and no Email', () => {
    const onChange = mount({}, { defaultCountry: 'AU' });
    expect(screen.getByTestId('address-editor-shipping-add').textContent).toBe('Add Shipping Address');
    press('address-editor-shipping-add');
    expect(last(onChange)).toStrictEqual({ shipping: { country: 'AU' } });
    cleanup();
    const shipping = { address1: '9 Low Rd', city: 'York' };
    const again = mount({ shipping });
    expect(screen.getByTestId('address-editor-shipping-summary').textContent).toBe('9 Low Rd, York');
    expect(screen.getByTestId('address-editor-billing-add')).toBeTruthy();
    press('address-editor-shipping-edit');
    expect(screen.getByTestId('address-editor-shipping-address1')).toHaveProperty('value', '9 Low Rd');
    expect(screen.queryByTestId('address-editor-shipping-email')).toBeNull();
    press('address-editor-shipping-remove');
    expect(last(again)).toStrictEqual({ shipping: undefined });
    expect(screen.getByTestId('address-editor-shipping-add')).toBeTruthy();
  });

  it('E7 testID prefixes every id', () => {
    mount({ billing: BILLING }, { testID: 'order-1' });
    press('order-1-billing-edit');
    const all = screen.queryAllByTestId(/./).map((node) => node.getAttribute('data-testid'));
    expect(all.length).toBeGreaterThan(5);
    expect(all.filter((id) => !id?.startsWith('order-1-'))).toStrictEqual([]);
    expect(screen.queryAllByTestId(/^address-editor-/)).toStrictEqual([]);
  });

  it('BE1 billing has Email unless billingEmail is false', () => {
    for (const [props, shown] of [[{}, true], [{ billingEmail: true }, true], [{ billingEmail: false }, false]] as const) {
      mount({ billing: BILLING }, props);
      press('address-editor-billing-edit');
      expect(screen.getByTestId('address-editor-billing-city')).toBeTruthy();
      expect(screen.queryByTestId('address-editor-billing-email') !== null).toBe(shown);
      cleanup();
    }
  });

  it('BE2 with billingEmail false, another part keeps the email already on billing', () => {
    const onChange = mount({ billing: BILLING }, { billingEmail: false });
    press('address-editor-billing-edit');
    type('City', 'York');
    expect(last(onChange)).toStrictEqual({ billing: { ...BILLING, city: 'York' } });
    expect(last(onChange).billing.email).toBe('a@b.co');
  });

  it('BE3 billingEmail false takes only Email out of billing, and shipping has none either', () => {
    mount({ billing: BILLING }, { billingEmail: false });
    press('address-editor-billing-edit');
    press('address-editor-shipping-different');
    for (const part of ['firstName', 'lastName', 'company', 'phone', 'address1', 'address2', 'city', 'postcode', 'country', 'state']) {
      expect(screen.getByTestId(`address-editor-billing-${part}`)).toBeTruthy();
      expect(screen.getByTestId(`address-editor-shipping-fields-${part}`)).toBeTruthy();
    }
    expect(ids(/-email$/)).toStrictEqual([]);
  });
});

const REASON = 'The till cannot tell which tax applies at this address.';
const disabled = (testID: string) => screen.getByTestId(testID).getAttribute('aria-disabled') === 'true';
/** The text a control's aria-describedby points at, or null without one. */
const described = (testID: string) => {
  const id = screen.getByTestId(testID).getAttribute('aria-describedby');
  return id ? document.getElementById(id)?.textContent ?? null : null;
};

describe('AddressEditor disabledReason', { timeout: 20_000 }, () => {
  it('AE-R1 billing Edit is disabled and does not open the parts; Remove stays enabled and removes', () => {
    const onChange = mount({ billing: BILLING }, { disabledReason: REASON });
    expect(disabled('address-editor-billing-edit')).toBe(true);
    const edit = screen.getByTestId('address-editor-billing-edit');
    expect(edit.hasAttribute('disabled')).toBe(false);
    expect(edit.getAttribute('tabindex')).not.toBe('-1');
    expect(edit.style.cursor).toBe('default');
    press('address-editor-billing-edit');
    expect(screen.queryByTestId('address-editor-billing-address1')).toBeNull();
    expect(disabled('address-editor-billing-remove')).toBe(false);
    const remove = screen.getByTestId('address-editor-billing-remove');
    expect(remove.hasAttribute('disabled')).toBe(false);
    expect(remove.getAttribute('tabindex')).not.toBe('-1');
    expect(remove.style.cursor).not.toBe('default');
    expect(screen.getByTestId('address-editor-billing-remove').hasAttribute('aria-describedby')).toBe(false);
    press('address-editor-billing-remove');
    expect(last(onChange)).toStrictEqual({ billing: undefined });
  });

  it('AE-R2 with no address, billing Add and shipping Add are disabled and call no onChange', () => {
    const onChange = mount({}, { disabledReason: REASON, defaultCountry: 'GB' });
    expect(disabled('address-editor-billing-add')).toBe(true);
    expect(disabled('address-editor-shipping-add')).toBe(true);
    for (const id of ['address-editor-billing-add', 'address-editor-shipping-add']) {
      const add = screen.getByTestId(id);
      expect(add.hasAttribute('disabled')).toBe(false);
      expect(add.getAttribute('tabindex')).not.toBe('-1');
      expect(add.style.cursor).toBe('default');
    }
    press('address-editor-billing-add');
    press('address-editor-shipping-add');
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.queryByTestId('address-editor-billing-address1')).toBeNull();
  });

  it('AE-R3 a shipping-only row: Edit is disabled, Remove stays enabled and clears shipping', () => {
    const shipping = { address1: '9 Low Rd', city: 'York' };
    const onChange = mount({ shipping }, { disabledReason: REASON });
    expect(disabled('address-editor-shipping-edit')).toBe(true);
    press('address-editor-shipping-edit');
    expect(screen.queryByTestId('address-editor-shipping-address1')).toBeNull();
    expect(disabled('address-editor-shipping-remove')).toBe(false);
    press('address-editor-shipping-remove');
    expect(last(onChange)).toStrictEqual({ shipping: undefined });
  });

  it("AE-R4 with billing and shipping linked, shipping's link buttons are disabled; billing Remove stays enabled", () => {
    const onChange = mount({ billing: BILLING }, { disabledReason: REASON });
    expect(disabled('address-editor-shipping-different')).toBe(true);
    press('address-editor-shipping-different');
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByTestId('address-editor-shipping-linked')).toBeTruthy();
    cleanup();
    const { email: _email, ...own } = BILLING;
    const again = mount({ billing: BILLING, shipping: { ...own, city: 'York' } }, { disabledReason: REASON });
    expect(disabled('address-editor-shipping-same')).toBe(true);
    press('address-editor-shipping-same');
    expect(again).not.toHaveBeenCalled();
    expect(screen.getByTestId('address-editor-shipping-fields-city')).toHaveProperty('readOnly', true);
    expect(disabled('address-editor-billing-remove')).toBe(false);
  });

  it('AE-R5 each disabled Add and Edit is described by one hidden text holding the reason', () => {
    mount({ shipping: { city: 'York' } }, { disabledReason: REASON });
    expect(described('address-editor-billing-add')).toBe(REASON);
    expect(described('address-editor-shipping-edit')).toBe(REASON);
    expect(screen.getByTestId('address-editor-billing-add').getAttribute('aria-describedby'))
      .toBe(screen.getByTestId('address-editor-shipping-edit').getAttribute('aria-describedby'));
    expect(screen.getAllByText(REASON).filter((node) => node.id)).toHaveLength(1);
    cleanup();
    mount({ billing: BILLING }, { disabledReason: REASON });
    expect(described('address-editor-billing-edit')).toBe(REASON);
  });

  it('AE-R6 with no reason (absent or empty) nothing is disabled and nothing is described', () => {
    for (const reason of [undefined, '']) {
      mount({ billing: BILLING }, reason === undefined ? {} : { disabledReason: reason });
      for (const id of ['address-editor-billing-edit', 'address-editor-billing-remove', 'address-editor-shipping-different']) {
        expect(disabled(id)).toBe(false);
        expect(screen.getByTestId(id).hasAttribute('aria-describedby')).toBe(false);
      }
      cleanup();
      mount({});
      expect(disabled('address-editor-billing-add')).toBe(false);
      expect(screen.getByTestId('address-editor-billing-add').hasAttribute('aria-describedby')).toBe(false);
      cleanup();
    }
  });

  it('AE-R7 parts already open become read-only when a reason arrives', () => {
    const onChange = vi.fn();
    const { rerender } = render(<Harness initial={{ billing: BILLING }} onChange={onChange} />);
    press('address-editor-billing-edit');
    expect(screen.getByTestId('address-editor-billing-city')).toHaveProperty('readOnly', false);
    rerender(<Harness initial={{ billing: BILLING }} onChange={onChange} disabledReason={REASON} />);
    expect(screen.getByTestId('address-editor-billing-city')).toHaveProperty('readOnly', true);
    expect(disabled('address-editor-billing-edit')).toBe(true);
  });
});
