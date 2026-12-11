import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConnectorProvider } from '@tallyui/core';
import { PortalHost } from '@tallyui/primitives';
import { CustomerDropdown, type CustomerDropdownProps } from '../customer/customer-dropdown';
import { CustomerSelect } from '../customer/customer-select';
import { I18nProvider } from '../i18n';
import { createTestConnector } from './helpers';

const fr = { fr: {
  'common.guest': 'Invité',
  'common.search_customers': 'Rechercher des clients',
  'common.search_customers_label': 'Recherche de clients',
  'pos_cart.edit_customer_address': "Modifier l'adresse du client",
  'customer_dropdown.chip_label': 'Client : {name}',
  'customer_dropdown.select_customer': 'Choisir un client',
  'customer_dropdown.customer': 'Client',
  'customer_dropdown.offline': 'Connectez-vous pour chercher des clients.',
  'customer_select.placeholder': 'Chercher des clients...',
} };

describe('CustomerDropdown copy', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => { cleanup(); vi.useRealTimers(); });

  function mount(overrides: Partial<CustomerDropdownProps> = {}) {
    render(<I18nProvider locale="fr" resources={fr}>
      <CustomerDropdown search={vi.fn()} selected={null} onSelect={vi.fn()} online {...overrides} />
      <PortalHost />
    </I18nProvider>);
    return screen.getByTestId('customer-dropdown-chip');
  }

  it('labels the row and guest chip', () => {
    const chip = mount();
    expect(chip.getAttribute('aria-label')).toBe('Client : Invité');
    expect(chip.textContent).toContain('Invité');
    expect(screen.getByText('Client')).toBeDefined();
  });

  it('interpolates the selected customer name', () => {
    const chip = mount({ selected: { id: 'alice', name: 'Alice Martin' } });
    expect(chip.getAttribute('aria-label')).toBe('Client : Alice Martin');
  });

  it('labels the open chip, search field and guest option', () => {
    const chip = mount();
    fireEvent.click(chip);
    expect(chip.textContent).toContain('Choisir un client');
    expect(screen.getByLabelText('Recherche de clients').getAttribute('placeholder')).toBe('Rechercher des clients');
    const guest = screen.getByRole('option', { name: 'Invité' });
    expect(guest.getAttribute('aria-label')).toBe('Invité');
    expect(guest.textContent).toBe('Invité');
  });

  it('shows the offline message', () => {
    fireEvent.click(mount({ online: false }));
    expect(screen.getByText('Connectez-vous pour chercher des clients.')).toBeDefined();
  });

  it('labels the address pin', () => {
    mount({ onEditAddress: vi.fn() });
    expect(screen.getByTestId('customer-dropdown-address').getAttribute('aria-label')).toBe("Modifier l'adresse du client");
  });
});

describe('CustomerSelect copy', () => {
  afterEach(cleanup);

  it.each([
    [undefined, 'Chercher des clients...'],
    ['Mon texte', 'Mon texte'],
  ])('labels the search input with placeholder %s', (placeholder, expected) => {
    render(<I18nProvider locale="fr" resources={fr}>
      <ConnectorProvider connector={createTestConnector('woo')}>
        <CustomerSelect customers={[]} onSelect={vi.fn()} onSearch={vi.fn()} placeholder={placeholder} />
      </ConnectorProvider>
    </I18nProvider>);
    expect(screen.getByLabelText('Recherche de clients').getAttribute('placeholder')).toBe(expected);
  });
});
