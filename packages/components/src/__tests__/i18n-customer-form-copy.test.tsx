import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CustomerForm } from '../customer/customer-form';
import { I18nProvider } from '../i18n';

const values = { firstName: 'Jane', lastName: 'Smith', email: 'jane@test.com', phone: '', address: '' };
const fr = { fr: {
  'customer_form.first_name_placeholder': 'Prénom',
  'customer_form.last_name_placeholder': 'Nom de famille',
  'customer_form.email_placeholder': 'nom@exemple.fr',
  'customer_form.phone_placeholder': 'Numéro de téléphone',
  'customer_form.address': 'Adresse',
  'customer_form.address_placeholder': 'Rue et numéro',
  'customer_form.save_customer': 'Enregistrer le client',
} };

afterEach(cleanup);

describe('CustomerForm copy', () => {
  it('F1 translates the placeholders, address label and default submit text', () => {
    const onSubmit = vi.fn();
    render(<I18nProvider locale="fr" resources={fr}>
      <CustomerForm values={values} onChangeField={() => {}} onSubmit={onSubmit} />
    </I18nProvider>);

    for (const placeholder of ['Prénom', 'Nom de famille', 'nom@exemple.fr', 'Numéro de téléphone', 'Rue et numéro']) {
      expect(screen.getByPlaceholderText(placeholder)).toBeDefined();
    }
    expect(screen.getByText('Adresse')).toBeDefined();
    expect(screen.queryByText('Save Customer')).toBeNull();
    expect(screen.queryByPlaceholderText('First name')).toBeNull();
    fireEvent.click(screen.getByText('Enregistrer le client'));
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it('F2 uses the supplied submit label instead of the translation', () => {
    render(<I18nProvider locale="fr" resources={fr}>
      <CustomerForm values={values} onChangeField={() => {}} onSubmit={() => {}} submitLabel="Créer" />
    </I18nProvider>);

    expect(screen.getByText('Créer')).toBeDefined();
    expect(screen.queryByText('Enregistrer le client')).toBeNull();
  });

  it('F3 keeps an explicitly empty submit label instead of the translation', () => {
    const { container } = render(<I18nProvider locale="fr" resources={fr}>
      <CustomerForm values={values} onChangeField={() => {}} onSubmit={() => {}} submitLabel="" />
    </I18nProvider>);

    expect(screen.queryByText('Enregistrer le client')).toBeNull();
    expect(container.querySelector('div[tabindex="0"]')?.textContent).toBe('');
  });

  it('E1 keeps the English copy without a provider', () => {
    render(<CustomerForm values={values} onChangeField={() => {}} onSubmit={() => {}} />);

    for (const placeholder of ['First name', 'Last name', 'email@example.com', 'Phone number', 'Street address']) {
      expect(screen.getByPlaceholderText(placeholder)).toBeDefined();
    }
    expect(screen.getByText('Address')).toBeDefined();
    expect(screen.getByText('Save Customer')).toBeDefined();
  });
});
