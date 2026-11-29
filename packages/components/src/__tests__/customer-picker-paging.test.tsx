import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CustomerServiceError, type Customer } from '@tallyui/core';
import { CUSTOMER_PAGE_SIZE, CustomerPicker, type CustomerPickerProps } from '../customer';
import { I18nProvider } from '../i18n';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
const many = (count: number, offset = 0): Customer[] => Array.from({ length: count }, (_, index) => ({ id: `c${offset + index}`, name: `c${offset + index}` }));
const ui = (props: Partial<CustomerPickerProps>) => <I18nProvider locale="en"><CustomerPicker search={vi.fn()} selected={null} onSelect={vi.fn()} online {...props} /></I18nProvider>;
const names = () => screen.queryAllByRole('option').map((option) => option.getAttribute('aria-label'));
const typeQuery = (value: string) => fireEvent.change(screen.getByLabelText('Search customers'), { target: { value } });
const advance = (ms = 250) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const endReached = () => act(async () => { fireEvent.scroll(screen.getByTestId('customer-select-list')); vi.advanceTimersByTime(100); });

beforeEach(() => vi.useFakeTimers());
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('CustomerPicker paging', () => {
  it.each([0, 2])('browses at mount without a search or no-results message (%i rows)', async (count) => {
    const rows = many(count);
    const browse = vi.fn().mockResolvedValue(rows);
    const search = vi.fn();
    render(ui({ browse, search }));
    await advance(0);
    expect(browse).toHaveBeenCalledTimes(1);
    expect(browse).toHaveBeenCalledWith();
    expect(search).not.toHaveBeenCalled();
    expect(names()).toEqual(rows.map((row) => row.name));
    expect(screen.queryByText('No customers found.')).toBeNull();
  });

  it('lists nothing for a blank query without browse', async () => {
    const search = vi.fn();
    render(ui({ search }));
    await advance();
    expect(search).not.toHaveBeenCalled();
    expect(names()).toEqual([]);
  });

  it('appends the next browse page and stops after a short page', async () => {
    expect(CUSTOMER_PAGE_SIZE).toBe(50);
    const browse = vi.fn().mockResolvedValueOnce(many(CUSTOMER_PAGE_SIZE)).mockResolvedValueOnce(many(10, 50));
    render(ui({ browse }));
    await advance(0);
    await endReached();
    expect(browse.mock.calls).toEqual([[], [2]]);
    expect(names()).toEqual(many(60).map((row) => row.name));
    await endReached();
    expect(browse).toHaveBeenCalledTimes(2);
  });

  it('pages the search and stops after a full page of duplicate ids', async () => {
    const search = vi.fn().mockResolvedValue(many(50));
    render(ui({ search }));
    typeQuery('c');
    await advance();
    expect(search).toHaveBeenCalledExactlyOnceWith('c');
    await endReached();
    expect(search.mock.calls).toEqual([['c'], ['c', 2]]);
    expect(names()).toEqual(many(50).map((row) => row.name));
    await endReached();
    expect(search).toHaveBeenCalledTimes(2);
  });

  it('sends only one request while the next page is in flight', async () => {
    const held = deferred<Customer[]>();
    const browse = vi.fn().mockResolvedValueOnce(many(50)).mockReturnValueOnce(held.promise);
    render(ui({ browse }));
    await advance(0);
    await endReached();
    await endReached();
    await endReached();
    expect(browse.mock.calls).toEqual([[], [2]]);
    await act(async () => held.resolve([]));
  });

  it('drops a later page when the query changes', async () => {
    const held = deferred<Customer[]>();
    const search = vi.fn().mockResolvedValueOnce(many(50)).mockReturnValueOnce(held.promise).mockResolvedValueOnce([{ id: 'd', name: 'D' }]);
    render(ui({ search }));
    typeQuery('c');
    await advance();
    await endReached();
    typeQuery('d');
    await advance();
    expect(search.mock.calls).toEqual([['c'], ['c', 2], ['d']]);
    await act(async () => held.resolve(many(5, 100)));
    expect(names()).toEqual(['D']);
  });

  it('waits until online to browse', async () => {
    const browse = vi.fn().mockResolvedValue(many(1));
    const { rerender } = render(ui({ browse, online: false }));
    await advance();
    expect(browse).not.toHaveBeenCalled();
    expect(names()).toEqual([]);
    rerender(ui({ browse, online: true }));
    await advance(0);
    expect(browse).toHaveBeenCalledExactlyOnceWith();
    expect(names()).toEqual(['c0']);
  });

  it('browses again when picking a search result clears the query', async () => {
    const rows = many(2);
    const browse = vi.fn().mockResolvedValue(rows);
    const onSelect = vi.fn();
    render(ui({ browse, search: vi.fn().mockResolvedValue([rows[1]]), onSelect }));
    await advance(0);
    typeQuery('c');
    await advance();
    fireEvent.click(screen.getByRole('option', { name: 'c1' }));
    expect(onSelect).toHaveBeenCalledExactlyOnceWith(rows[1]);
    await advance(0);
    expect(browse.mock.calls).toEqual([[], []]);
    expect(names()).toEqual(['c0', 'c1']);
  });

  it.each([
    { error: new CustomerServiceError('network', 'offline'), message: "Couldn't reach the store. Try again.", report: false },
    { error: new Error('boom'), message: 'Something went wrong. Try again.', report: true },
  ])('shows the page-two error and reports only unexpected failures: $message', async ({ error, message, report }) => {
    const browse = vi.fn().mockResolvedValueOnce(many(50)).mockRejectedValueOnce(error);
    const onError = vi.fn();
    render(ui({ browse, onError }));
    await advance(0);
    await endReached();
    expect(browse.mock.calls).toEqual([[], [2]]);
    expect(screen.getByRole('alert').textContent).toBe(message);
    if (report) expect(onError).toHaveBeenCalledExactlyOnceWith(error);
    else expect(onError).not.toHaveBeenCalled();
  });

  it('keeps an invalid-email error when a later page loads', async () => {
    const browse = vi.fn().mockResolvedValueOnce(many(50)).mockResolvedValueOnce(many(10, 50));
    const create = vi.fn();
    render(ui({ browse, create }));
    await advance(0);
    fireEvent.click(screen.getByRole('button', { name: 'New customer' }));
    fireEvent.change(screen.getByPlaceholderText('email@example.com'), { target: { value: 'not-an-email' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Customer' }));
    const invalidEmail = screen.getByRole('alert').textContent;
    expect(invalidEmail).toBeTruthy();
    await endReached();
    expect(browse.mock.calls).toEqual([[], [2]]);
    expect(names()).toHaveLength(60);
    expect(screen.getByRole('alert').textContent).toBe(invalidEmail);
    expect(create).not.toHaveBeenCalled();
  });

  it('keeps a create error that lands while a later page is in flight', async () => {
    const held = deferred<Customer[]>();
    const browse = vi.fn().mockResolvedValueOnce(many(50)).mockReturnValueOnce(held.promise);
    const create = vi.fn().mockRejectedValue(new CustomerServiceError('network', 'offline'));
    render(ui({ browse, create }));
    await advance(0);
    await endReached();
    fireEvent.click(screen.getByRole('button', { name: 'New customer' }));
    fireEvent.change(screen.getByPlaceholderText('email@example.com'), { target: { value: 'a@b.co' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Customer' }));
    await act(async () => {});
    const message = "Couldn't reach the store. Try again.";
    expect(screen.getByRole('alert').textContent).toBe(message);
    await act(async () => held.resolve(many(10, 50)));
    expect(names()).toHaveLength(60);
    expect(screen.getByRole('alert').textContent).toBe(message);
  });

  it("keeps the caller's error over a page error when the retry loads", async () => {
    const browse = vi.fn().mockResolvedValueOnce(many(50)).mockRejectedValueOnce(new CustomerServiceError('network', 'offline')).mockResolvedValueOnce(many(10, 50));
    render(ui({ browse, create: vi.fn() }));
    await advance(0);
    await endReached();
    const pageError = "Couldn't reach the store. Try again.";
    expect(screen.getByRole('alert').textContent).toBe(pageError);
    fireEvent.click(screen.getByRole('button', { name: 'New customer' }));
    fireEvent.change(screen.getByPlaceholderText('email@example.com'), { target: { value: 'not-an-email' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Customer' }));
    const invalidEmail = screen.getByRole('alert').textContent;
    expect(invalidEmail).toBeTruthy();
    expect(invalidEmail).not.toBe(pageError);
    await endReached();
    expect(browse.mock.calls).toEqual([[], [2], [2]]);
    expect(names()).toHaveLength(60);
    expect(screen.getByRole('alert').textContent).toBe(invalidEmail);
  });
});
