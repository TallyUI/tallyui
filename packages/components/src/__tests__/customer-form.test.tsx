import { afterEach, describe, it, expect, vi } from 'vitest';
import { cleanup, render, screen, fireEvent } from '@testing-library/react';
import { CustomerForm } from '../customer/customer-form';
import { I18nProvider } from '../i18n';
import { PortalHost } from '@tallyui/primitives';
import type { CustomerFormProps } from '../customer/customer-form';
import en from '../i18n/locales/en/components.json';

describe('CustomerForm', () => {
  const values = { firstName: 'Jane', lastName: 'Smith', email: 'jane@test.com', phone: '', address: '' };

  it('hides the address field with showAddress false', () => {
    const { rerender } = render(<CustomerForm values={values} onChangeField={() => {}} />);
    expect(screen.getByText('Address')).toBeDefined();
    expect(screen.getByPlaceholderText('Street address')).toBeDefined();
    rerender(<CustomerForm values={values} onChangeField={() => {}} showAddress={false} />);
    expect(screen.queryByText('Address')).toBeNull();
    expect(screen.queryByPlaceholderText('Street address')).toBeNull();
    expect(screen.getByDisplayValue('jane@test.com')).toBeDefined();
  });

  it('renders form fields with values', () => {
    render(<CustomerForm values={values} onChangeField={() => {}} />);
    expect(screen.getByDisplayValue('Jane')).toBeDefined();
    expect(screen.getByDisplayValue('Smith')).toBeDefined();
    expect(screen.getByDisplayValue('jane@test.com')).toBeDefined();
  });

  it('renders submit button', () => {
    render(<CustomerForm values={values} onChangeField={() => {}} onSubmit={() => {}} />);
    expect(screen.getByText('Save Customer')).toBeDefined();
  });

  it('calls onSubmit when submit button pressed', () => {
    const onSubmit = vi.fn();
    render(<CustomerForm values={values} onChangeField={() => {}} onSubmit={onSubmit} />);
    fireEvent.click(screen.getByText('Save Customer'));
    expect(onSubmit).toHaveBeenCalled();
  });
});

describe('CustomerForm addresses, company, email error and labels', { timeout: 20_000 }, () => {
  const values = { firstName: 'Jane', lastName: 'Smith', email: 'jane@test.com', phone: '', address: '', company: 'Initial' };
  afterEach(() => cleanup());

  it('CF1 addresses with onChangeAddresses render AddressEditor in place of the free-text address', () => {
    const onChangeAddresses = vi.fn();
    render(<CustomerForm values={values} onChangeField={() => {}} addresses={{}} onChangeAddresses={onChangeAddresses} />);
    expect(screen.getByTestId('customer-form-addresses-billing-add')).toBeTruthy();
    expect(screen.queryByPlaceholderText('Street address')).toBeNull();
    fireEvent.click(screen.getByTestId('customer-form-addresses-billing-add'));
    expect(onChangeAddresses).toHaveBeenCalledTimes(1);
    expect(onChangeAddresses.mock.calls[0][0].billing).toStrictEqual({});
  });

  it('CF2 addresses without onChangeAddresses keep the free-text address field', () => {
    render(<CustomerForm values={values} onChangeField={() => {}} addresses={{}} />);
    expect(screen.getByText('Address')).toBeDefined();
    expect(screen.getByPlaceholderText('Street address')).toBeDefined();
    expect(screen.queryByTestId('customer-form-addresses-billing-add')).toBeNull();
  });

  it('CF3 showCompany shows a Company field bound to values.company', () => {
    const onChangeField = vi.fn();
    const { rerender } = render(<CustomerForm values={values} onChangeField={onChangeField} />);
    expect(screen.queryByText('Company')).toBeNull();
    rerender(<CustomerForm values={values} onChangeField={onChangeField} showCompany />);
    expect(screen.getByText('Company')).toBeDefined();
    fireEvent.change(screen.getByDisplayValue('Initial'), { target: { value: 'Acme' } });
    expect(onChangeField).toHaveBeenCalledWith('company', 'Acme');
  });

  it('CF4 emailError shows an alert under the Email input', () => {
    const { rerender } = render(<CustomerForm values={values} onChangeField={() => {}} />);
    expect(screen.queryByRole('alert')).toBeNull();
    rerender(<CustomerForm values={values} onChangeField={() => {}} emailError="Enter a valid email address" />);
    const alert = screen.getByRole('alert');
    expect(alert.textContent).toBe('Enter a valid email address');
    expect(alert.getAttribute('data-testid')).toBe('customer-form-email-error');
    const position = screen.getByDisplayValue('jane@test.com').compareDocumentPosition(alert);
    expect(position & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('CF5 labels come from the catalogue', () => {
    render(<I18nProvider locale="fr" resources={{ fr: { 'common.email': 'Courriel' } }}>
      <CustomerForm values={values} onChangeField={() => {}} />
    </I18nProvider>);
    expect(screen.getByText('Courriel')).toBeDefined();
    expect(screen.queryByText('Email')).toBeNull();
  });

  it('CF6 defaultCountry starts a new billing address in that country', () => {
    const onChangeAddresses = vi.fn();
    render(<CustomerForm values={values} onChangeField={() => {}} addresses={{}} onChangeAddresses={onChangeAddresses} defaultCountry="DE" />);
    fireEvent.click(screen.getByTestId('customer-form-addresses-billing-add'));
    expect(onChangeAddresses.mock.calls.at(-1)?.[0]).toStrictEqual({ billing: { country: 'DE' } });
  });

  it("BE4 billingEmail false hides the billing Email and keeps the customer's own", () => {
    const form = (props: Partial<CustomerFormProps>) =>
      <CustomerForm values={values} onChangeField={() => {}} addresses={{ billing: { city: 'Leeds', email: 'a@b.co' } }} onChangeAddresses={() => {}} {...props} />;
    const { rerender } = render(form({}));
    fireEvent.click(screen.getByTestId('customer-form-addresses-billing-edit'));
    expect(screen.getByTestId('customer-form-addresses-billing-email')).toHaveProperty('value', 'a@b.co');
    expect(screen.getByDisplayValue('jane@test.com')).toBeTruthy();
    rerender(form({ billingEmail: false }));
    expect(screen.getByTestId('customer-form-addresses-billing-city')).toBeTruthy();
    expect(screen.queryByTestId('customer-form-addresses-billing-email')).toBeNull();
    expect(screen.getByDisplayValue('jane@test.com')).toBeTruthy();
  });

  it('BE5 with billingEmail false, a new billing city keeps the billing email', () => {
    const onChangeAddresses = vi.fn();
    render(<CustomerForm values={values} onChangeField={() => {}} addresses={{ billing: { city: 'Leeds', email: 'a@b.co' } }}
      onChangeAddresses={onChangeAddresses} billingEmail={false} />);
    fireEvent.click(screen.getByTestId('customer-form-addresses-billing-edit'));
    fireEvent.change(screen.getByTestId('customer-form-addresses-billing-city'), { target: { value: 'York' } });
    expect(onChangeAddresses.mock.calls.at(-1)?.[0]).toStrictEqual({ billing: { city: 'York', email: 'a@b.co' } });
  });
});

describe('CustomerForm tax ids (#1792)', () => {
  afterEach(() => cleanup());
  const types = [{ value: 'eu_vat', label: 'EU VAT' }, { value: 'gb_vat', label: 'GB VAT' }];
  const seeded = [{ type: 'eu_vat', value: 'DE1' }, { type: 'gb_vat', value: 'GB2', country: 'GB' }];
  const values = { firstName: '', lastName: '', email: '', phone: '', address: '' };
  const get = (suffix: string) => screen.getByTestId(`customer-form-tax-ids-${suffix}`);
  const query = (suffix: string) => screen.queryByTestId(`customer-form-tax-ids-${suffix}`);
  const press = (suffix: string) => fireEvent.click(get(suffix));
  const change = (suffix: string, value: string) => fireEvent.change(get(suffix), { target: { value } });
  const blur = (suffix: string) => fireEvent.blur(get(suffix));
  function mount(taxIds?: CustomerFormProps['taxIds']) {
    render(<I18nProvider locale="en"><CustomerForm values={values} onChangeField={vi.fn()} taxIds={taxIds} /><PortalHost /></I18nProvider>);
  }
  function pickType() {
    press('add');
    press('0-type');
    press('0-type-eu_vat');
  }

  it('T1 omits the section by default', () => {
    mount();
    expect(query('add')).toBeNull();
    expect(screen.queryByText(en['customers.tax_id'])).toBeNull();
  });

  it('T2 adds an empty draft without committing or showing a hint', () => {
    const onChange = vi.fn();
    mount({ value: [], onChange });
    expect(get('add')).toBeTruthy();
    expect(query('0')).toBeNull();
    press('add');
    for (const suffix of ['0', '0-type', '0-value', '0-country', '0-remove']) expect(get(suffix)).toBeTruthy();
    expect(query('0-incomplete')).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('T3 sends a picked type and ID on blur, omitting an empty country', () => {
    const onChange = vi.fn();
    mount({ value: [], onChange, types });
    pickType();
    change('0-value', 'DE123');
    expect(onChange).not.toHaveBeenCalled();
    blur('0-value');
    expect(onChange).toHaveBeenCalledExactlyOnceWith([{ type: 'eu_vat', value: 'DE123' }]);
  });

  it('T4 sends the raw country on blur', () => {
    const onChange = vi.fn();
    mount({ value: [], onChange, types });
    pickType();
    change('0-value', 'DE123');
    blur('0-value');
    change('0-country', 'de');
    expect(onChange).toHaveBeenCalledTimes(1);
    blur('0-country');
    expect(onChange).toHaveBeenLastCalledWith([{ type: 'eu_vat', value: 'DE123', country: 'de' }]);
  });

  it('T5 shows the hint after blur until a free-text type completes the row', () => {
    const onChange = vi.fn();
    mount({ value: [], onChange });
    press('add');
    change('0-value', 'X');
    expect(query('0-incomplete')).toBeNull();
    blur('0-value');
    expect(onChange).not.toHaveBeenCalled();
    expect(get('0-incomplete').textContent).toBe(en['customers.tax_id_incomplete']);
    change('0-type', 'gb_vat');
    blur('0-type');
    expect(onChange).toHaveBeenCalledExactlyOnceWith([{ type: 'gb_vat', value: 'X' }]);
    expect(query('0-incomplete')).toBeNull();
  });

  it('T6 shows a refusal and clears it on the next accepted commit', () => {
    const onChange = vi.fn(() => false);
    mount({ value: [], onChange, types });
    pickType();
    change('0-value', 'DE123');
    blur('0-value');
    expect(get('error').textContent).toBe(en['customers.tax_id_refused']);
    onChange.mockReturnValue(true);
    change('0-value', 'DE124');
    blur('0-value');
    expect(query('error')).toBeNull();
  });

  it('T7 shows seeded rows without committing and sends the remaining row on removal', () => {
    const onChange = vi.fn();
    mount({ value: seeded, types, onChange });
    expect(get('0-value')).toHaveProperty('value', 'DE1');
    expect(get('1-value')).toHaveProperty('value', 'GB2');
    expect(get('1-country')).toHaveProperty('value', 'GB');
    expect(onChange).not.toHaveBeenCalled();
    press('0-remove');
    expect(onChange).toHaveBeenCalledExactlyOnceWith([seeded[1]]);
  });

  it('T8 skips an unchanged seeded list on blur', () => {
    const onChange = vi.fn();
    mount({ value: seeded, types, onChange });
    blur('1-value');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('T9 offers saving to the customer only when the host supplies it', () => {
    const onChange = vi.fn(), onCheckedChange = vi.fn();
    mount({ value: [], onChange });
    expect(query('save')).toBeNull();
    cleanup();
    mount({ value: [], onChange, saveToCustomer: { checked: false, onCheckedChange } });
    expect(get('save').getAttribute('aria-checked')).toBe('false');
    press('save');
    expect(onCheckedChange).toHaveBeenCalledExactlyOnceWith(true);
  });

  const labeled = [{ type: 'eu_vat', value: 'DE1', label: 'USt-IdNr.' }, { type: 'gb_vat', value: 'GB2' }];

  it('T10 keeps the seeded label when another row changes', () => {
    const onChange = vi.fn();
    mount({ value: labeled, types, onChange });
    change('1-country', 'gb');
    blur('1-country');
    expect(onChange).toHaveBeenLastCalledWith([labeled[0], { type: 'gb_vat', value: 'GB2', country: 'gb' }]);
  });

  it('T11 keeps the seeded label when another row is removed', () => {
    const onChange = vi.fn();
    mount({ value: labeled, types, onChange });
    press('1-remove');
    expect(onChange).toHaveBeenLastCalledWith([labeled[0]]);
  });

  it('T12 clears the refusal without sending the reverted list', () => {
    const onChange = vi.fn(() => false);
    mount({ value: [], types, onChange });
    pickType();
    change('0-value', 'DE9');
    blur('0-value');
    expect(get('error')).toBeTruthy();
    const calls = onChange.mock.calls.length;
    press('0-remove');
    expect(query('error')).toBeNull();
    expect(onChange).toHaveBeenCalledTimes(calls);
  });

  it('T13 keeps the alert without resending the refused list on blur', () => {
    const onChange = vi.fn(() => false);
    mount({ value: [], types, onChange });
    pickType();
    change('0-value', 'DE9');
    blur('0-value');
    expect(get('error')).toBeTruthy();
    const calls = onChange.mock.calls.length;
    blur('0-value');
    expect(onChange).toHaveBeenCalledTimes(calls);
    expect(get('error')).toBeTruthy();
  });

  it('T14 shows the incomplete hint only on the touched row', () => {
    mount({ value: [], onChange: vi.fn() });
    press('add');
    press('add');
    change('0-value', 'X');
    blur('0-value');
    change('1-value', 'Y');
    expect(get('0-incomplete')).toBeTruthy();
    expect(query('1-incomplete')).toBeNull();
  });

  it('T15 drops a seeded label when the type changes', () => {
    const onChange = vi.fn();
    mount({ value: [labeled[0]], types, onChange });
    press('0-type');
    press('0-type-gb_vat');
    expect(onChange).toHaveBeenLastCalledWith([{ type: 'gb_vat', value: 'DE1' }]);
  });

  it('T16 keeps a seeded label when the value changes', () => {
    const onChange = vi.fn();
    mount({ value: [labeled[0]], types, onChange });
    change('0-value', 'DE2');
    blur('0-value');
    expect(onChange).toHaveBeenLastCalledWith([{ type: 'eu_vat', value: 'DE2', label: 'USt-IdNr.' }]);
  });

  it('T17 retries the refused list after the field regains focus', () => {
    const onChange = vi.fn(() => false);
    mount({ value: [], types, onChange });
    pickType();
    change('0-value', 'DE9');
    blur('0-value');
    expect(get('error')).toBeTruthy();
    const calls = onChange.mock.calls.length;
    fireEvent.focus(get('0-value'));
    blur('0-value');
    expect(onChange).toHaveBeenCalledTimes(calls + 1);
    expect(get('error')).toBeTruthy();
  });

  it('T18 sends the refused list only once on Return then blur', () => {
    const onChange = vi.fn(() => false);
    mount({ value: [], types, onChange });
    pickType();
    change('0-value', 'DE9');
    fireEvent.keyDown(get('0-value'), { key: 'Enter' });
    expect(onChange).toHaveBeenCalledExactlyOnceWith([{ type: 'eu_vat', value: 'DE9' }]);
    blur('0-value');
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(get('error')).toBeTruthy();
  });

  it('T19 waits for blur before showing the hint after a type pick', () => {
    mount({ value: [], types, onChange: vi.fn() });
    pickType();
    expect(query('0-incomplete')).toBeNull();
    blur('0-value');
    expect(get('0-incomplete')).toBeTruthy();
  });

  it('T20 moves the touched row’s hint when the preceding row is removed', () => {
    mount({ value: [], onChange: vi.fn() });
    press('add');
    press('add');
    change('1-value', 'Y');
    blur('1-value');
    press('0-remove');
    expect(get('0-incomplete')).toBeTruthy();
  });

  it('T21 keeps the surviving row untouched when the touched row is removed', () => {
    mount({ value: [], onChange: vi.fn() });
    press('add');
    press('add');
    change('0-value', 'X');
    blur('0-value');
    change('1-value', 'Y');
    press('0-remove');
    expect(query('0-incomplete')).toBeNull();
  });
});
