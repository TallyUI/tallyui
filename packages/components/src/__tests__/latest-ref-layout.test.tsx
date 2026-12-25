import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { Text } from 'react-native';
import { afterEach, expect, it, vi } from 'vitest';
import { medusaConnector } from '@tallyui/connector-medusa';
import { ConnectorProvider, type PaymentMethodDescriptor } from '@tallyui/core';
import type { DriverStatus, PaymentDriver, ReaderInfo } from '@tallyui/pos';
import { PortalHost } from '@tallyui/primitives';
import { Catalogue } from '../sale/catalogue';
import { ReaderConnection } from '../sale/reader-connection';
import { ReceiptSheet } from '../sale/receipt-sheet';
import { ShortcutProvider, useShortcut } from '../shell/shortcuts';

vi.mock('../input', () => ({
  SearchInput: ({ value, onChangeText, placeholder }: { value: string; onChangeText: (text: string) => void; placeholder?: string }) => (
    <input value={value} placeholder={placeholder} onChange={(event) => onChangeText(event.target.value)} />
  ),
}));

afterEach(cleanup);

const environment = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
const mutations = { childList: true, characterData: true, subtree: true };

it('L1 Alt+F runs the handler for the number just displayed', async () => {
  const seen = vi.fn();
  let setNumber!: (n: number) => void;
  function Host() {
    const [n, setN] = useState(1);
    setNumber = setN;
    useShortcut('sale.search', () => seen(n));
    return <span>{n}</span>;
  }
  render(<ShortcutProvider><Host /></ShortcutProvider>);
  let presses = 0;
  const observer = new MutationObserver(() => {
    if (presses || !screen.queryByText('2')) return;
    presses += 1;
    document.body.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyF', key: 'f', altKey: true, bubbles: true }));
  });
  environment.IS_REACT_ACT_ENVIRONMENT = false;
  try {
    observer.observe(document.body, mutations);
    setNumber(2);
    await vi.waitFor(() => expect(presses).toBe(1));
  } finally {
    environment.IS_REACT_ACT_ENVIRONMENT = true;
    observer.disconnect();
  }
  expect(seen).toHaveBeenCalledExactlyOnceWith(2);
});

function Action({ run }: { run: () => void }) {
  useShortcut('sale.search', run);
  return null;
}

it('L2 the new search chord works as soon as it is displayed', async () => {
  const run = vi.fn();
  let rebind!: (value: boolean) => void;
  function Host() {
    const [changed, setChanged] = useState(false);
    rebind = setChanged;
    return <ShortcutProvider bindings={changed ? { 'sale.search': 'Alt+G' } : undefined}>
      <Action run={run} /><span>{changed ? 'Alt+G' : 'Alt+F'}</span>
    </ShortcutProvider>;
  }
  render(<Host />);
  let presses = 0;
  const observer = new MutationObserver(() => {
    if (presses || !screen.queryByText('Alt+G')) return;
    presses += 1;
    document.body.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyG', key: 'g', altKey: true, bubbles: true }));
  });
  environment.IS_REACT_ACT_ENVIRONMENT = false;
  try {
    observer.observe(document.body, mutations);
    rebind(true);
    await vi.waitFor(() => expect(presses).toBe(1));
  } finally {
    environment.IS_REACT_ACT_ENVIRONMENT = true;
    observer.disconnect();
  }
  expect(run).toHaveBeenCalledOnce();
});

it('L3 Alt+F stops working as soon as the provider is disabled', async () => {
  const run = vi.fn();
  let setEnabled!: (value: boolean) => void;
  function Host() {
    const [enabled, update] = useState(true);
    setEnabled = update;
    return <ShortcutProvider enabled={enabled}>
      <Action run={run} /><span>{enabled ? 'Enabled' : 'Disabled'}</span>
    </ShortcutProvider>;
  }
  render(<Host />);
  let presses = 0;
  const observer = new MutationObserver(() => {
    if (presses || !screen.queryByText('Disabled')) return;
    presses += 1;
    document.body.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyF', key: 'f', altKey: true, bubbles: true }));
  });
  environment.IS_REACT_ACT_ENVIRONMENT = false;
  try {
    observer.observe(document.body, mutations);
    setEnabled(false);
    await vi.waitFor(() => expect(presses).toBe(1));
  } finally {
    environment.IS_REACT_ACT_ENVIRONMENT = true;
    observer.disconnect();
  }
  expect(run).not.toHaveBeenCalled();
});

it('L4 a pending search reports to the handler just rendered', async () => {
  const products = [
    { id: 'mug', title: 'Mug', status: 'published', variants: [
      { id: 'mug-white', title: 'White', sku: 'MUG', prices: [{ amount: 8, currency_code: 'eur' }], manage_inventory: false },
    ] },
  ];
  const old = vi.fn();
  const latest = vi.fn();
  let change!: (value: boolean) => void;
  function Host() {
    const [changed, setChanged] = useState(false);
    change = setChanged;
    return <ConnectorProvider connector={medusaConnector}>
      <span>{changed ? 'New search' : 'Old search'}</span>
      <Catalogue products={products} traits={medusaConnector.traits.product} currency="EUR" onSelect={vi.fn()}
        searchDebounceMs={7777} onQueryChange={changed ? latest : old} statusText="1 product" lastSyncedAt={null} />
    </ConnectorProvider>;
  }
  render(<Host />);
  const timers = vi.spyOn(globalThis, 'setTimeout');
  fireEvent.change(screen.getByPlaceholderText('Search products'), { target: { value: 'mug' } });
  const timer = timers.mock.calls.find(([, delay]) => delay === 7777)![0];
  timers.mockRestore();
  let fires = 0;
  const observer = new MutationObserver(() => {
    if (fires || !screen.queryByText('New search')) return;
    fires += 1;
    timer();
  });
  environment.IS_REACT_ACT_ENVIRONMENT = false;
  try {
    observer.observe(document.body, mutations);
    change(true);
    await vi.waitFor(() => expect(fires).toBe(1));
  } finally {
    environment.IS_REACT_ACT_ENVIRONMENT = true;
    observer.disconnect();
  }
  expect(latest).toHaveBeenCalledExactlyOnceWith('mug');
  expect(old).not.toHaveBeenCalled();
});

it('L5 a send resolved on reopening shows no sent line on the next receipt', async () => {
  let resolve!: (value: null) => void;
  const onSend = vi.fn(() => new Promise<null>((done) => { resolve = done; }));
  const email = { defaultAddress: 'a@b.co', onSend };
  const templates = [{ id: 'receipt', title: 'Receipt' }];
  let show!: (receipt: string) => void;
  function Host() {
    const [receipt, setReceipt] = useState('First receipt');
    show = setReceipt;
    return <>
      <ReceiptSheet open={!!receipt} onOpenChange={vi.fn()} templates={templates} onPrint={vi.fn()} email={email}>
        <Text>{receipt}</Text>
      </ReceiptSheet>
      <PortalHost />
    </>;
  }
  render(<Host />);
  fireEvent.click(screen.getByTestId('receipt-email-button'));
  fireEvent.click(screen.getByTestId('receipt-email-send'));
  expect(onSend).toHaveBeenCalledOnce();
  act(() => { show(''); });
  let replies = 0;
  const observer = new MutationObserver(() => {
    if (replies || !screen.queryByText('Second receipt')) return;
    replies += 1;
    resolve(null);
  });
  environment.IS_REACT_ACT_ENVIRONMENT = false;
  try {
    observer.observe(document.body, mutations);
    show('Second receipt');
    await vi.waitFor(() => expect(replies).toBe(1));
    await new Promise((done) => setTimeout(done, 50));
  } finally {
    environment.IS_REACT_ACT_ENVIRONMENT = true;
    observer.disconnect();
  }
  expect(screen.getByText('Second receipt')).toBeTruthy();
  expect(screen.queryByTestId('receipt-email-sent')).toBeNull();
});

it('L6 discovery finishing just after a render connects with the new handoff', async () => {
  const wisePad: ReaderInfo = { id: 'r1', label: 'WisePad 3', battery: 80, transport: 'bluetooth' };
  const status: DriverStatus = { connection: 'disconnected', reader: null };
  let resolve!: (readers: ReaderInfo[]) => void;
  const driver: PaymentDriver = {
    provider: 'fake',
    capabilities: { discovery: 'harness', cancel: 'app', refund: false },
    availability: () => ({ available: true }),
    collect: vi.fn(),
    discoverReaders: vi.fn(() => new Promise<ReaderInfo[]>((done) => { resolve = done; })),
    connect: vi.fn(),
    status$: { get: () => status, subscribe: () => vi.fn() },
  };
  const method: PaymentMethodDescriptor = {
    id: 'card-reader', title: 'Card reader', kind: 'card',
    capture: { mode: 'device', provider: 'fake', hardware: { discovery: 'sdk', transports: [
      { transport: 'bluetooth', offline: 'none', tips: 'none' },
    ] } },
    capabilities: { amount: { partial: true }, change: false, refunds: { via: 'device', partial: true }, tips: 'none', offline: 'none', void: true },
    defaults: { rounding: null, openDrawer: false },
  };
  const old = vi.fn();
  const latest = vi.fn();
  let change!: (value: string) => void;
  function Host() {
    const [token, setToken] = useState('old');
    change = setToken;
    return <>
      <span>{token}</span>
      <ReaderConnection driver={driver} method={method} rememberedReaderId="r1"
        handoff={{ token }} onTransport={token === 'old' ? old : latest} />
    </>;
  }
  render(<Host />);
  expect(driver.discoverReaders).toHaveBeenCalledOnce();
  let replies = 0;
  const observer = new MutationObserver(() => {
    if (replies || !screen.queryByText('new')) return;
    replies += 1;
    resolve([wisePad]);
  });
  environment.IS_REACT_ACT_ENVIRONMENT = false;
  try {
    observer.observe(document.body, mutations);
    change('new');
    await vi.waitFor(() => expect(replies).toBe(1));
  } finally {
    environment.IS_REACT_ACT_ENVIRONMENT = true;
    observer.disconnect();
  }
  expect(driver.connect).toHaveBeenCalledExactlyOnceWith(wisePad, { token: 'new' });
});

it('L7 Alt+P stops working as soon as the checkout screen is removed', async () => {
  const spy = vi.fn();
  let show!: (value: boolean) => void;
  function Checkout() {
    useShortcut('sale.checkout', spy);
    return <span>Checkout</span>;
  }
  function Host() {
    const [visible, setVisible] = useState(true);
    show = setVisible;
    return visible ? <Checkout /> : <span>Removed</span>;
  }
  render(<ShortcutProvider><Host /></ShortcutProvider>);
  window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyP', key: 'p', altKey: true }));
  expect(spy).toHaveBeenCalledOnce();
  spy.mockClear();
  let presses = 0;
  const observer = new MutationObserver(() => {
    if (presses || !screen.queryByText('Removed')) return;
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyP', key: 'p', altKey: true }));
    presses += 1;
  });
  environment.IS_REACT_ACT_ENVIRONMENT = false;
  try {
    observer.observe(document.body, mutations);
    show(false);
    await vi.waitFor(() => expect(presses).toBe(1));
  } finally {
    environment.IS_REACT_ACT_ENVIRONMENT = true;
    observer.disconnect();
  }
  expect(spy).not.toHaveBeenCalled();
});

it('L8 Alt+P stops working as soon as the checkout shortcut is disabled', async () => {
  const spy = vi.fn();
  let setEnabled!: (value: boolean) => void;
  function Checkout() {
    const [enabled, update] = useState(true);
    setEnabled = update;
    useShortcut('sale.checkout', spy, { enabled });
    return <span>{enabled ? 'Enabled' : 'Disabled'}</span>;
  }
  render(<ShortcutProvider><Checkout /></ShortcutProvider>);
  window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyP', key: 'p', altKey: true }));
  expect(spy).toHaveBeenCalledOnce();
  spy.mockClear();
  let presses = 0;
  const observer = new MutationObserver(() => {
    if (presses || !screen.queryByText('Disabled')) return;
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyP', key: 'p', altKey: true }));
    presses += 1;
  });
  environment.IS_REACT_ACT_ENVIRONMENT = false;
  try {
    observer.observe(document.body, mutations);
    setEnabled(false);
    await vi.waitFor(() => expect(presses).toBe(1));
  } finally {
    environment.IS_REACT_ACT_ENVIRONMENT = true;
    observer.disconnect();
  }
  expect(spy).not.toHaveBeenCalled();
});

it('L9 Alt+P works as soon as the checkout screen appears', async () => {
  const spy = vi.fn();
  let show!: (value: boolean) => void;
  function Checkout() {
    useShortcut('sale.checkout', spy);
    return <span>Checkout</span>;
  }
  function Host() {
    const [visible, setVisible] = useState(false);
    show = setVisible;
    return visible ? <Checkout /> : null;
  }
  render(<ShortcutProvider><Host /></ShortcutProvider>);
  window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyP', key: 'p', altKey: true }));
  expect(spy).not.toHaveBeenCalled();
  let presses = 0;
  const observer = new MutationObserver(() => {
    if (presses || !screen.queryByText('Checkout')) return;
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyP', key: 'p', altKey: true }));
    presses += 1;
  });
  environment.IS_REACT_ACT_ENVIRONMENT = false;
  try {
    observer.observe(document.body, mutations);
    show(true);
    await vi.waitFor(() => expect(presses).toBe(1));
  } finally {
    environment.IS_REACT_ACT_ENVIRONMENT = true;
    observer.disconnect();
  }
  expect(spy).toHaveBeenCalledOnce();
});
