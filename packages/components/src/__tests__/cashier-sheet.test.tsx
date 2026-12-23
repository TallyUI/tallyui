import * as React from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Text, useWindowDimensions } from 'react-native';
import { formatMoney } from '@tallyui/core';
import { PortalHost } from '@tallyui/primitives';
import { CashierSheet, type CashierSheetDrawer, type CashierSheetHandTo, type CashierSheetPlace, type CashierSheetProps } from '../register/cashier-sheet';
import { Button } from '../ui/button';
import { PlusIcon } from '../ui/icon/plus-icon';
import { findFiber, renderedClasses, renderedClassName, renderedProp } from './fiber';

vi.mock('react-native', async (importOriginal) => {
  const rn = await importOriginal<typeof import('react-native')>();
  const withClass = (Base: React.ElementType) =>
    React.forwardRef((props: { className?: string }, ref) => <Base ref={ref} {...props} dataSet={{ class: props.className }} />);
  return { ...rn, View: withClass(rn.View), Text: withClass(rn.Text), useWindowDimensions: vi.fn(rn.useWindowDimensions) };
});

afterEach(cleanup);

const show = (props: Partial<CashierSheetProps> = {}) => {
  const handlers = { onSignOut: vi.fn(), onOpenChange: vi.fn() };
  // Dialog renders through a Portal, which needs a host in the tree.
  render(<><CashierSheet cashier={{ name: 'Sam Lee' }} {...handlers} {...props} /><PortalHost /></>);
  return handlers;
};

describe('CASHIER-SINCE-AGE', () => {
  const signedInAt = new Date(2026, 11, 19, 15, 0, 0).getTime();

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 19, 15, 5, 0));
  });
  afterEach(() => { vi.useRealTimers(); });

  it('updates the time on the till every minute after the description', () => {
    show({ description: 'US Store · since 15:00', signedInAt });
    const line = screen.getByTestId('cashier-sheet-description');
    expect(line.textContent).toBe('US Store · since 15:00 · 5 m');
    act(() => { vi.advanceTimersByTime(60_000); });
    expect(line.textContent).toBe('US Store · since 15:00 · 6 m');
    act(() => { vi.advanceTimersByTime(60 * 60_000); });
    expect(line.textContent).toBe('US Store · since 15:00 · 1 h 6 m');
  });

  it('shows just the age without a description', () => {
    show({ signedInAt });
    expect(screen.getByTestId('cashier-sheet-description').textContent).toBe('5 m');
  });

  it('shows zero minutes for a future sign-in', () => {
    show({ signedInAt: Date.now() + 60_000 });
    expect(screen.getByTestId('cashier-sheet-description').textContent).toBe('0 m');
  });
});

describe('CashierSheet', () => {
  it('shows the sales count under the label only when supplied, including zero', () => {
    const salesToday = { amountMinor: 1200, currency: 'EUR' };
    for (const [salesCount, line] of [[1, '1 sale'], [0, '0 sales'], [3, '3 sales']] as const) {
      show({ salesToday: { ...salesToday, salesCount } });
      const count = screen.getByTestId('cashier-sheet-sales-count');
      expect(count.textContent).toBe(line);
      expect(screen.getByText('Your sales today').nextElementSibling).toBe(count);
      cleanup();
    }
    show({ salesToday });
    expect(screen.queryByTestId('cashier-sheet-sales-count')).toBeNull();
  });

  it('renders the app link in a foot row only when supplied', () => {
    show({ foot: <Text testID="admin-link">Admin</Text> });
    const foot = screen.getByTestId('cashier-sheet-foot');
    expect(foot.contains(screen.getByTestId('admin-link'))).toBe(true);
    expect(foot.nextElementSibling).toBe(screen.getByTestId('cashier-sheet-sign-out').parentElement);
    cleanup();
    show();
    expect(screen.queryByTestId('cashier-sheet-foot')).toBeNull();
    cleanup();
    show({ foot: false });
    expect(screen.queryByTestId('cashier-sheet-foot')).toBeNull();
  });

  it('scrolls the body between the header and the foot', () => {
    show({
      handTo: { cashiers: [{ id: 'ben', name: 'Ben' }], onHandTo: vi.fn() },
      store: { name: 'Main St' },
      register: { name: 'Till 2' },
      foot: <Text>Admin</Text>,
    });
    const body = screen.getByTestId('cashier-sheet-body');
    const foot = screen.getByTestId('cashier-sheet-foot');
    expect(body.contains(screen.getByTestId('cashier-sheet-places'))).toBe(true);
    expect(body.contains(screen.getByTestId('cashier-sheet-hand-to-ben'))).toBe(true);
    expect(body.contains(foot)).toBe(false);
    expect(body.contains(screen.getByTestId('cashier-sheet-sign-out'))).toBe(false);
    expect(body.compareDocumentPosition(foot) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(renderedClassName(screen.getByTestId('cashier-sheet'))!.split(/\s+/)).toContain('overflow-hidden');
  });

  it('puts the optional Close after Sign out in footer order, and dismisses without signing out', () => {
    const { onOpenChange, onSignOut } = show({ showClose: true });
    const signOut = screen.getByTestId('cashier-sheet-sign-out');
    const close = screen.getByTestId('cashier-sheet-close');
    expect(close.textContent).toBe('Close');
    expect(signOut.parentElement).toBe(close.parentElement);
    expect(renderedClassName(close.parentElement!)!.split(/\s+/)).toContain('gap-2');
    expect(signOut.compareDocumentPosition(close)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    fireEvent.click(close);
    expect(onOpenChange).toHaveBeenCalledTimes(1);
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(onSignOut).not.toHaveBeenCalled();
    cleanup();
    show();
    expect(screen.queryByTestId('cashier-sheet-close')).toBeNull();
  });

  it('C1: the header ✕ is named Close and dismisses through onOpenChange(false) without signing out', () => {
    const { onOpenChange, onSignOut } = show({ showHeaderClose: true });
    const x = screen.getByTestId('cashier-sheet-x');
    expect(screen.getByRole('button', { name: 'Close' })).toBe(x);
    fireEvent.click(x);
    expect(onOpenChange).toHaveBeenCalledTimes(1);
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(onSignOut).not.toHaveBeenCalled();
  });

  it('C2: the header ✕ shows by default and showHeaderClose={false} hides it', () => {
    show();
    expect(screen.getByTestId('cashier-sheet-x')).toBeTruthy();
    cleanup();
    show({ showHeaderClose: false });
    expect(screen.queryByTestId('cashier-sheet-x')).toBeNull();
  });

  it('C3: the header ✕ and the footer Close are different elements', () => {
    show({ showHeaderClose: true, showClose: true });
    const x = screen.getByTestId('cashier-sheet-x');
    const close = screen.getByTestId('cashier-sheet-close');
    expect(x).not.toBe(close);
  });

  it('C6: Sign out is a 44 px outline button, red border, neutral label, pushed left from 640 px', () => {
    show({ showClose: true });
    const signOut = screen.getByTestId('cashier-sheet-sign-out');
    const classes = renderedClassName(signOut)!.split(/\s+/);
    expect(classes).toContain('h-11');
    expect(classes).toContain('border-destructive');
    expect(classes).toContain('sm:mr-auto');
    expect(classes).not.toContain('bg-destructive');
    expect(findFiber(signOut, (fiber) => fiber.type === Button)?.memoizedProps?.variant).toBe('outline-destructive');
    const label = renderedClassName(screen.getByText('Sign out'))!.split(/\s+/);
    expect(label).toContain('text-foreground');
    expect(label).not.toContain('text-destructive');
  });

  it('E1: the sheet sets its own insets, not the shared p-6', () => {
    show({ foot: <Text>Admin</Text> });
    const sheet = renderedClasses(screen.getByTestId('cashier-sheet'));
    expect(sheet).toContain('p-0');
    expect(sheet).toContain('gap-0');
    expect(sheet).not.toContain('p-6');
    expect(sheet).not.toContain('gap-4');
    const body = findFiber(screen.getByTestId('cashier-sheet-body'), fiber => typeof fiber.memoizedProps?.contentContainerClassName === 'string');
    expect(body?.memoizedProps?.contentContainerClassName).toContain('px-4');
    const foot = renderedClasses(screen.getByTestId('cashier-sheet-foot'));
    expect(foot).toEqual(expect.arrayContaining(['px-4', 'py-3', 'border-t']));
    const footer = renderedClasses(screen.getByTestId('cashier-sheet-sign-out').parentElement!);
    expect(footer).toEqual(expect.arrayContaining(['px-4', 'pb-4', 'border-t']));
  });

  it('E2: the header ✕ sits in the corner', () => {
    show();
    const x = renderedClasses(screen.getByTestId('cashier-sheet-x'));
    expect(x).toEqual(expect.arrayContaining(['absolute', 'right-1', 'top-1', 'h-11', 'w-11']));
    const header = renderedClasses(screen.getByTestId('cashier-sheet-avatar').parentElement!);
    expect(header).toEqual(expect.arrayContaining(['pl-4', 'pr-14']));
    cleanup();
    show({ showHeaderClose: false });
    const withoutClose = renderedClasses(screen.getByTestId('cashier-sheet-avatar').parentElement!);
    expect(withoutClose).toContain('pr-4');
    expect(withoutClose).not.toContain('pr-14');
  });

  it('E3: Close is 44 px', () => {
    show({ showClose: true });
    expect(renderedClasses(screen.getByTestId('cashier-sheet-close'))).toContain('h-11');
  });

  it('E4: the Store and Register labels sit flush left', () => {
    show({ store: { name: 'Main St' }, register: { name: 'Till 2' } });
    expect(renderedClasses(screen.getByTestId('cashier-sheet-store'))).not.toContain('px-3');
    expect(renderedClasses(screen.getByTestId('cashier-sheet-register'))).not.toContain('px-3');
  });

  it('S1: the sheet is drawn on the card surface', () => {
    show();
    const classes = renderedClassName(screen.getByTestId('cashier-sheet'))!.split(/\s+/);
    expect(classes).toContain('bg-card');
    expect(classes).not.toContain('bg-background');
  });

  it('S2: the header ✕ is a 44 px control with no resting fill', () => {
    show();
    const classes = renderedClassName(screen.getByTestId('cashier-sheet-x'))!.split(/\s+/);
    expect(classes).toContain('h-11');
    expect(classes).toContain('w-11');
    expect(classes).not.toContain('bg-accent');
  });

  it('S3: the header avatar is hidden from screen readers', () => {
    show();
    expect(screen.getByTestId('cashier-sheet-avatar').getAttribute('aria-hidden')).toBe('true');
  });

  it("H1: the header avatar is v2's 20 px primary disc", () => {
    show();
    const classes = renderedClassName(screen.getByTestId('cashier-sheet-avatar'))!.split(/\s+/);
    expect(classes).toContain('h-5');
    expect(classes).toContain('w-5');
    expect(renderedClassName(screen.getByText('SL'))!.split(/\s+/)).toContain('text-primary-foreground');
  });

  it('H2: "Your sales today" is a muted regular label', () => {
    show({ salesToday: { amountMinor: 100, currency: 'EUR' } });
    const classes = renderedClassName(screen.getByText('Your sales today'))!.split(/\s+/);
    expect(classes).toContain('text-sm');
    expect(classes).toContain('text-muted-foreground');
    expect(classes).not.toContain('font-medium');
  });

  it('H3: "Hand the till to" is an uppercase tracked caption', () => {
    show({ handTo: { cashiers: [{ id: 'ana', name: 'Ana Ruiz' }], onHandTo: vi.fn() } });
    const classes = renderedClassName(screen.getByText('Hand the till to'))!.split(/\s+/);
    expect(classes).toContain('uppercase');
    expect(classes).toContain('tracking-wide');
    expect(classes).toContain('text-xs');
    expect(classes).toContain('text-muted-foreground');
  });

  it("shows the cashier's name and the header line", () => {
    show({ description: 'Main Street · Till 2 · since 09:05' });
    expect(screen.getByTestId('cashier-sheet')).toBeTruthy();
    expect(screen.getByText('Sam Lee')).toBeTruthy();
    expect(screen.getByTestId('cashier-sheet-description').textContent).toBe('Main Street · Till 2 · since 09:05');
  });

  it('shows "Your sales today" with the amount formatted in the given currency', () => {
    show({ salesToday: { amountMinor: 123450, currency: 'EUR' } });
    const row = screen.getByTestId('cashier-sheet-sales-today');
    expect(row.textContent).toContain('Your sales today');
    expect(row.textContent).toContain(formatMoney({ amount: 123450, currency: 'EUR' }));
  });

  it('hides the sales row when salesToday is not passed', () => {
    show();
    expect(screen.queryByTestId('cashier-sheet-sales-today')).toBeNull();
    expect(screen.queryByText('Your sales today')).toBeNull();
  });

  it('hides the header line when description is not passed', () => {
    show();
    expect(screen.getByText('Sam Lee')).toBeTruthy();
    expect(screen.queryByTestId('cashier-sheet-description')).toBeNull();
  });

  it('Sign out calls onSignOut once and does not close the sheet by itself', () => {
    const { onSignOut, onOpenChange } = show();
    const button = screen.getByTestId('cashier-sheet-sign-out');
    expect(button.textContent).toBe('Sign out');
    fireEvent.click(button);
    expect(onSignOut).toHaveBeenCalledTimes(1);
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it('Sign out is disabled while signOutDisabled, and pressing it calls nothing', () => {
    const { onSignOut, onOpenChange } = show({ signOutDisabled: true });
    const button = screen.getByTestId('cashier-sheet-sign-out');
    expect(button.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(button);
    expect(onSignOut).not.toHaveBeenCalled();
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  describe('drawer door', () => {
    type OpenDrawer = Extract<CashierSheetDrawer, { state: 'open' | 'counting' }>;
    const openDrawer = (over: Partial<OpenDrawer> = {}): CashierSheetDrawer => ({
      state: 'open',
      figure: { kind: 'cash', amountMinor: 12345, currency: 'USD' },
      openedAt: '09:05',
      opener: { name: 'Ada' },
      onOpen: vi.fn(),
      ...over,
    });
    const text = (testID: string) => screen.getByTestId(testID).textContent;

    describe('CASHIER-FIGURES-BOLD', () => {
      it('F1: Your sales today uses bold tabular figures', () => {
        show({ salesToday: { amountMinor: 1200, currency: 'EUR' } });
        const classes = renderedClasses(screen.getByText(formatMoney({ amount: 1200, currency: 'EUR' })!));
        expect(classes).toEqual(expect.arrayContaining(['font-bold', 'text-xl', 'tabular-nums']));
        expect(classes).not.toContain('font-semibold');
      });

      it('F2: the drawer amount uses bold tabular figures', () => {
        show({ drawer: openDrawer() });
        const classes = renderedClasses(screen.getByTestId('cashier-sheet-drawer-figure'));
        expect(classes).toEqual(expect.arrayContaining(['font-bold', 'text-xl', 'tabular-nums']));
        expect(classes).not.toContain('font-semibold');
      });
    });

    it("T-glyph: the door's disc draws v2's cash-register glyph", () => {
      show({ drawer: openDrawer() });
      const svg = screen.getByTestId('cashier-sheet-drawer').querySelector('svg');
      expect(svg).not.toBeNull();
      expect(svg?.querySelector('rect')).toBeNull();
      expect(svg?.querySelector('path')?.getAttribute('d')?.startsWith('M21 15h-2.5')).toBe(true);
    });

    it('T1: is not drawn without drawer', () => {
      show();
      expect(screen.queryByTestId('cashier-sheet-drawer')).toBeNull();
    });

    it('T2: open with cash shows the label, the formatted figure, the opener line and the verbs', () => {
      show({ drawer: openDrawer() });
      expect(text('cashier-sheet-drawer')).toContain('In the drawer');
      expect(text('cashier-sheet-drawer-figure')).toBe(formatMoney({ amount: 12345, currency: 'USD' }));
      expect(text('cashier-sheet-drawer-opener')).toBe('opened 09:05 by');
      expect(text('cashier-sheet-drawer-verbs')).toBe('Pay in · Pay out · Close register');
    });

    it('CN3: the drawer label uses small muted text', () => {
      show({ drawer: openDrawer() });
      const label = within(screen.getByTestId('cashier-sheet-drawer')).getByText('In the drawer');
      const classes = label.getAttribute('data-class')?.split(/\s+/);
      expect(classes).toContain('text-sm');
      expect(classes).toContain('text-muted-foreground');
      expect(classes).not.toContain('font-medium');
    });

    it('T3: registerName leads the opener line', () => {
      show({ drawer: openDrawer({ registerName: 'Front' }) });
      expect(text('cashier-sheet-drawer-opener')).toBe('Front · opened 09:05 by');
    });

    it('C4: without an opener the line has no "by" and no avatar', () => {
      // The avatar is the opener text's next sibling (see T2's drawer); check that first with an opener.
      show({ drawer: openDrawer() });
      expect(screen.getByTestId('cashier-sheet-drawer-opener').nextElementSibling).not.toBeNull();
      cleanup();
      show({ drawer: openDrawer({ opener: undefined }) });
      const opener = screen.getByTestId('cashier-sheet-drawer-opener');
      expect(opener.textContent).toBe('opened 09:05');
      expect(opener.nextElementSibling).toBeNull();
    });

    it('C5: registerName leads the line without an opener', () => {
      show({ drawer: openDrawer({ opener: undefined, registerName: 'Front' }) });
      expect(text('cashier-sheet-drawer-opener')).toBe('Front · opened 09:05');
    });

    it('T4: a blind figure counts sales, singular and plural', () => {
      show({ drawer: openDrawer({ figure: { kind: 'blind', salesCount: 1 } }) });
      expect(text('cashier-sheet-drawer-figure')).toBe('1 sale');
      cleanup();
      show({ drawer: openDrawer({ figure: { kind: 'blind', salesCount: 3 } }) });
      expect(text('cashier-sheet-drawer-figure')).toBe('3 sales');
    });

    it('T5: pending figures show a dash and the after-sync line', () => {
      show({ drawer: openDrawer({ figure: { kind: 'pending' } }) });
      expect(text('cashier-sheet-drawer-figure')).toBe('—');
      expect(text('cashier-sheet-drawer-opener')).toBe('Figures arrive with the next sync.');
    });

    it('T6: counting shows the way back to the count', () => {
      show({ drawer: openDrawer({ state: 'counting', countingSince: '10:30' }) });
      expect(text('cashier-sheet-drawer-verbs')).toBe('Counting since 10:30 · back to the count');
    });

    it('T7: closed shows the last closure, the closed verbs and no opener line', () => {
      show({ drawer: { state: 'closed', lastClosure: 42, onOpen: vi.fn() } });
      expect(text('cashier-sheet-drawer-figure')).toBe('Register closed · last closure 42');
      expect(text('cashier-sheet-drawer-verbs')).toBe('Last closure · Open register');
      expect(screen.queryByTestId('cashier-sheet-drawer-opener')).toBeNull();
      cleanup();
      show({ drawer: { state: 'closed', onOpen: vi.fn() } });
      expect(text('cashier-sheet-drawer-figure')).toBe('Register closed · last closure —');
    });

    it('T8: pressing calls onOpen once and not onOpenChange; disabled calls nothing', () => {
      const onOpen = vi.fn();
      const { onOpenChange } = show({ drawer: openDrawer({ onOpen }) });
      fireEvent.click(screen.getByTestId('cashier-sheet-drawer'));
      expect(onOpen).toHaveBeenCalledTimes(1);
      expect(onOpenChange).not.toHaveBeenCalled();
      cleanup();
      const blocked = vi.fn();
      show({ drawer: openDrawer({ onOpen: blocked, disabled: true }) });
      fireEvent.click(screen.getByTestId('cashier-sheet-drawer'));
      expect(blocked).not.toHaveBeenCalled();
    });

    it("T9: the opener's avatar is on the primary disc", () => {
      show({ drawer: openDrawer({ opener: { name: 'Ada Byron' } }) });
      expect(renderedClassName(screen.getByText('AB'))!.split(/\s+/)).toContain('text-primary-foreground');
    });

    it("T10: the opener's avatar stays readable (not aria-hidden)", () => {
      show({ drawer: openDrawer() });
      const avatar = screen.getByTestId('cashier-sheet-drawer-opener').nextElementSibling;
      expect(avatar).not.toBeNull();
      expect(avatar!.getAttribute('aria-hidden')).toBeNull();
    });

    it("CW1: the drawer door and both notices run the content's full width, no inset (v2 user-sheet.tsx:216-222, :253, :738-745)", () => {
      show({ drawer: openDrawer(), awaitingStore: 2, paying: true });
      const classes = renderedClasses(screen.getByTestId('cashier-sheet-drawer'));
      expect(classes).toEqual(expect.arrayContaining(['rounded-lg', 'border', 'border-border']));
      expect(classes.filter(c => /^(m[xlr]|px)-/.test(c))).toEqual([]);

      for (const id of ['cashier-sheet-awaiting-store', 'cashier-sheet-hold']) {
        const tokens = screen.getByTestId(id).getAttribute('data-class')!.split(/\s+/);
        expect(tokens).toContain('mt-2');
        expect(tokens.filter(c => /^m[xlr]-/.test(c))).toEqual([]);
      }
    });
  });

  describe('hand the till to and hold notices', () => {
    const handTo = (over: Partial<CashierSheetHandTo> = {}): CashierSheetHandTo => ({
      cashiers: [
        { id: 'ben', name: 'Ben', openCarts: 2 },
        { id: 'cy', name: 'Cy', openCarts: 1 },
        { id: 'di', name: 'Di' },
      ],
      onHandTo: vi.fn(),
      ...over,
    });

    it('puts Another account… last and calls only the account callback', () => {
      const onAnotherAccount = vi.fn();
      const props = handTo({ cashiers: [{ id: 'ben', name: 'Ben' }], onAnotherAccount });
      const { onOpenChange } = show({ handTo: props });
      const row = screen.getByTestId('cashier-sheet-another-account');
      expect(screen.getByTestId('cashier-sheet-hand-to').lastElementChild).toBe(row);
      expect(row.previousElementSibling).toBe(screen.getByTestId('cashier-sheet-hand-to-ben'));
      expect(row.textContent).toBe('Another account…');
      fireEvent.click(row);
      expect(onAnotherAccount).toHaveBeenCalledTimes(1);
      expect(onAnotherAccount).toHaveBeenCalledWith();
      expect(props.onHandTo).not.toHaveBeenCalled();
      expect(onOpenChange).not.toHaveBeenCalled();
    });

    // v2 cashier.jpg: MenuRow, an 18 px muted plus, regular text, gap-2 px-2.5; the blue band is hover/focus only.
    it('A1: Another account is v2\'s MenuRow', () => {
      show({ handTo: handTo({ onAnotherAccount: vi.fn() }) });
      const row = screen.getByTestId('cashier-sheet-another-account');
      const classes = renderedClasses(row);
      expect(classes).toEqual(expect.arrayContaining(['gap-2', 'px-2.5', 'min-h-11']));
      expect(classes).not.toContain('gap-3');
      expect(classes).not.toContain('px-3');
      expect(classes.filter(name => name.startsWith('bg-'))).toEqual([]);
      expect(renderedClasses(screen.getByText('Another account…'))).not.toContain('font-medium');
      const plus = findFiber(row.querySelector('svg')!, fiber => fiber.type === PlusIcon);
      expect(plus?.memoizedProps?.size).toBe(18);
      expect(plus?.memoizedProps?.className).toBe('text-muted-foreground');
    });

    it('shows just the heading and account row when no other cashier is listed', () => {
      show({ handTo: handTo({ cashiers: [], onAnotherAccount: vi.fn() }) });
      expect(screen.getByTestId('cashier-sheet-hand-to').textContent).toBe('Hand the till toAnother account…');
    });

    it('omits empty hand-over sections and account rows without an account action', () => {
      show({ handTo: handTo({ cashiers: [] }) });
      expect(screen.queryByTestId('cashier-sheet-hand-to')).toBeNull();
      cleanup();
      show({ handTo: handTo() });
      expect(screen.queryByTestId('cashier-sheet-another-account')).toBeNull();
    });

    it.each(['disabled', 'paying', 'counting'] as const)('%s blocks the account row', (hold) => {
      const onAnotherAccount = vi.fn();
      const props = handTo({ onAnotherAccount, disabled: hold === 'disabled', counting: hold === 'counting' });
      const { onOpenChange, onSignOut } = show({ handTo: props, paying: hold === 'paying' });
      const row = screen.getByTestId('cashier-sheet-another-account');
      expect(row.getAttribute('aria-disabled')).toBe('true');
      fireEvent.click(row);
      expect(onAnotherAccount).not.toHaveBeenCalled();
      expect(props.onHandTo).not.toHaveBeenCalled();
      expect(onOpenChange).not.toHaveBeenCalled();
      expect(onSignOut).not.toHaveBeenCalled();
    });

    it('T1: nothing is drawn without handTo, paying or awaitingStore, and awaitingStore 0 draws no notice', () => {
      show();
      expect(screen.queryByTestId('cashier-sheet-hand-to')).toBeNull();
      expect(screen.queryByTestId('cashier-sheet-hold')).toBeNull();
      expect(screen.queryByTestId('cashier-sheet-awaiting-store')).toBeNull();
      cleanup();
      show({ awaitingStore: 0 });
      expect(screen.queryByTestId('cashier-sheet-awaiting-store')).toBeNull();
    });

    it('T2: the awaiting-store notice counts sales, singular and plural', () => {
      show({ awaitingStore: 1 });
      expect(screen.getByText('Awaiting store · 1 sale')).toBeTruthy();
      expect(screen.getByTestId('cashier-sheet-awaiting-store').textContent).toContain('Sent when you are signed in online.');
      cleanup();
      show({ awaitingStore: 3 });
      expect(screen.getByText('Awaiting store · 3 sales')).toBeTruthy();
      expect(screen.getByTestId('cashier-sheet-awaiting-store').textContent).toContain('Sent when you are signed in online.');
    });

    it('T3: paying draws the payment hold', () => {
      show({ paying: true });
      expect(screen.getByTestId('cashier-sheet-hold').textContent).toBe('Finish the payment first');
    });

    it('CN1: the awaiting-store notice has a sale count and a muted base-size description', () => {
      show({ awaitingStore: 2 });
      expect(screen.getByTestId('cashier-sheet-awaiting-store').getAttribute('role')).toBe('status');
      const classes = screen.getByTestId('cashier-sheet-awaiting-store').getAttribute('data-class')?.split(/\s+/);
      expect(classes).toContain('bg-warning-bg');
      expect(classes).toContain('border-warning/45');
      expect(classes).not.toContain('bg-card');
      expect(classes).not.toContain('border-border');
      expect(screen.getByTestId('cashier-sheet-awaiting-store-title').textContent).toBe('Awaiting store · 2 sales');
      const description = screen.getByTestId('cashier-sheet-awaiting-store-description');
      expect(description.textContent).toBe('Sent when you are signed in online.');
      expect(description.getAttribute('data-class')).toContain('text-muted-foreground');
      expect(description.getAttribute('data-class')).not.toMatch(/(?:^|\s)text-sm(?:\s|$)/);
    });

    it('W1: the host description replaces the default awaiting-store sentence', () => {
      show({ awaitingStore: 2, awaitingStoreDescription: 'The till retries when a cashier signs in.' });
      expect(screen.getByTestId('cashier-sheet-awaiting-store-description').textContent).toBe('The till retries when a cashier signs in.');
      expect(document.body.textContent).not.toContain('Sent when you are signed in online.');
    });

    it('W2: an empty or absent awaiting-store description keeps the default sentence', () => {
      for (const props of [{ awaitingStoreDescription: '' }, {}]) {
        show({ awaitingStore: 2, ...props });
        expect(screen.getByTestId('cashier-sheet-awaiting-store-description').textContent).toBe('Sent when you are signed in online.');
        cleanup();
      }
    });

    it('W3: zero sales hides the awaiting-store notice even with a description', () => {
      show({ awaitingStore: 0, awaitingStoreDescription: 'The till retries when a cashier signs in.' });
      expect(screen.queryByTestId('cashier-sheet-awaiting-store')).toBeNull();
    });

    it('CN2: the payment hold uses the info notice', () => {
      show({ paying: true });
      const hold = screen.getByTestId('cashier-sheet-hold');
      expect(hold.getAttribute('role')).toBe('status');
      expect(screen.getByTestId('cashier-sheet-hold-title').textContent).toBe('Finish the payment first');
      expect(hold.getAttribute('data-class')).not.toContain('bg-info/10');
      const classes = hold.getAttribute('data-class')?.split(/\s+/);
      expect(classes).toContain('bg-card');
      expect(classes).toContain('border-border');
      expect(classes).not.toContain('bg-warning-bg');
      expect(classes).not.toContain('border-warning/45');
    });

    it('T4: one row per cashier with its name and open carts, singular and plural', () => {
      show({ handTo: handTo() });
      expect(screen.getByTestId('cashier-sheet-hand-to').textContent).toContain('Hand the till to');
      expect(screen.getByTestId('cashier-sheet-hand-to-ben').textContent).toContain('Ben');
      expect(screen.getByTestId('cashier-sheet-hand-to-cy').textContent).toContain('Cy');
      expect(screen.getByTestId('cashier-sheet-hand-to-di').textContent).toContain('Di');
      expect(screen.getByTestId('cashier-sheet-open-carts-ben').textContent).toBe('2 open carts');
      expect(screen.getByTestId('cashier-sheet-open-carts-cy').textContent).toBe('1 open cart');
      expect(screen.queryByTestId('cashier-sheet-open-carts-di')).toBeNull();
    });

    it("T5: pressing Ben's row calls onHandTo('ben') once and neither onOpenChange nor onSignOut", () => {
      const onHandTo = vi.fn();
      const { onOpenChange, onSignOut } = show({ handTo: handTo({ onHandTo }) });
      fireEvent.click(screen.getByTestId('cashier-sheet-hand-to-ben'));
      expect(onHandTo).toHaveBeenCalledTimes(1);
      expect(onHandTo).toHaveBeenCalledWith('ben');
      expect(onOpenChange).not.toHaveBeenCalled();
      expect(onSignOut).not.toHaveBeenCalled();
    });

    it('T6: disabled, paying and counting each block the rows', () => {
      const cases: Partial<CashierSheetProps>[] = [
        { handTo: handTo({ disabled: true }) },
        { handTo: handTo(), paying: true },
        { handTo: handTo({ counting: true }) },
      ];
      for (const props of cases) {
        show(props);
        fireEvent.click(screen.getByTestId('cashier-sheet-hand-to-ben'));
        expect(props.handTo!.onHandTo).not.toHaveBeenCalled();
        cleanup();
      }
    });

    it('T7: counting shows the count hold, unless paying, which shows the payment hold instead', () => {
      show({ handTo: handTo({ counting: true }) });
      expect(screen.getByTestId('cashier-sheet-count-hold').textContent).toBe('Finish or abandon the count first');
      cleanup();
      show({ handTo: handTo({ counting: true }), paying: true });
      expect(screen.queryByText('Finish or abandon the count first')).toBeNull();
      expect(screen.getByText('Finish the payment first')).toBeTruthy();
    });

    it('T8: an empty cashier list draws no section', () => {
      show({ handTo: handTo({ cashiers: [] }) });
      expect(screen.queryByTestId('cashier-sheet-hand-to')).toBeNull();
    });

    it("T9: a hand-to row's avatar is v2's 36 px primary disc, hidden from screen readers", () => {
      show({ handTo: handTo({ cashiers: [{ id: 'ana', name: 'Ana Ruiz' }] }) });
      const avatar = screen.getByTestId('cashier-sheet-hand-to-ana-avatar');
      const classes = renderedClassName(avatar)!.split(/\s+/);
      expect(classes).toContain('h-9');
      expect(classes).toContain('w-9');
      expect(classes).not.toContain('h-10');
      expect(avatar.getAttribute('aria-hidden')).toBe('true');
      expect(renderedClassName(screen.getByText('AR'))!.split(/\s+/)).toContain('text-primary-foreground');
    });

    // v2 user-sheet.tsx CashierRow renders MenuRow: min-h-row flex-row items-center gap-2 px-2.5 py-1.5, a text-base regular label.
    it("H1: hand-to rows are v2's MenuRow", () => {
      show({ handTo: handTo() });
      const row = screen.getByTestId('cashier-sheet-hand-to-ben');
      const classes = String(findFiber(row, fiber => typeof fiber.type !== 'string' && fiber.memoizedProps?.testID === 'cashier-sheet-hand-to-ben')?.memoizedProps?.className).split(/\s+/);
      expect(classes).toEqual(expect.arrayContaining(['gap-2', 'px-2.5', 'py-1.5', 'min-h-11']));
      for (const old of ['gap-3', 'px-3', 'py-2.5']) expect(classes).not.toContain(old);
      const name = renderedClasses(screen.getByText('Ben'));
      expect(name).toContain('text-base');
      expect(name).not.toContain('font-medium');
      expect(screen.getByTestId('cashier-sheet-open-carts-ben').textContent).toBe('2 open carts');
    });

    it('T10: a hand-to row is a button named by the cashier', () => {
      show({ handTo: handTo({ cashiers: [{ id: 'ana', name: 'Ana Ruiz' }] }) });
      expect(screen.getByRole('button', { name: /Ana Ruiz/ })).toBe(screen.getByTestId('cashier-sheet-hand-to-ana'));
    });
  });

  describe('store and register rows', () => {
    it('Place row C1: a phone stacks the label, held reason, wrapping name and left-aligned Switch', () => {
      const name = 'Main Street Market and Bakery';
      const heldReason = 'Needs the store to switch';
      show({ store: { name, heldReason, onSwitch: vi.fn() } });
      const row = screen.getByTestId('cashier-sheet-store');
      const label = within(row).getByText('Store');
      const stack = label.parentElement!;
      expect(renderedClasses(stack)).toContain('flex-col');
      expect(renderedClasses(stack)).toContain('gap-1');
      expect(Array.from(stack.children, child => child.textContent)).toEqual(['Store', heldReason, name, 'Switch']);
      expect(renderedClasses(label)).not.toContain('w-32');
      const value = within(row).getByText(name);
      expect(renderedClasses(value)).not.toContain('flex-1');
      expect(renderedProp(value, 'numberOfLines')).toBeUndefined();
      expect(renderedClasses(screen.getByTestId('cashier-sheet-store-switch'))).toEqual(expect.arrayContaining(['self-start', 'px-0']));
    });

    it.each([
      { paying: false, heldReason: undefined },
      { paying: true, heldReason: 'Finish the sale first' },
    ])('Place row C2: a phone stacks the register without a held line when paying is $paying', ({ paying, heldReason }) => {
      show({ register: { name: 'Till 2', onSwitch: vi.fn(), heldReason }, paying });
      const row = screen.getByTestId('cashier-sheet-register');
      const stack = within(row).getByText('Register').parentElement!;
      expect(renderedClasses(stack)).toContain('flex-col');
      expect(Array.from(stack.children, child => child.textContent)).toEqual(['Register', 'Till 2', 'Switch']);
      expect(screen.queryByTestId('cashier-sheet-register-held')).toBeNull();
    });

    it('Place row C3: a phone stacks only the label and name without onSwitch', () => {
      show({ store: { name: 'Main St', heldReason: 'Needs the store to switch' } });
      const row = screen.getByTestId('cashier-sheet-store');
      const stack = within(row).getByText('Store').parentElement!;
      expect(renderedClasses(stack)).toContain('flex-col');
      expect(Array.from(stack.children, child => child.textContent)).toEqual(['Store', 'Main St']);
      expect(row.textContent).toBe('StoreMain St');
    });

    it('Place row C4: a wide window keeps the held reason below the label, name and Switch line', () => {
      vi.mocked(useWindowDimensions).mockReturnValue({ width: 1280, height: 800, scale: 1, fontScale: 1 });
      vi.stubGlobal('innerHeight', 800);
      try {
        show({ store: { name: 'Main St', heldReason: 'Needs the store to switch', onSwitch: vi.fn() } });
        const row = screen.getByTestId('cashier-sheet-store');
        const label = within(row).getByText('Store');
        const line = label.parentElement!;
        expect(renderedClasses(label)).toContain('w-32');
        expect(renderedClasses(line)).toContain('flex-row');
        expect(Array.from(line.children, child => child.textContent)).toEqual(['Store', 'Main St', 'Switch']);
        expect(renderedProp(within(row).getByText('Main St'), 'numberOfLines')).toBe(1);
        expect(line.nextElementSibling).toBe(screen.getByTestId('cashier-sheet-store-held'));
      } finally {
        vi.mocked(useWindowDimensions).mockReset();
        vi.unstubAllGlobals();
      }
    });

    it('T1: nothing is drawn without store and register', () => {
      show();
      expect(screen.queryByTestId('cashier-sheet-places')).toBeNull();
    });

    it('T2: store with a name only draws the row without Switch, and no register row', () => {
      show({ store: { name: 'Main St' } });
      const row = screen.getByTestId('cashier-sheet-store');
      expect(row.textContent).toContain('Store');
      expect(row.textContent).toContain('Main St');
      expect(screen.queryByTestId('cashier-sheet-store-switch')).toBeNull();
      expect(screen.queryByTestId('cashier-sheet-register')).toBeNull();
    });

    it('T3: pressing the store Switch calls onSwitch once and neither onOpenChange nor onSignOut', () => {
      const onSwitch = vi.fn();
      const { onOpenChange, onSignOut } = show({ store: { name: 'Main St', onSwitch } });
      const button = screen.getByTestId('cashier-sheet-store-switch');
      expect(button.textContent).toBe('Switch');
      fireEvent.click(button);
      expect(onSwitch).toHaveBeenCalledTimes(1);
      expect(onOpenChange).not.toHaveBeenCalled();
      expect(onSignOut).not.toHaveBeenCalled();
    });

    it('T4: the register row shows its name and its Switch calls onSwitch once', () => {
      const onSwitch = vi.fn();
      show({ register: { name: 'Till 2', onSwitch } });
      const row = screen.getByTestId('cashier-sheet-register');
      expect(row.textContent).toContain('Register');
      expect(row.textContent).toContain('Till 2');
      fireEvent.click(screen.getByTestId('cashier-sheet-register-switch'));
      expect(onSwitch).toHaveBeenCalledTimes(1);
    });

    it('T5: disabled, paying and heldReason each hold Switch', () => {
      const cases: { store: CashierSheetPlace; paying?: boolean }[] = [
        { store: { name: 'Main St', onSwitch: vi.fn(), disabled: true } },
        { store: { name: 'Main St', onSwitch: vi.fn() }, paying: true },
        { store: { name: 'Main St', onSwitch: vi.fn(), heldReason: 'Needs the store to switch' } },
      ];
      for (const props of cases) {
        show(props);
        fireEvent.click(screen.getByTestId('cashier-sheet-store-switch'));
        expect(props.store.onSwitch).not.toHaveBeenCalled();
        cleanup();
      }
    });

    it('T6: heldReason draws the held line, unless paying, which shows the payment hold instead', () => {
      const store = { name: 'Main St', onSwitch: vi.fn(), heldReason: 'Needs the store to switch' };
      show({ store });
      expect(screen.getByTestId('cashier-sheet-store-held').textContent).toBe('Needs the store to switch');
      cleanup();
      show({ store, paying: true });
      expect(screen.queryByTestId('cashier-sheet-store-held')).toBeNull();
      expect(screen.getByText('Finish the payment first')).toBeTruthy();
    });

    it('T7: the store row comes before the register row', () => {
      show({ store: { name: 'Main St' }, register: { name: 'Till 2' } });
      const rows = screen.getAllByTestId(/^cashier-sheet-(store|register)$/);
      expect(rows.map((row) => row.getAttribute('data-testid'))).toEqual(['cashier-sheet-store', 'cashier-sheet-register']);
    });
  });
});
