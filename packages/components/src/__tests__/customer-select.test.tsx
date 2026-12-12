import * as React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { ConnectorProvider } from '@tallyui/core';
import { CustomerSelect } from '../customer/customer-select';
import { I18nProvider } from '../i18n';
import { createTestConnector, wooCustomerDoc } from './helpers';

// react-native-web atomizes className into hashed classes, so copy it to a data attribute.
vi.mock('react-native', async (importOriginal) => {
  const rn = await importOriginal<typeof import('react-native')>();
  const withClass = (Base: React.ElementType) =>
    React.forwardRef((props: { className?: string }, ref) => <Base ref={ref} {...props} dataSet={{ class: props.className }} />);
  return { ...rn, View: withClass(rn.View), Text: withClass(rn.Text) };
});

// The avatar's circle: the parent of its initials.
const avatarCircles = (initials: string) =>
  screen.queryAllByText(initials).map((text) => text.parentElement!.getAttribute('data-class') ?? '');

describe('CustomerSelect', () => {
  it.each([
    [undefined, 'Search customers...'],
    ['Find a customer...', 'Find a customer...'],
  ])('renders the search input with placeholder %s', (placeholder, expected) => {
    render(<ConnectorProvider connector={createTestConnector('woo')}>
      <CustomerSelect customers={[wooCustomerDoc]} onSelect={() => {}} onSearch={() => {}} placeholder={placeholder} />
    </ConnectorProvider>);
    expect(screen.getByPlaceholderText(expected!)).toBe(screen.getByTestId('customer-select-search'));
  });

  it('keeps the search text and calls onSearch when typing', () => {
    const onSearch = vi.fn();
    render(<ConnectorProvider connector={createTestConnector('woo')}>
      <CustomerSelect customers={[wooCustomerDoc]} onSelect={() => {}} onSearch={onSearch} />
    </ConnectorProvider>);
    const input = screen.getByTestId('customer-select-search');
    fireEvent.change(input, { target: { value: 'ali' } });
    expect(onSearch).toHaveBeenCalledExactlyOnceWith('ali');
    expect((input as HTMLInputElement).value).toBe('ali');
  });

  it('renders the search input without customers or a selection', () => {
    render(<ConnectorProvider connector={createTestConnector('woo')}>
      <CustomerSelect customers={[]} onSelect={() => {}} onSearch={() => {}} />
    </ConnectorProvider>);
    expect(screen.getByTestId('customer-select-search').getAttribute('aria-label')).toBe('Search customers');
    // The attribute is its accessible name: nothing (an aria-labelledby) overrides it (#2040).
    expect(screen.getByRole('searchbox', { name: 'Search customers' })).toBe(screen.getByTestId('customer-select-search'));
  });

  it('hides the search input when showSearch is false', () => {
    render(<ConnectorProvider connector={createTestConnector('woo')}>
      <CustomerSelect customers={[wooCustomerDoc]} onSelect={() => {}} onSearch={() => {}} showSearch={false} />
    </ConnectorProvider>);
    expect(screen.queryByTestId('customer-select-search')).toBeNull();
  });

  it('uses the traits prop instead of the context', () => {
    const connector = createTestConnector('woo');
    const traits = { ...connector.traits.customer!, getName: () => 'Override name' };
    render(<ConnectorProvider connector={connector}>
      <CustomerSelect customers={[wooCustomerDoc]} traits={traits} onSelect={() => {}} onSearch={() => {}} />
    </ConnectorProvider>);
    expect(screen.getByRole('option', { name: 'Override name, jane@example.com' })).toBeDefined();
    expect(screen.getByText('Override name')).toBeDefined();
    expect(screen.queryByText('Jane Smith')).toBeNull();
  });

  it('pressing a result row calls onSelect with that customer', () => {
    const onSelect = vi.fn();
    render(<ConnectorProvider connector={createTestConnector('woo')}>
      <CustomerSelect customers={[wooCustomerDoc]} onSelect={onSelect} onSearch={() => {}} />
    </ConnectorProvider>);
    fireEvent.click(screen.getByRole('option', { name: 'Jane Smith, jane@example.com' }));
    expect(onSelect).toHaveBeenCalledExactlyOnceWith(wooCustomerDoc);
  });

  it("a row's accessible name has the name and email", () => {
    render(<ConnectorProvider connector={createTestConnector('woo')}>
      <CustomerSelect customers={[wooCustomerDoc, { ...wooCustomerDoc, id: 2, first_name: 'Bob', email: '' }]} onSelect={() => {}} onSearch={() => {}} />
    </ConnectorProvider>);
    expect(screen.getByRole('option', { name: 'Jane Smith, jane@example.com' })).toBeDefined();
    expect(screen.getByRole('option', { name: 'Bob Smith' })).toBeDefined();
  });

  it('translates the row name and email join', () => {
    render(<I18nProvider locale="fr" resources={{ fr: { 'customer_select.option_label': '{name} – {email}' } }}>
      <ConnectorProvider connector={createTestConnector('woo')}>
        <CustomerSelect customers={[wooCustomerDoc, { ...wooCustomerDoc, id: 2, first_name: 'Bob', email: '' }]} onSelect={() => {}} onSearch={() => {}} />
      </ConnectorProvider>
    </I18nProvider>);
    expect(screen.getByRole('option', { name: 'Jane Smith – jane@example.com' })).toBeDefined();
    expect(screen.getByRole('option', { name: 'Bob Smith' })).toBeDefined();
  });

  const customers = [
    wooCustomerDoc,
    { ...wooCustomerDoc, id: 2, first_name: 'Bob', last_name: 'Jones', email: 'bob@example.com' },
  ];

  it('renders customer results', () => {
    const connector = createTestConnector('woo');
    render(
      <ConnectorProvider connector={connector}>
        <CustomerSelect customers={customers} onSelect={() => {}} onSearch={() => {}} />
      </ConnectorProvider>
    );
    expect(screen.getByText('Jane Smith')).toBeDefined();
    expect(screen.getByText('Bob Jones')).toBeDefined();
  });

  it('draws no avatar by default', () => {
    render(<ConnectorProvider connector={createTestConnector('woo')}>
      <CustomerSelect customers={customers} selected={wooCustomerDoc} onSelect={() => {}} onSearch={() => {}} />
    </ConnectorProvider>);
    expect(screen.queryByText('JS')).toBeNull();
    expect(screen.queryByText('BJ')).toBeNull();
  });

  it('with showAvatar, each row shows the initials on a primary circle, hidden from assistive tech', () => {
    render(<ConnectorProvider connector={createTestConnector('woo')}>
      <CustomerSelect customers={customers} onSelect={() => {}} onSearch={() => {}} showAvatar />
    </ConnectorProvider>);
    for (const [initials, name] of [['JS', 'Jane Smith, jane@example.com'], ['BJ', 'Bob Jones, bob@example.com']]) {
      const row = screen.getByRole('option', { name });
      expect(row.textContent).toContain(initials);
      expect(avatarCircles(initials)).toEqual([expect.stringContaining('bg-primary')]);
      expect(screen.getByText(initials).closest('[aria-hidden="true"]')).toBeTruthy();
    }
  });

  it('avatarTone="muted" gives the muted circle', () => {
    render(<ConnectorProvider connector={createTestConnector('woo')}>
      <CustomerSelect customers={customers} onSelect={() => {}} onSearch={() => {}} showAvatar avatarTone="muted" />
    </ConnectorProvider>);
    expect(avatarCircles('JS')).toEqual([expect.stringContaining('bg-muted')]);
    expect(screen.getByText('JS').getAttribute('data-class')).toContain('text-muted-foreground');
    expect(avatarCircles('JS')[0]).not.toContain('bg-primary');
  });

  it('with showAvatar, the selected summary shows the avatar too', () => {
    render(<ConnectorProvider connector={createTestConnector('woo')}>
      <CustomerSelect customers={[]} selected={wooCustomerDoc} onSelect={() => {}} onSearch={() => {}} showAvatar />
    </ConnectorProvider>);
    expect(screen.getByRole('combobox').textContent).toContain('JS');
    expect(avatarCircles('JS')).toEqual([expect.stringContaining('bg-primary')]);
  });

  it('shows selected customer name', () => {
    const connector = createTestConnector('woo');
    render(
      <ConnectorProvider connector={connector}>
        <CustomerSelect customers={[]} selected={wooCustomerDoc} onSelect={() => {}} onSearch={() => {}} />
      </ConnectorProvider>
    );
    expect(screen.getByText('Jane Smith')).toBeDefined();
  });
});
