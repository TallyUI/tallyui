// Ported from WCPOS `next` `3b5331b5c` `register-bar.test.tsx` (ADR-032 amendment 1,
// register-screens-a). Harness change: a typed stub of `useRegisterSession`'s return value (this
// bar's own props already carry `online`/`registerName`/`multiRegister`/`onOpenPanel`, so there
// is no WooCommerce store/credentials/theme context to mock).
//
// Not ported: 'opens the user sheet from the bar avatar', 'reopens the Add user consumer after
// this site returns from OAuth' — the user avatar, user sheet and OAuth-return rehosting are all
// dropped from this neutral port (design item 3).
import * as React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { useRegisterSession } from '@tallyui/pos';
import { I18nProvider } from '../i18n';
import { RegisterBar } from '../register/register-bar';

// react-native-web atomizes className into hashed classes, so copy it to a data attribute.
vi.mock('react-native', async (importOriginal) => {
  const rn = await importOriginal<typeof import('react-native')>();
  const withClass = (Base: React.ElementType) =>
    React.forwardRef((props: { className?: string }, ref) => <Base ref={ref} {...props} dataSet={{ class: props.className }} />);
  return { ...rn, View: withClass(rn.View), Text: withClass(rn.Text), Pressable: withClass(rn.Pressable) };
});

afterEach(() => cleanup());

const stub = (overrides: Partial<ReturnType<typeof useRegisterSession>> = {}) =>
  ({ session: null, overdue: false, enabled: false, lastClosure: null, ...overrides }) as unknown as ReturnType<
    typeof useRegisterSession
  >;

it('shows the register name only for multi-register stores', () => {
  const { rerender } = render(
    <RegisterBar register={stub()} registerId="r" online multiRegister registerName="Front" onOpenPanel={vi.fn()} />,
  );
  expect(screen.getByTestId('register-bar-name').textContent).toBe('Front');
  rerender(
    <RegisterBar register={stub()} registerId="r" online multiRegister={false} registerName="Front" onOpenPanel={vi.fn()} />,
  );
  expect(screen.queryByTestId('register-bar-name')).toBeNull();
});

// The Front desk review (2026-09-28): "Front counter" next to "Choose a register" contradicted
// the pill — with no register chosen, there's no name to show yet.
it('hides the register name when no register is chosen, even for multi-register stores', () => {
  render(
    <RegisterBar register={stub()} registerId={null} online multiRegister registerName="Front" onOpenPanel={vi.fn()} />,
  );
  expect(screen.queryByTestId('register-bar-name')).toBeNull();
  expect(screen.getByTestId('register-bar-pill').textContent).toBe('Choose register');
});

it('shows the register list state when no register is chosen', () => {
  const { rerender } = render(
    <RegisterBar register={stub()} registerId={null} online registerList="unreachable" multiRegister={false} onOpenPanel={vi.fn()} />,
  );
  expect(screen.getByTestId('register-bar-pill').textContent).toBe('Offline');
  rerender(<RegisterBar register={stub()} registerId={null} online registerList="empty" multiRegister={false} onOpenPanel={vi.fn()} />);
  expect(screen.getByTestId('register-bar-pill').textContent).toBe('No register');
  rerender(<RegisterBar register={stub()} registerId={null} online multiRegister={false} onOpenPanel={vi.fn()} />);
  expect(screen.getByTestId('register-bar-pill').textContent).toBe('Choose register');
});

it('shows the drawer only with a session or a last closure, and opens its panel', () => {
  const onOpenPanel = vi.fn();
  const { rerender } = render(
    <RegisterBar register={stub()} registerId="r" online multiRegister={false} onOpenPanel={onOpenPanel} />,
  );
  expect(screen.queryByTestId('register-bar-open-panel')).toBeNull();
  rerender(
    <RegisterBar
      register={stub({ session: { status: 'open' } as never })}
      registerId="r"
      online
      multiRegister={false}
      onOpenPanel={onOpenPanel}
    />,
  );
  fireEvent.click(screen.getByTestId('register-bar-open-panel'));
  expect(onOpenPanel).toHaveBeenCalledTimes(1);
});

it('shows the offline pill', () => {
  render(<RegisterBar register={stub()} registerId="r" online={false} multiRegister={false} onOpenPanel={vi.fn()} />);
  expect(screen.getByTestId('register-bar-pill').textContent).toBe('Offline');
});

it('counts the sales to send in the offline pill', () => {
  render(
    <RegisterBar register={stub()} registerId="r" online={false} awaitingStore={2} multiRegister={false} onOpenPanel={vi.fn()} />,
  );
  expect(screen.getByTestId('register-bar-pill').textContent).toBe('Offline · 2 sales to send');
});

it('draws the pill as a warning dot and its word, not a filled badge', () => {
  render(<RegisterBar register={stub()} registerId="r" online={false} multiRegister={false} onOpenPanel={vi.fn()} />);
  const pill = screen.getByTestId('register-bar-pill');
  const dot = pill.querySelector('[aria-hidden]');
  expect(dot).not.toBeNull();
  expect(dot?.getAttribute('data-class')).toContain('bg-warning');
  expect(pill.getAttribute('data-class') ?? '').not.toContain('bg-warning');
  expect(pill.textContent).toBe('Offline');
});

it('shows the choose-a-register pill ahead of offline', () => {
  render(
    <RegisterBar register={stub()} registerId={null} online={false} multiRegister={false} onOpenPanel={vi.fn()} />,
  );
  expect(screen.getByTestId('register-bar-pill').textContent).toBe('Choose register');
});

// Close-in-flight: a closed session is an unfinished close only when no close is in flight.
it('shows "Close not finished" for a closed session that isn\'t closing', () => {
  render(
    <RegisterBar register={stub({ session: { status: 'closed' } as never, enabled: true, closing: false })} registerId="r" online multiRegister={false} onOpenPanel={vi.fn()} />,
  );
  expect(screen.getByTestId('register-bar-pill').textContent).toBe('Close not finished');
});

it('shows no Close-not-finished pill while closing', () => {
  render(
    <RegisterBar register={stub({ session: { status: 'closed' } as never, enabled: true, closing: true })} registerId="r" online multiRegister={false} onOpenPanel={vi.fn()} />,
  );
  expect(screen.queryByTestId('register-bar-pill')).toBeNull();
});

it('shows no pill once a register is chosen, online, with no session and sessions off', () => {
  render(<RegisterBar register={stub()} registerId="r" online multiRegister={false} onOpenPanel={vi.fn()} />);
  expect(screen.queryByTestId('register-bar-pill')).toBeNull();
});

// The Front desk review (2026-09-28): the pill opens the gate/picker or the panel when given onPressPill, otherwise it stays a plain badge.
it('makes the pill a button that calls onPressPill when given', () => {
  const onPressPill = vi.fn();
  render(
    <RegisterBar register={stub()} registerId={null} online={false} multiRegister={false} onOpenPanel={vi.fn()} onPressPill={onPressPill} />,
  );
  const pill = screen.getByTestId('register-bar-pill');
  expect(pill.getAttribute('role')).toBe('button');
  fireEvent.click(pill);
  expect(onPressPill).toHaveBeenCalledTimes(1);
});

it('leaves the pill a plain badge, not a button, when onPressPill is not given', () => {
  render(<RegisterBar register={stub()} registerId={null} online={false} multiRegister={false} onOpenPanel={vi.fn()} />);
  expect(screen.getByTestId('register-bar-pill').getAttribute('role')).not.toBe('button');
});

// The app-shell bar (v2 `main` register-bar.tsx): the place, the cashier, the sync slot and the menu.
it('reads "Store · Register" for multi-register stores and the store alone otherwise', () => {
  const { rerender } = render(
    <RegisterBar register={stub()} registerId="r" online multiRegister registerName="Front" storeName="Main St" onOpenPanel={vi.fn()} />,
  );
  expect(screen.getByTestId('register-bar-name').textContent).toBe('Main St · Front');
  rerender(
    <RegisterBar register={stub()} registerId="r" online multiRegister={false} registerName="Front" storeName="Main St" onOpenPanel={vi.fn()} />,
  );
  expect(screen.getByTestId('register-bar-name').textContent).toBe('Main St');
});

it('the store and register line follows the locale', () => {
  render(
    <I18nProvider locale="fr" resources={{ fr: { 'register_bar.store_register': '{register} – {store}' } }}>
      <RegisterBar register={stub()} registerId="r" online multiRegister registerName="Avant" storeName="Rue Principale" onOpenPanel={vi.fn()} />
    </I18nProvider>,
  );
  expect(screen.getByTestId('register-bar-name').textContent).toBe('Avant – Rue Principale');
});

it('places the status pill right after the store name, inside the growing name group', () => {
  const props = { register: stub(), registerId: 'r', online: false, multiRegister: false, storeName: 'US Store', onOpenPanel: vi.fn() };
  const { rerender } = render(<RegisterBar {...props} />);
  const name = screen.getByTestId('register-bar-name');
  const pill = screen.getByTestId('register-bar-pill');
  expect(pill.parentElement).toBe(name.parentElement);
  const groupClasses = name.parentElement?.getAttribute('data-class')?.split(/\s+/);
  expect(groupClasses).toEqual(expect.arrayContaining(['flex-1', 'flex-row', 'min-w-0']));
  expect(name.getAttribute('data-class')?.split(/\s+/)).toContain('shrink');
  expect(name.compareDocumentPosition(pill) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

  rerender(<RegisterBar {...props} onPressPill={vi.fn()} />);
  expect(screen.getByTestId('register-bar-pill').parentElement).toBe(screen.getByTestId('register-bar-name').parentElement);
});

it('a long store name truncates before the pill shrinks', () => {
  const props = { register: stub(), registerId: 'r', online: false, awaitingStore: 3, multiRegister: false,
    storeName: 'North Market General Store and Provisions at the Old Railway Station on Main Street', onOpenPanel: vi.fn() };
  const { rerender } = render(<RegisterBar {...props} />);
  const nameStyle = getComputedStyle(screen.getByTestId('register-bar-name'));
  expect(nameStyle.whiteSpace).toBe('nowrap');
  expect(nameStyle.textOverflow).toBe('ellipsis');
  const plainClasses = screen.getByTestId('register-bar-pill').getAttribute('data-class')?.split(/\s+/);
  expect(plainClasses).toContain('shrink-0');
  expect(plainClasses).not.toContain('shrink');

  rerender(<RegisterBar {...props} onPressPill={vi.fn()} />);
  const pressableClasses = screen.getByTestId('register-bar-pill').getAttribute('data-class')?.split(/\s+/);
  expect(pressableClasses).toContain('shrink-0');
  expect(pressableClasses).not.toContain('shrink');
});

it('draws the cashier avatar on the primary colour', () => {
  render(
    <RegisterBar register={stub()} registerId="r" online multiRegister={false} onOpenPanel={vi.fn()} cashier={{ name: 'Bea Ray' }} />,
  );
  const circle = screen.getByText('BR').parentElement?.getAttribute('data-class');
  expect(circle).toContain('bg-primary');
  expect(circle).not.toContain('bg-muted');
});

it('renders the cashier and the sync slot it is given', () => {
  const onPress = vi.fn();
  render(
    <RegisterBar register={stub()} registerId="r" online multiRegister={false} onOpenPanel={vi.fn()}
      cashier={{ name: 'Sam Lee', onPress }} syncStatus={<span data-testid="sync">Synced</span>} />,
  );
  const cashier = screen.getByTestId('register-bar-cashier');
  expect(cashier.getAttribute('aria-label')).toBe('Cashier: Sam Lee');
  expect(cashier.textContent).toBe('SL');
  fireEvent.click(cashier);
  expect(onPress).toHaveBeenCalledTimes(1);
  expect(screen.getByTestId('sync').textContent).toBe('Synced');
});

it('shows the menu only when given onOpenMenu', () => {
  const onOpenMenu = vi.fn();
  const { rerender } = render(
    <RegisterBar register={stub()} registerId="r" online multiRegister={false} onOpenPanel={vi.fn()} />,
  );
  expect(screen.queryByTestId('register-bar-menu')).toBeNull();
  rerender(<RegisterBar register={stub()} registerId="r" online multiRegister={false} onOpenPanel={vi.fn()} onOpenMenu={onOpenMenu} />);
  fireEvent.click(screen.getByTestId('register-bar-menu'));
  expect(onOpenMenu).toHaveBeenCalledTimes(1);
});
