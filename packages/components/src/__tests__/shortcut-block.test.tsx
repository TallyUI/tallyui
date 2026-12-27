import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useLayoutEffect } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { WEDGE_END_OF_SCAN_MS } from '@tallyui/pos';
import { PortalHost } from '@tallyui/primitives';
import { CartFoot } from '../cart/cart-foot';
import { RefundModal } from '../order/refund-modal';
import { Cart } from '../sale/cart';
import { ChargeForm } from '../sale/charge-form';
import { LinePopover } from '../sale/line-popover';
import { Tender } from '../sale/tender';
import { ShortcutProvider, useShortcut, useShortcutBlock, useShortcuts } from '../shell/shortcuts';
import { DiscountForm } from '../sale/discount-form';
import { PriceForm } from '../sale/price-form';
import { Combobox, ComboboxContent } from '../ui/combobox';
import { ConfirmDialog } from '../ui/confirm-dialog';
import { ContextMenu, ContextMenuContent } from '../ui/context-menu';
import { DropdownMenu, DropdownMenuContent } from '../ui/dropdown-menu';
import { Popover, PopoverContent } from '../ui/popover';
import { Select, SelectContent } from '../ui/select';
import { Text } from '../ui/text';
import { blue, SaleHarness, sale, traits } from './sale-harness';

afterEach(cleanup);

const altP = () => fireEvent.keyDown(window, { code: 'KeyP', key: 'p', altKey: true });

function Probe({ run }: { run: () => void }) {
  useShortcut('sale.checkout', run);
  return null;
}

function Blocker() {
  useShortcutBlock();
  return null;
}

it('B1 leaves Alt+P unhandled until the blocker unmounts', () => {
  const run = vi.fn();
  const view = (blocked: boolean) => <><Probe run={run} />{blocked && <Blocker />}</>;
  const { rerender } = render(view(true), { wrapper: ShortcutProvider });
  expect(altP()).toBe(true);
  expect(run).not.toHaveBeenCalled();
  rerender(view(false));
  expect(altP()).toBe(false);
  expect(run).toHaveBeenCalledTimes(1);
});

it('B2 toggles a mounted block with its active flag', () => {
  function Toggle({ active }: { active: boolean }) {
    useShortcutBlock(active);
    return null;
  }
  const run = vi.fn();
  const view = (active: boolean) => <><Probe run={run} /><Toggle active={active} /></>;
  const { rerender } = render(view(false), { wrapper: ShortcutProvider });
  expect(altP()).toBe(false);
  expect(run).toHaveBeenCalledTimes(1);
  rerender(view(true));
  expect(altP()).toBe(true);
  expect(run).toHaveBeenCalledTimes(1);
  rerender(view(false));
  expect(altP()).toBe(false);
  expect(run).toHaveBeenCalledTimes(2);
});

it('B3 releases a chord only after both blockers unmount', () => {
  const run = vi.fn();
  const view = (count: number) => <><Probe run={run} />{count > 0 && <Blocker />}{count > 1 && <Blocker />}</>;
  const { rerender } = render(view(2), { wrapper: ShortcutProvider });
  expect(altP()).toBe(true);
  rerender(view(1));
  expect(altP()).toBe(true);
  expect(run).not.toHaveBeenCalled();
  rerender(view(0));
  expect(altP()).toBe(false);
  expect(run).toHaveBeenCalledTimes(1);
});

it('B4 lists checkout as unavailable only while blocked', () => {
  function Listing() {
    const checkout = useShortcuts().find(row => row.id === 'sale.checkout');
    return <output>{String(checkout?.available)}</output>;
  }
  const run = vi.fn();
  const view = (blocked: boolean) => <><Probe run={run} /><Listing />{blocked && <Blocker />}</>;
  const { rerender } = render(view(false), { wrapper: ShortcutProvider });
  expect(screen.getByRole('status').textContent).toBe('true');
  rerender(view(true));
  expect(screen.getByRole('status').textContent).toBe('false');
  rerender(view(false));
  expect(screen.getByRole('status').textContent).toBe('true');
});

const fixture = {
  lines: [
    { id: 'line-a', name: 'Shirt', quantity: 3, totalMinor: 1000, taxMinor: 200 },
    { id: 'line-b', name: 'Mug', quantity: 1, totalMinor: 500, taxMinor: 100 },
  ],
  refunds: [{ lines: [{ orderLineId: 'line-a', quantity: 1 }] }],
  currency: 'EUR', orderReference: '1042', orderTotalMinor: 1800, refundedMinor: 400,
};

it('B5 leaves Alt+P alone behind an open refund form', () => {
  const onCheckout = vi.fn();
  const view = (open: boolean) => <>
    <CartFoot total={{ amount: 1800, currency: 'EUR' }} onCheckout={onCheckout} />
    <RefundModal {...fixture} open={open} onOpenChange={vi.fn()} onConfirm={vi.fn()} />
    <PortalHost />
  </>;
  const { rerender } = render(view(true), { wrapper: ShortcutProvider });
  expect(altP()).toBe(true);
  expect(onCheckout).not.toHaveBeenCalled();
  rerender(view(false));
  expect(altP()).toBe(false);
  expect(onCheckout).toHaveBeenCalledTimes(1);
});

it('B6 leaves Alt+P alone during tender and restores checkout after cancellation', () => {
  const onCheckout = vi.fn();
  render(<SaleHarness>{current => <><Cart sale={current} checkout={{ onCheckout }} /><Tender sale={current} /></>}</SaleHarness>, { wrapper: ShortcutProvider });
  act(() => sale.add(blue, traits));
  expect(altP()).toBe(false);
  expect(onCheckout).toHaveBeenCalledTimes(1);
  act(() => sale.startTender('cash'));
  expect(altP()).toBe(true);
  expect(onCheckout).toHaveBeenCalledTimes(1);
  act(() => sale.cancelTender());
  expect(altP()).toBe(false);
  expect(onCheckout).toHaveBeenCalledTimes(2);
});

it('B7 blocks checkout while ConfirmDialog is open', () => {
  const run = vi.fn();
  const view = (open: boolean) => <><Probe run={run} />
    <ConfirmDialog open={open} title="Void order?" confirmLabel="Void" testID="confirm-void" onConfirm={vi.fn()} /><PortalHost />
  </>;
  const { rerender } = render(view(true), { wrapper: ShortcutProvider });
  expect(altP()).toBe(true);
  expect(run).not.toHaveBeenCalled();
  rerender(view(false));
  expect(altP()).toBe(false);
  expect(run).toHaveBeenCalledTimes(1);
});

it('B8 blocks checkout while the line keypad is open', () => {
  const run = vi.fn();
  render(<><Probe run={run} /><LinePopover kind="quantity" lineName="Shirt" currency="EUR" value={1} onApply={() => null} /><PortalHost /></>, { wrapper: ShortcutProvider });
  fireEvent.click(screen.getByRole('button', { name: 'Edit quantity of Shirt' }));
  expect(altP()).toBe(true);
  expect(run).not.toHaveBeenCalled();
  // Closed sooner after a key, the keypad would take the next fast keys for the rest of a scan, in later tests too.
  const now = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + WEDGE_END_OF_SCAN_MS);
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }));
  now.mockRestore();
  expect(altP()).toBe(false);
  expect(run).toHaveBeenCalledTimes(1);
});

it('B9 mounts and unmounts a blocker without a provider', () => {
  expect(() => render(<Blocker />).unmount()).not.toThrow();
});

it('B10 holds the block before the parent layout effect dispatches Alt+P', () => {
  const run = vi.fn();
  const fired = { current: undefined as boolean | undefined };
  function dispatchAltP() {
    const event = new KeyboardEvent('keydown', { code: 'KeyP', key: 'p', altKey: true, cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  }
  function Parent({ open }: { open: boolean }) {
    // Child layout effects run before the parent's; a passive block would be too late.
    useLayoutEffect(() => {
      if (open) fired.current = dispatchAltP();
    }, [open]);
    return open ? <Blocker /> : null;
  }
  const view = (open: boolean) => <><Probe run={run} /><Parent open={open} /></>;
  const { rerender } = render(view(false), { wrapper: ShortcutProvider });
  rerender(view(true));
  expect(run).not.toHaveBeenCalled();
  expect(fired.current).toBe(false);
});

const body = <Text>Picker body</Text>;
// #1545 ruling (a): each picker opens and closes through its root's controlled `open`, the value its content reads.
const pickers = [
  ['Popover', (open: boolean) => <Popover open={open} onOpenChange={vi.fn()}><PopoverContent>{body}</PopoverContent></Popover>],
  ['Select', (open: boolean) => <Select open={open} onOpenChange={vi.fn()}><SelectContent>{body}</SelectContent></Select>],
  ['DropdownMenu', (open: boolean) => <DropdownMenu open={open} onOpenChange={vi.fn()}><DropdownMenuContent>{body}</DropdownMenuContent></DropdownMenu>],
  ['ContextMenu', (open: boolean) => <ContextMenu open={open} onOpenChange={vi.fn()}><ContextMenuContent>{body}</ContextMenuContent></ContextMenu>],
  ['Combobox', (open: boolean) => <Combobox open={open} onOpenChange={vi.fn()}><ComboboxContent>{body}</ComboboxContent></Combobox>],
] as const;

it.each(pickers)('K1 blocks checkout while the %s picker is open', (_name, picker) => {
  const run = vi.fn();
  const view = (open: boolean) => <><Probe run={run} />{picker(open)}<PortalHost /></>;
  const { rerender } = render(view(true), { wrapper: ShortcutProvider });
  expect(screen.getByText('Picker body')).toBeTruthy();
  expect(altP()).toBe(true);
  expect(run).not.toHaveBeenCalled();
  rerender(view(false));
  expect(screen.queryByText('Picker body')).toBeNull();
  expect(altP()).toBe(false);
  expect(run).toHaveBeenCalledTimes(1);
});

const forms = [
  ['DiscountForm', <DiscountForm key="discount" title="Order discount" currency="EUR" onApply={() => null} onClose={vi.fn()} />],
  ['PriceForm', <PriceForm key="price" lineName="Shirt" currency="EUR" currentMinor={1000} onApply={() => null} onClose={vi.fn()} />],
  ['ChargeForm', <ChargeForm key="charge" currency="EUR" onApply={() => null} onClose={vi.fn()} />],
] as const;

it.each(forms)('K2 blocks checkout while the inline %s is mounted', (_name, form) => {
  const run = vi.fn();
  const view = (mounted: boolean) => <><Probe run={run} />{mounted && form}<PortalHost /></>;
  const { rerender } = render(view(true), { wrapper: ShortcutProvider });
  expect(altP()).toBe(true);
  expect(run).not.toHaveBeenCalled();
  rerender(view(false));
  expect(altP()).toBe(false);
  expect(run).toHaveBeenCalledTimes(1);
});
