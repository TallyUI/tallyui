import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CustomerPicker, type CustomerPickerProps } from '../customer/customer-picker';
import { I18nProvider } from '../i18n';

const fr = { fr: {
  'customer_picker.remove_customer': 'Retirer le client',
  'customer_picker.name_or_email': 'Nom ou e-mail',
  'customer_picker.offline': 'Connectez-vous pour chercher ou ajouter des clients.',
  'customer_picker.no_results': 'Aucun client trouvé.',
  'customer_picker.new_customer': 'Nouveau client',
  'customer_picker.save_customer': 'Enregistrer le client',
  'common.search_customers_label': 'Recherche de clients',
  'common.guest': 'Invité',
  'common.cancel': 'Annuler',
} };

describe('CustomerPicker panel copy', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => { cleanup(); vi.useRealTimers(); });

  function mountFrench(overrides: Partial<CustomerPickerProps>) {
    render(<I18nProvider locale="fr" resources={fr}>
      <CustomerPicker search={vi.fn()} selected={null} onSelect={vi.fn()} online {...overrides} />
    </I18nProvider>);
  }

  it('translates the selected customer action, search field, guest option and new customer button', () => {
    mountFrench({ selected: { id: 'alice', name: 'Alice' }, create: vi.fn(), withGuest: true });
    expect(screen.getByText('Retirer le client')).toBeDefined();
    expect(screen.getByText('Recherche de clients')).toBeDefined();
    expect(screen.getByLabelText('Recherche de clients').getAttribute('placeholder')).toBe('Nom ou e-mail');
    const guest = screen.getByTestId('customer-picker-option-guest');
    expect(guest.getAttribute('aria-label')).toBe('Invité');
    expect(within(guest).getByText('Invité')).toBeDefined();
    expect(screen.getByRole('button', { name: 'Nouveau client' })).toBeDefined();
  });

  it('translates the save and cancel buttons when the form opens', () => {
    mountFrench({ create: vi.fn() });
    fireEvent.click(screen.getByRole('button', { name: 'Nouveau client' }));
    expect(screen.getByRole('button', { name: 'Enregistrer le client' })).toBeDefined();
    expect(screen.getByRole('button', { name: 'Annuler' })).toBeDefined();
  });

  it('translates the offline message', () => {
    mountFrench({ online: false });
    expect(screen.getByText('Connectez-vous pour chercher ou ajouter des clients.')).toBeDefined();
  });

  it('translates the empty result message after a debounced search', async () => {
    mountFrench({ search: vi.fn().mockResolvedValue([]) });
    fireEvent.change(screen.getByTestId('customer-picker-search'), { target: { value: 'missing' } });
    await act(async () => { await vi.advanceTimersByTimeAsync(250); });
    expect(screen.getByText('Aucun client trouvé.')).toBeDefined();
  });

  it('keeps the English offline panel copy without a provider', () => {
    render(<CustomerPicker search={vi.fn()} selected={null} onSelect={vi.fn()} online={false} withGuest />);
    expect(screen.getByLabelText('Search customers').getAttribute('placeholder')).toBe('Name or email');
    expect(screen.getByText('Connect to search or add customers.')).toBeDefined();
    expect(screen.getByTestId('customer-picker-option-guest').getAttribute('aria-label')).toBe('Guest');
  });
});
