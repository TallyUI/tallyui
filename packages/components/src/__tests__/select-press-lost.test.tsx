import { render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { expect, it, vi } from 'vitest';
import type { Customer } from '@tallyui/core';
import { CustomerPicker } from '../customer/customer-picker';

const alice: Customer = { id: 'alice', name: 'Alice', email: 'alice@test.com' };

// #3237: the row's press ran the onChange of the render before the rows, whose customer list was still empty.
it('SPL row 2: a row clicked as soon as it appears is chosen, once', async () => {
  let load!: (customers: Customer[]) => void;
  const browse = vi.fn(() => new Promise<Customer[]>((resolve) => { load = resolve; }));
  const onSelect = vi.fn();
  function Host() {
    const [selected, setSelected] = useState<Customer | null>(null);
    return <CustomerPicker search={vi.fn()} browse={browse} selected={selected} online
      onSelect={(customer) => { onSelect(customer); setSelected(customer); }} />;
  }
  render(<Host />);
  await waitFor(() => expect(browse).toHaveBeenCalledOnce());

  // The callback runs after the commit and before React's next task; act() would run every effect first.
  let clicks = 0;
  const observer = new MutationObserver(() => {
    const row = screen.queryByRole('option', { name: 'Alice, alice@test.com' });
    if (!row || clicks > 0) return;
    clicks += 1;
    row.click();
  });
  const environment = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
  environment.IS_REACT_ACT_ENVIRONMENT = false;
  try {
    observer.observe(document.body, { childList: true, subtree: true });
    load([alice]);
    await vi.waitFor(() => expect(clicks).toBe(1));
    // Long enough for a late or a second call to show.
    await new Promise((resolve) => setTimeout(resolve, 50));
  } finally {
    environment.IS_REACT_ACT_ENVIRONMENT = true;
    observer.disconnect();
  }
  expect(onSelect).toHaveBeenCalledExactlyOnceWith(alice);
  expect(screen.getByTestId('customer-picker-chosen').textContent).toContain('Alice');
});
