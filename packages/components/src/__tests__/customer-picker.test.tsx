import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConnectorUnauthorizedError, CustomerServiceError, type Customer, type CustomerInput } from '@tallyui/core';
import { CustomerPicker } from '../customer/customer-picker';
import { I18nProvider } from '../i18n';

const alice: Customer = { id: 'alice', name: 'Alice', email: 'alice@test.com' };
const abby: Customer = { id: 'abby', name: 'Abby', email: 'abby@test.com' };
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
const typeQuery = (value: string) => fireEvent.change(screen.getByLabelText('Search customers'), { target: { value } });
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const advance = (ms = 250) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const searchAlice = async (props: Partial<Parameters<typeof CustomerPicker>[0]> = {}) => {
  const onSelect = vi.fn();
  render(<CustomerPicker search={vi.fn(async () => [alice])} selected={null} onSelect={onSelect} online {...props} />);
  typeQuery('al');
  await advance();
  expect(screen.getByRole('option', { name: 'Alice, alice@test.com' })).toBeDefined();
  return onSelect;
};

beforeEach(() => vi.useFakeTimers());
afterEach(() => { cleanup(); vi.useRealTimers(); });

function renderedClassName(node: Element) {
  const key = Object.keys(node).find((name) => name.startsWith('__reactFiber$'))!;
  type Fiber = { type?: unknown; memoizedProps?: { className?: string }; return?: Fiber };
  let fiber = (node as unknown as Record<string, Fiber>)[key];
  while (fiber && (typeof fiber.type === 'string' || fiber.memoizedProps?.className === undefined)) fiber = fiber.return!;
  return fiber.memoizedProps?.className;
}

function renderedNumberOfLines(node: Element) {
  const key = Object.keys(node).find((name) => name.startsWith('__reactFiber$'))!;
  type Fiber = { type?: unknown; memoizedProps?: { numberOfLines?: number }; return?: Fiber };
  let fiber = (node as unknown as Record<string, Fiber>)[key];
  while (fiber && (typeof fiber.type === 'string' || fiber.memoizedProps?.numberOfLines === undefined)) fiber = fiber.return!;
  return fiber?.memoizedProps?.numberOfLines;
}

describe('CustomerPicker chosen customer', () => {
  const selected: Customer = { id: 'ab', name: 'Alice Brown', email: 'alice@test.com', billing: { address1: '1 High St', city: 'Leeds' } };

  it('shows initials and name without email or address', () => {
    render(<CustomerPicker search={vi.fn()} selected={selected} onSelect={vi.fn()} online />);
    const chip = screen.getByTestId('customer-picker-chosen');
    expect(within(chip).getByText('Alice Brown')).toBeDefined();
    expect(within(chip).getByText('AB')).toBeDefined();
    expect(screen.queryByText('alice@test.com')).toBeNull();
    expect(screen.queryByText(/1 High St/)).toBeNull();
  });

  it('draws a content-width pill with a primary initials disc', () => {
    render(<CustomerPicker search={vi.fn()} selected={selected} onSelect={vi.fn()} online />);
    const chip = screen.getByTestId('customer-picker-chosen');
    expect(renderedClassName(chip)?.split(' ')).toEqual(expect.arrayContaining(['rounded-full', 'border-border', 'bg-card', 'self-start']));
    const initials = within(chip).getByText('AB');
    expect(Array.from(chip.querySelectorAll('*')).some((node) => node.contains(initials) && renderedClassName(node)?.split(' ').includes('bg-primary'))).toBe(true);
  });

  it('keeps the name on one shrinkable line', () => {
    render(<CustomerPicker search={vi.fn()} selected={selected} onSelect={vi.fn()} online />);
    const name = within(screen.getByTestId('customer-picker-chosen')).getByText('Alice Brown');
    expect(renderedClassName(name)?.split(' ')).toContain('shrink');
    expect(renderedNumberOfLines(name)).toBe(1);
  });

  it('shows neither the chip nor Remove customer when no customer is selected', () => {
    render(<CustomerPicker search={vi.fn()} selected={null} onSelect={vi.fn()} online />);
    expect(screen.queryByTestId('customer-picker-chosen')).toBeNull();
    expect(screen.queryByText('Remove customer')).toBeNull();
  });
});

describe('CustomerPicker', () => {
  it('debounces the search and shows the results', async () => {
    const response = deferred<Customer[]>();
    const search = vi.fn(() => response.promise);
    render(<CustomerPicker search={search} selected={null} onSelect={vi.fn()} online />);
    expect(screen.queryByRole('button', { name: 'New customer' })).toBeNull();
    expect(screen.getByText('Search customers')).toBeDefined();
    typeQuery('a');
    await advance(200);
    typeQuery('al');
    await advance(249);
    expect(search).not.toHaveBeenCalled();
    await advance(1);
    expect(search).toHaveBeenCalledExactlyOnceWith('al');
    await act(async () => response.resolve([alice]));
    expect(screen.getByRole('option', { name: 'Alice, alice@test.com' })).toBeDefined();
    expect(screen.getByText('alice@test.com')).toBeDefined();
  });

  it('drops a stale search response that resolves after a newer one', async () => {
    const older = deferred<Customer[]>();
    const newer = deferred<Customer[]>();
    const search = vi.fn().mockReturnValueOnce(older.promise).mockReturnValueOnce(newer.promise);
    render(<CustomerPicker search={search} selected={null} onSelect={vi.fn()} online debounceMs={50} />);
    typeQuery('a');
    await advance(50);
    typeQuery('ab');
    await advance(50);
    expect(search.mock.calls).toEqual([['a'], ['ab']]);
    await act(async () => newer.resolve([abby]));
    expect(screen.getByRole('option', { name: 'Abby, abby@test.com' })).toBeDefined();
    await act(async () => older.resolve([alice]));
    expect(screen.getByRole('option', { name: 'Abby, abby@test.com' })).toBeDefined();
    expect(screen.queryByText('Alice')).toBeNull();
  });

  it('an empty query clears results without searching', async () => {
    const response = deferred<Customer[]>();
    const search = vi.fn(() => response.promise);
    render(<CustomerPicker search={search} selected={null} onSelect={vi.fn()} online />);
    for (const empty of ['', '   ']) {
      typeQuery('a');
      await advance();
      await act(async () => response.resolve([alice]));
      expect(screen.getByText('Alice')).toBeDefined();
      const calls = search.mock.calls.length;
      typeQuery(empty);
      expect(screen.queryByText('Alice')).toBeNull();
      await advance();
      expect(search).toHaveBeenCalledTimes(calls);
    }
  });

  it('picking a result selects it and clears the query', async () => {
    const response = deferred<Customer[]>();
    const search = vi.fn(() => response.promise);
    const onSelect = vi.fn();
    render(<CustomerPicker search={search} selected={null} onSelect={onSelect} online />);
    typeQuery('a');
    await advance();
    await act(async () => response.resolve([alice]));
    fireEvent.click(screen.getByRole('option', { name: 'Alice, alice@test.com' }));
    expect(onSelect).toHaveBeenCalledExactlyOnceWith(alice);
    expect(screen.getByLabelText('Search customers')).toHaveProperty('value', '');
    expect(screen.queryByRole('option')).toBeNull();
    await advance();
    expect(search).toHaveBeenCalledTimes(1);
  });

  it('Remove customer clears the selection', () => {
    const onSelect = vi.fn();
    render(<CustomerPicker search={vi.fn()} selected={alice} onSelect={onSelect} online />);
    expect(screen.getByText('Alice')).toBeDefined();
    click('Remove customer');
    expect(onSelect).toHaveBeenCalledExactlyOnceWith(null);
  });

  it('creates a customer with only the filled fields and selects it', async () => {
    const response = deferred<Customer>();
    const create = vi.fn<(input: CustomerInput) => Promise<Customer>>(() => response.promise);
    const onSelect = vi.fn();
    render(<CustomerPicker search={vi.fn()} create={create} selected={null} onSelect={onSelect} online />);
    click('New customer');
    expect(screen.queryByText('Address')).toBeNull();
    for (const label of ['First Name', 'Last Name', 'Email', 'Phone']) expect(screen.getByText(label)).toBeDefined();
    expect(screen.getByRole('button', { name: 'Save Customer' }).getAttribute('aria-disabled')).toBe('true');
    click('Save Customer');
    expect(create).not.toHaveBeenCalled();
    fireEvent.change(screen.getByPlaceholderText('email@example.com'), { target: { value: 'alice@test.com' } });
    fireEvent.change(screen.getByPlaceholderText('First name'), { target: { value: 'Alice' } });
    expect(screen.getByRole('button', { name: 'Save Customer' }).getAttribute('aria-disabled')).not.toBe('true');
    click('Save Customer');
    expect(create).toHaveBeenCalledExactlyOnceWith({ email: 'alice@test.com', firstName: 'Alice' });
    expect(screen.getByRole('button', { name: 'Save Customer' }).getAttribute('aria-disabled')).toBe('true');
    expect(screen.getByRole('button', { name: 'New customer' }).getAttribute('aria-disabled')).toBe('true');
    click('Save Customer');
    expect(create).toHaveBeenCalledTimes(1);
    await act(async () => response.resolve(alice));
    expect(onSelect).toHaveBeenCalledExactlyOnceWith(alice);
    expect(screen.queryByPlaceholderText('email@example.com')).toBeNull();
  });

  it('a create that resolves after unmount selects nothing', async () => {
    const response = deferred<Customer>();
    const create = vi.fn<(input: CustomerInput) => Promise<Customer>>(() => response.promise);
    const onSelect = vi.fn();
    const { unmount } = render(<CustomerPicker search={vi.fn()} create={create} selected={null} onSelect={onSelect} online />);
    click('New customer');
    fireEvent.change(screen.getByPlaceholderText('email@example.com'), { target: { value: 'alice@test.com' } });
    click('Save Customer');
    expect(create).toHaveBeenCalledTimes(1);
    unmount();
    response.resolve(alice);
    await act(async () => {});
    expect(onSelect).not.toHaveBeenCalled();
  });

  it.each([
    { name: 'a network error shows the network message', error: new CustomerServiceError('network', 'offline'), message: "Couldn't reach the store. Try again.", report: false },
    { name: "a server error shows a generic message, never the backend's text", error: new CustomerServiceError('server', 'HTTP 500'), message: "The store couldn't do that. Try again.", report: false },
    { name: "an invalid error shows the backend's reason", error: new CustomerServiceError('invalid', 'Email already in use'), message: 'Email already in use', report: false },
    { name: 'an unauthorized error asks to sign in again and reaches onError', error: new ConnectorUnauthorizedError('expired credentials', 401), message: 'Sign in again to continue.', report: true },
    { name: 'a forbidden error asks the cashier to contact the store owner and reaches onError', error: new ConnectorUnauthorizedError('not allowed', 403), message: "Your account isn't allowed to do this on this store. Ask the store owner.", report: true },
    { name: 'an unknown error shows a generic message and reaches onError', error: new Error('boom'), message: 'Something went wrong. Try again.', report: true },
  ])('$name', async ({ error, message, report }) => {
    for (const source of ['search', 'create']) {
      const response = deferred<Customer[] & Customer>();
      const search = vi.fn(() => response.promise);
      const create = vi.fn(() => response.promise);
      const onError = vi.fn();
      const { unmount } = render(<CustomerPicker search={search} create={create} selected={null} onSelect={vi.fn()} onError={onError} online />);
      if (source === 'search') {
        typeQuery('a');
        await advance();
        expect(search).toHaveBeenCalledTimes(1);
      } else {
        click('New customer');
        fireEvent.change(screen.getByPlaceholderText('email@example.com'), { target: { value: 'alice@test.com' } });
        click('Save Customer');
        expect(create).toHaveBeenCalledTimes(1);
      }
      await act(async () => response.reject(error));
      expect(screen.getByRole('alert').textContent).toBe(message);
      if (message !== error.message) expect(screen.getByRole('alert').textContent).not.toContain(error.message);
      if (report) expect(onError).toHaveBeenCalledExactlyOnceWith(error);
      else expect(onError).not.toHaveBeenCalled();
      typeQuery('retry');
      expect(screen.getByLabelText('Search customers')).toHaveProperty('value', 'retry');
      if (source === 'create') expect(screen.getByRole('button', { name: 'Save Customer' }).getAttribute('aria-disabled')).not.toBe('true');
      unmount();
    }
  });

  it('the error texts read from the catalogue', async () => {
    const response = deferred<Customer[]>();
    render(<I18nProvider locale="fr" resources={{ fr: { 'customers.error_network': 'Boutique injoignable' } }}><CustomerPicker search={() => response.promise} selected={null} onSelect={vi.fn()} online /></I18nProvider>);
    typeQuery('a');
    await advance();
    await act(async () => response.reject(new CustomerServiceError('network', 'offline')));
    expect(screen.getByRole('alert').textContent).toBe('Boutique injoignable');
  });

  it('a parent re-render with a new search function does not resend or drop the search', async () => {
    const response = deferred<Customer[]>();
    const search = vi.fn((_query: string) => response.promise);
    const props = { selected: null, onSelect: vi.fn(), online: true };
    const { rerender } = render(<CustomerPicker {...props} search={(query) => search(query)} />);
    typeQuery('al');
    await advance(200);
    rerender(<CustomerPicker {...props} search={(query) => search(query)} />);
    await advance(50);
    expect(search).toHaveBeenCalledExactlyOnceWith('al');
    rerender(<CustomerPicker {...props} search={(query) => search(query)} />);
    await advance();
    expect(search).toHaveBeenCalledTimes(1);
    await act(async () => response.resolve([alice]));
    expect(screen.getByRole('option', { name: 'Alice, alice@test.com' })).toBeDefined();
    rerender(<CustomerPicker {...props} search={(query) => search(query)} />);
    await advance();
    expect(search).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('option', { name: 'Alice, alice@test.com' })).toBeDefined();
  });

  it('shows no customers found for an empty result', async () => {
    const response = deferred<Customer[]>();
    render(<CustomerPicker search={() => response.promise} selected={null} onSelect={vi.fn()} online />);
    expect(screen.queryByText('No customers found.')).toBeNull();
    typeQuery('missing');
    await advance();
    expect(screen.queryByText('No customers found.')).toBeNull();
    await act(async () => response.resolve([]));
    expect(screen.getByText('No customers found.')).toBeDefined();
    typeQuery('another');
    expect(screen.queryByText('No customers found.')).toBeNull();
    typeQuery('');
    await advance();
    expect(screen.queryByText('No customers found.')).toBeNull();
  });

  it('after a create the form reopens empty', async () => {
    const create = vi.fn(async () => alice);
    render(<CustomerPicker search={vi.fn()} create={create} selected={null} onSelect={vi.fn()} online />);
    click('New customer');
    for (const placeholder of ['First name', 'Last name', 'email@example.com', 'Phone number']) {
      fireEvent.change(screen.getByPlaceholderText(placeholder), { target: { value: placeholder === 'email@example.com' ? 'filled@test.com' : 'filled' } });
    }
    await act(async () => click('Save Customer'));
    expect(create).toHaveBeenCalledTimes(1);
    expect(screen.queryByPlaceholderText('email@example.com')).toBeNull();
    click('New customer');
    for (const placeholder of ['First name', 'Last name', 'email@example.com', 'Phone number']) {
      expect(screen.getByPlaceholderText(placeholder)).toHaveProperty('value', '');
    }
  });

  it('Cancel closes the form without creating', () => {
    const create = vi.fn();
    render(<CustomerPicker search={vi.fn()} create={create} selected={null} onSelect={vi.fn()} online />);
    click('New customer');
    for (const placeholder of ['First name', 'Last name', 'email@example.com', 'Phone number']) {
      fireEvent.change(screen.getByPlaceholderText(placeholder), { target: { value: 'filled' } });
    }
    click('Cancel');
    expect(screen.queryByPlaceholderText('email@example.com')).toBeNull();
    expect(create).not.toHaveBeenCalled();
    click('New customer');
    for (const placeholder of ['First name', 'Last name', 'email@example.com', 'Phone number']) {
      expect(screen.getByPlaceholderText(placeholder)).toHaveProperty('value', '');
    }
  });

  it('create trims fields and omits blank ones', async () => {
    const create = vi.fn(async () => alice);
    render(<CustomerPicker search={vi.fn()} create={create} selected={null} onSelect={vi.fn()} online />);
    for (const filled of [true, false]) {
      click('New customer');
      for (const [placeholder, value] of [['First name', ' Alice '], ['Last name', ' Smith '], ['Phone number', ' 123 ']]) {
        fireEvent.change(screen.getByPlaceholderText(placeholder), { target: { value: filled ? value : '   ' } });
      }
      fireEvent.change(screen.getByPlaceholderText('email@example.com'), { target: { value: ' alice@test.com ' } });
      await act(async () => click('Save Customer'));
      expect(create).toHaveBeenLastCalledWith(filled
        ? { email: 'alice@test.com', firstName: 'Alice', lastName: 'Smith', phone: '123' } : { email: 'alice@test.com' });
    }
    expect(create).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['a 255-character email', `${'a'.repeat(246)}@test.com`],
    ['no @', 'alice.test.com'], ['two @', 'alice@bob@test.com'], ['an empty local part', '@test.com'],
    ['a domain without a dot', 'alice@test'], ['inner whitespace', 'ali ce@test.com'], ['a NUL', 'alice\u0000@test.com'],
    ['nothing before the dot', 'a@.com'], ['nothing after the dot', 'a@b.'],
  ])('refuses %s with the alert, without calling create', async (_name, email) => {
    const create = vi.fn(async () => alice);
    render(<CustomerPicker search={vi.fn()} create={create} selected={null} onSelect={vi.fn()} online />);
    click('New customer');
    fireEvent.change(screen.getByPlaceholderText('email@example.com'), { target: { value: email } });
    await act(async () => click('Save Customer'));
    expect(screen.getByRole('alert').textContent).toBe('Enter a valid email address (up to 254 characters)');
    expect(create).not.toHaveBeenCalled();
    expect(screen.getByPlaceholderText('email@example.com')).toHaveProperty('value', email);
  });

  it('the email error reads from the catalogue', async () => {
    const create = vi.fn(async () => alice);
    render(<I18nProvider locale="fr" resources={{ fr: { 'customers.invalid_email': 'Adresse e-mail invalide ({max} max)' } }}><CustomerPicker search={vi.fn()} create={create} selected={null} onSelect={vi.fn()} online /></I18nProvider>);
    click('New customer');
    fireEvent.change(screen.getByPlaceholderText('email@example.com'), { target: { value: 'alice.test.com' } });
    await act(async () => click('Save Customer'));
    expect(screen.getByRole('alert').textContent).toBe('Adresse e-mail invalide (254 max)');
    expect(create).not.toHaveBeenCalled();
  });

  it('still creates with a valid email of 254 characters', async () => {
    const create = vi.fn(async () => alice);
    const email = `${'a'.repeat(245)}@test.com`;
    render(<CustomerPicker search={vi.fn()} create={create} selected={null} onSelect={vi.fn()} online />);
    click('New customer');
    fireEvent.change(screen.getByPlaceholderText('email@example.com'), { target: { value: email } });
    await act(async () => click('Save Customer'));
    expect(create).toHaveBeenCalledExactlyOnceWith({ email });
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('offline disables search and create, makes no calls, and still allows Remove customer', async () => {
    const search = vi.fn(async () => [alice]);
    const create = vi.fn(async () => alice);
    const onSelect = vi.fn();
    const props = { search, create, selected: alice, onSelect };
    const { rerender } = render(<CustomerPicker {...props} online={false} />);
    expect(screen.getByText('Connect to search or add customers.')).toBeDefined();
    expect(screen.getByLabelText('Search customers')).toHaveProperty('readOnly', true);
    typeQuery('offline');
    expect(screen.getByRole('button', { name: 'New customer' }).getAttribute('aria-disabled')).toBe('true');
    click('New customer');
    expect(screen.queryByPlaceholderText('email@example.com')).toBeNull();
    await advance();
    expect(search).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
    expect(screen.getByText('Alice')).toBeDefined();
    click('Remove customer');
    expect(onSelect).toHaveBeenCalledExactlyOnceWith(null);
    rerender(<CustomerPicker {...props} online />);
    typeQuery('a');
    click('New customer');
    fireEvent.change(screen.getByPlaceholderText('email@example.com'), { target: { value: 'alice@test.com' } });
    rerender(<CustomerPicker {...props} online={false} />);
    expect(screen.getByRole('button', { name: 'Save Customer' }).getAttribute('aria-disabled')).toBe('true');
    click('Save Customer');
    await advance();
    expect(search).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
    expect(screen.getByText('Alice')).toBeDefined();
  });

  it('the search field has the default testID customer-picker-search', () => {
    render(<CustomerPicker search={vi.fn(async () => [])} selected={null} onSelect={vi.fn()} online />);
    expect(screen.getByTestId('customer-picker-search')).toBe(screen.getByLabelText('Search customers'));
  });

  it('a testID prop overrides the search field testID', () => {
    render(<CustomerPicker search={vi.fn(async () => [])} selected={null} onSelect={vi.fn()} online testID="custom-search" />);
    expect(screen.getByTestId('custom-search')).toBe(screen.getByLabelText('Search customers'));
    expect(screen.queryByTestId('customer-picker-search')).toBeNull();
  });

  it('by default draws no Guest row and no avatar initials (T1)', async () => {
    await searchAlice();
    expect(screen.queryByTestId('customer-picker-option-guest')).toBeNull();
    expect(screen.queryByText('Guest')).toBeNull();
    expect(screen.queryByText('A')).toBeNull();
  });

  it('with showAvatar, a result row draws its initials (T2)', async () => {
    await searchAlice({ showAvatar: true });
    const row = screen.getByRole('option', { name: 'Alice, alice@test.com' });
    expect(screen.getByText('A').closest('[aria-hidden="true"]')).toBeTruthy();
    expect(row.contains(screen.getByText('A'))).toBe(true);
  });

  it('with withGuest, Guest comes before the results and picks null (T3)', async () => {
    const onSelect = await searchAlice({ withGuest: true });
    const guest = screen.getByTestId('customer-picker-option-guest');
    expect(guest.textContent).toBe('Guest');
    const options = screen.getAllByRole('option');
    expect(options[0]).toBe(guest);
    expect(options.indexOf(screen.getByRole('option', { name: 'Alice, alice@test.com' }))).toBeGreaterThan(0);
    fireEvent.click(guest);
    expect(onSelect).toHaveBeenCalledExactlyOnceWith(null);
  });

  it('with withGuest, Guest is drawn and pickable offline (T4)', () => {
    const onSelect = vi.fn();
    render(<CustomerPicker search={vi.fn()} selected={alice} onSelect={onSelect} online={false} withGuest />);
    const guest = screen.getByTestId('customer-picker-option-guest');
    expect(guest.textContent).toBe('Guest');
    fireEvent.click(guest);
    expect(onSelect).toHaveBeenCalledExactlyOnceWith(null);
  });

  it('with withGuest, Guest is aria-selected only when no customer is selected (T5)', () => {
    const props = { search: vi.fn(), onSelect: vi.fn(), online: true, withGuest: true };
    const { rerender } = render(<CustomerPicker {...props} selected={null} />);
    expect(screen.getByTestId('customer-picker-option-guest').getAttribute('aria-selected')).toBe('true');
    rerender(<CustomerPicker {...props} selected={alice} />);
    expect(screen.getByTestId('customer-picker-option-guest').getAttribute('aria-selected')).toBe('false');
  });

  it('with withGuest, pressing Guest clears the query (T6)', async () => {
    await searchAlice({ withGuest: true });
    expect(screen.getByLabelText('Search customers')).toHaveProperty('value', 'al');
    fireEvent.click(screen.getByTestId('customer-picker-option-guest'));
    expect(screen.getByLabelText('Search customers')).toHaveProperty('value', '');
  });
});
