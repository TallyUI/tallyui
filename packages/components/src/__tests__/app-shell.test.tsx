import * as React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { Text } from 'react-native';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { useRegisterSession } from '@tallyui/pos';
import { AppShell, type ShellNavItem } from '../shell';
import { ShortcutProvider, useShortcut } from '../shell/shortcuts';
import { RegisterBar } from '../register/register-bar';
import { PlusIcon } from '../ui';

const innerHeight = window.innerHeight;
function setInnerHeight(value: number) {
  Object.defineProperty(window, 'innerHeight', { configurable: true, writable: true, value });
}

const dimensions = { width: 1280, height: 800, scale: 1, fontScale: 1 };
// react-native-web atomizes className into hashed classes, so copy it to a data attribute.
vi.mock('react-native', async (importOriginal) => {
  const rn = await importOriginal<typeof import('react-native')>();
  const withClass = (Base: React.ElementType) =>
    React.forwardRef((props: { className?: string }, ref) => <Base ref={ref} {...props} dataSet={{ class: props.className }} />);
  return { ...rn, View: withClass(rn.View), Pressable: withClass(rn.Pressable), Text: withClass(rn.Text), useWindowDimensions: () => dimensions };
});

const items: ShellNavItem[] = [
  { id: 'pos', label: 'POS', icon: <Text>p</Text> },
  { id: 'orders', label: 'Orders', icon: <Text>o</Text>, badge: 3 },
  { id: 'settings', label: 'Settings', icon: <Text>s</Text>, group: 'bottom' },
];

const register = { session: null, overdue: false, enabled: false, lastClosure: null } as unknown as ReturnType<
  typeof useRegisterSession
>;

function Shell({
  onNavigate = vi.fn(),
  navItems = items,
  navFooter,
}: {
  onNavigate?: (id: string) => void;
  navItems?: ShellNavItem[];
  navFooter?: React.ReactNode;
}) {
  return (
    <AppShell
      navItems={navItems}
      navFooter={navFooter}
      activeId="pos"
      onNavigate={onNavigate}
      registerBar={<RegisterBar register={register} registerId="r" online multiRegister={false} storeName="Main St" onOpenPanel={vi.fn()} />}
    >
      <Text>Page</Text>
    </AppShell>
  );
}

function Probe({ run }: { run: () => void }) {
  useShortcut('sale.checkout', run);
  return null;
}

beforeEach(() => {
  Object.assign(dimensions, { width: 1280, height: 800 });
  setInnerHeight(800);
});
afterEach(() => cleanup());
afterEach(() => setInnerHeight(innerHeight));

it('shows the rail and no menu at 1280x800', () => {
  render(<Shell />);
  expect(screen.getByTestId('nav-rail').tagName).toBe('NAV');
  expect(screen.queryByTestId('register-bar-menu')).toBeNull();
  expect(screen.getByText('Page')).toBeDefined();
});

it.each([
  [360, 640],
  [1024, 400],
])('shows the menu and no rail at %ix%i', (width, height) => {
  Object.assign(dimensions, { width, height });
  setInnerHeight(height);
  render(<Shell />);
  expect(screen.queryByTestId('nav-rail')).toBeNull();
  expect(screen.getByTestId('register-bar-menu')).toBeDefined();
  expect(screen.queryByTestId('nav-drawer')).toBeNull();
});

it('KB1: an on-screen keyboard (only the visual height shrinks) keeps the rail', () => {
  Object.assign(dimensions, { width: 1024, height: 300 });
  setInnerHeight(768);
  render(<Shell />);
  expect(screen.getByTestId('nav-rail')).toBeDefined();
  expect(screen.queryByTestId('register-bar-menu')).toBeNull();
});

it('KB2: a short layout viewport is a phone even when the visual height is tall', () => {
  Object.assign(dimensions, { width: 1024, height: 800 });
  setInnerHeight(400);
  render(<Shell />);
  expect(screen.queryByTestId('nav-rail')).toBeNull();
  expect(screen.getByTestId('register-bar-menu')).toBeDefined();
});

it('calls onNavigate with the pressed item', () => {
  const onNavigate = vi.fn();
  render(<Shell onNavigate={onNavigate} />);
  fireEvent.click(screen.getByTestId('nav-item-orders'));
  expect(onNavigate).toHaveBeenCalledWith('orders');
});

it('marks only the active item with aria-current', () => {
  render(<Shell />);
  expect(screen.getByTestId('nav-item-pos').getAttribute('aria-current')).toBe('page');
  expect(screen.getByTestId('nav-item-orders').hasAttribute('aria-current')).toBe(false);
  expect(screen.getByTestId('nav-item-orders-badge').textContent).toBe('3');
});

it('opens the drawer from the menu and closes it on Escape', async () => {
  Object.assign(dimensions, { width: 360, height: 640 });
  const onNavigate = vi.fn();
  render(<Shell onNavigate={onNavigate} />);
  fireEvent.click(screen.getByTestId('register-bar-menu'));
  expect(screen.getByTestId('nav-drawer-panel').getAttribute('role')).toBe('dialog');
  expect(screen.getByTestId('nav-drawer').querySelector('nav')).not.toBeNull();
  expect(document.activeElement).toBe(screen.getByTestId('nav-item-pos'));
  act(() => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
  });
  await waitFor(() => expect(screen.queryByTestId('nav-drawer')).toBeNull());
  expect(onNavigate).not.toHaveBeenCalled();
});

it('blocks Alt+P while the drawer is open and runs it again once Escape closes it', async () => {
  Object.assign(dimensions, { width: 360, height: 640 });
  const run = vi.fn();
  const altP = () => fireEvent.keyDown(window, { code: 'KeyP', key: 'p', altKey: true });
  render(<><Shell /><Probe run={run} /></>, { wrapper: ShortcutProvider });
  altP();
  expect(run).toHaveBeenCalledTimes(1);

  fireEvent.click(screen.getByTestId('register-bar-menu'));
  expect(screen.getByTestId('nav-drawer-panel')).toBeDefined();
  altP();
  expect(run).toHaveBeenCalledTimes(1);

  act(() => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
  });
  await waitFor(() => expect(screen.queryByTestId('nav-drawer')).toBeNull());
  altP();
  expect(run).toHaveBeenCalledTimes(2);
});

it('closes the drawer on backdrop press, and navigates and closes on an item press', async () => {
  Object.assign(dimensions, { width: 360, height: 640 });
  const onNavigate = vi.fn();
  render(<Shell onNavigate={onNavigate} />);
  fireEvent.click(screen.getByTestId('register-bar-menu'));
  fireEvent.click(screen.getByTestId('nav-drawer-backdrop'));
  await waitFor(() => expect(screen.queryByTestId('nav-drawer')).toBeNull());
  fireEvent.click(screen.getByTestId('register-bar-menu'));
  fireEvent.click(screen.getByTestId('nav-item-settings'));
  expect(onNavigate).toHaveBeenCalledWith('settings');
  await waitFor(() => expect(screen.queryByTestId('nav-drawer')).toBeNull());
});

// v2 drawer-content/index.tsx: pressing the focused route dispatches closeDrawer, not navigate.
it('closes the drawer without navigating when the active item is pressed', async () => {
  Object.assign(dimensions, { width: 360, height: 640 });
  const onNavigate = vi.fn();
  render(<Shell onNavigate={onNavigate} />);
  fireEvent.click(screen.getByTestId('register-bar-menu'));
  fireEvent.click(screen.getByTestId('nav-item-pos'));
  await waitFor(() => expect(screen.queryByTestId('nav-drawer')).toBeNull());
  expect(onNavigate).not.toHaveBeenCalled();
});

it('does not reopen the drawer after widening past the boundary and back', async () => {
  Object.assign(dimensions, { width: 360, height: 640 });
  const { rerender } = render(<Shell />);
  fireEvent.click(screen.getByTestId('register-bar-menu'));
  expect(screen.getByTestId('nav-drawer')).toBeDefined();
  Object.assign(dimensions, { width: 1280, height: 800 });
  rerender(<Shell />);
  expect(screen.getByTestId('nav-rail')).toBeDefined();
  Object.assign(dimensions, { width: 360, height: 640 });
  rerender(<Shell />);
  await waitFor(() => expect(screen.queryByTestId('nav-drawer')).toBeNull());
});

it('draws no badge for a count of 0 in the rail or the drawer', () => {
  const zero = items.map((item) => (item.id === 'orders' ? { ...item, badge: 0 } : item));
  const { rerender } = render(<Shell navItems={zero} />);
  expect(screen.getByTestId('nav-item-orders')).toBeDefined();
  expect(screen.queryByTestId('nav-item-orders-badge')).toBeNull();
  Object.assign(dimensions, { width: 360, height: 640 });
  rerender(<Shell navItems={zero} />);
  fireEvent.click(screen.getByTestId('register-bar-menu'));
  expect(screen.getByTestId('nav-item-orders')).toBeDefined();
  expect(screen.queryByTestId('nav-item-orders-badge')).toBeNull();
});

it('(NB1) a count badge defaults to the destructive tone', () => {
  render(<Shell />);
  const badge = screen.getByTestId('nav-item-orders-badge');
  expect(badge.getAttribute('data-class')).toContain('bg-destructive');
  expect(badge.getAttribute('data-class')).not.toContain('bg-warning');
  expect(badge.firstElementChild?.getAttribute('data-class')).toContain('text-destructive-foreground');
  expect(badge.textContent).toBe('3');
});

it('(NB2) badgeTone warning draws an amber count pill in the rail and the drawer', () => {
  const warning = items.map<ShellNavItem>((item) => (item.id === 'orders' ? { ...item, badgeTone: 'warning' } : item));
  const { rerender } = render(<Shell navItems={warning} />);
  for (const layout of ['rail', 'drawer']) {
    if (layout === 'drawer') {
      Object.assign(dimensions, { width: 360, height: 640 });
      rerender(<Shell navItems={warning} />);
      fireEvent.click(screen.getByTestId('register-bar-menu'));
    }
    const badge = layout === 'drawer'
      ? within(screen.getByTestId('nav-drawer')).getByTestId('nav-item-orders-badge')
      : screen.getByTestId('nav-item-orders-badge');
    expect(badge.getAttribute('data-class')).toContain('bg-warning');
    expect(badge.getAttribute('data-class')).not.toContain('bg-destructive');
    expect(badge.firstElementChild?.getAttribute('data-class')).toContain('text-warning-foreground');
    expect(badge.textContent).toBe('3');
  }
});

it('(NB3) badge true draws a dot with no text in the given tone', () => {
  const dots = items.map<ShellNavItem>((item) => (item.id === 'orders' ? { ...item, badge: true } : item));
  const warning = dots.map<ShellNavItem>((item) => (item.id === 'orders' ? { ...item, badgeTone: 'warning' } : item));
  const { rerender } = render(<Shell navItems={warning} />);
  const badge = screen.getByTestId('nav-item-orders-badge');
  expect(badge.textContent).toBe('');
  expect(badge.firstElementChild).toBeNull();
  const classes = badge.getAttribute('data-class')?.split(' ');
  expect(classes).toEqual(expect.arrayContaining(['h-2', 'w-2', 'bg-warning']));
  expect(classes).not.toContain('h-4');
  expect(classes).not.toContain('min-w-4');
  rerender(<Shell navItems={dots} />);
  expect(screen.getByTestId('nav-item-orders-badge').getAttribute('data-class')).toContain('bg-destructive');
});

it('(NB4) a warning tone with no badge draws nothing', () => {
  const noBadge = items.map<ShellNavItem>((item) => (item.id === 'orders' ? { ...item, badge: undefined, badgeTone: 'warning' } : item));
  render(<Shell navItems={noBadge} />);
  expect(screen.queryByTestId('nav-item-orders-badge')).toBeNull();
});

it('(NB5) badgeLabel joins the accessible name and the rail hint while the badge is shown', () => {
  const warning = items.map<ShellNavItem>((item) => item.id === 'orders'
    ? { ...item, badge: true, badgeTone: 'warning', badgeLabel: 'Not ready to sell' }
    : item);
  const { rerender } = render(<Shell navItems={warning} />);
  expect(screen.getByTestId('nav-item-orders').getAttribute('aria-label')).toBe('Orders, Not ready to sell');
  fireEvent.focus(screen.getByTestId('nav-item-orders'));
  expect(screen.getByTestId('nav-rail-label-orders').textContent).toBe('Orders, Not ready to sell');
  const hidden = warning.map((item) => (item.id === 'orders' ? { ...item, badge: false } : item));
  rerender(<Shell navItems={hidden} />);
  expect(screen.getByTestId('nav-item-orders').getAttribute('aria-label')).toBe('Orders');
  expect(screen.queryByTestId('nav-item-orders-badge')).toBeNull();
});

it('(NB6) a badge without badgeLabel keeps the plain label', () => {
  render(<Shell />);
  expect(screen.getByTestId('nav-item-orders').getAttribute('aria-label')).toBe('Orders');
});

it('keeps Tab inside the open drawer', () => {
  Object.assign(dimensions, { width: 360, height: 640 });
  render(<Shell />);
  fireEvent.click(screen.getByTestId('register-bar-menu'));
  screen.getByTestId('nav-item-settings').focus();
  act(() => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', cancelable: true }));
  });
  expect(document.activeElement).toBe(screen.getByTestId('nav-item-pos'));
});

it('lifts the active rail item onto the rail-selected square and paints the rail on the sidebar wash', () => {
  render(<Shell />);
  const active = screen.getByTestId('nav-item-pos').getAttribute('data-class');
  expect(active).toContain('bg-rail-selected');
  expect(active).not.toContain('bg-primary/10');
  const idle = screen.getByTestId('nav-item-orders').getAttribute('data-class');
  expect(idle).toContain('web:hover:bg-rail-accent');
  expect(idle).not.toContain('bg-rail-selected');
  expect(screen.getByTestId('nav-rail').getAttribute('data-class')).toContain('bg-sidebar');
});

// #1882c: the nav icon arrives as a slot, so on web its svg takes the tint from the context, not the wrapper View.
it('draws the active icon in the rail-selected ink and an idle one in the sidebar ink', () => {
  const svgIcons: ShellNavItem[] = [{ id: 'pos', label: 'POS', icon: <PlusIcon /> }, { id: 'orders', label: 'Orders', icon: <PlusIcon /> }];
  render(<Shell navItems={svgIcons} />);
  const classOf = (id: string) => (screen.getByTestId(`nav-item-${id}`).querySelector('svg')?.getAttribute('class') ?? '').split(/\s+/);
  expect(classOf('pos')).toContain('text-rail-selected-foreground');
  expect(classOf('pos')).not.toContain('text-sidebar-foreground');
  expect(classOf('orders')).toContain('text-sidebar-foreground');
  expect(classOf('orders')).not.toContain('text-rail-selected-foreground');
});

it('paints the drawer panel and its active row like the rail', () => {
  Object.assign(dimensions, { width: 360, height: 640 });
  render(<Shell />);
  fireEvent.click(screen.getByTestId('register-bar-menu'));
  expect(screen.getByTestId('nav-item-pos').getAttribute('data-class')).toContain('bg-rail-selected');
  const label = screen.getByText('POS').getAttribute('data-class');
  expect(label).toContain('text-rail-selected-foreground');
  expect(label).not.toContain('font-semibold');
});

// Gap 1.1b: an app line (its version) at the foot of the rail and of the phone drawer.
it('draws navFooter in the rail after the bottom items on wide windows', () => {
  render(<Shell navFooter={<Text>v1.2.3</Text>} />);
  const footer = screen.getByTestId('nav-rail-footer');
  expect(footer.textContent).toBe('v1.2.3');
  expect(screen.getByTestId('nav-rail').contains(footer)).toBe(true);
  const last = screen.getByTestId('nav-item-settings');
  expect(last.compareDocumentPosition(footer) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

it('draws navFooter in the drawer panel, outside its navigation, on phones', () => {
  Object.assign(dimensions, { width: 360, height: 640 });
  render(<Shell navFooter={<Text>v1.2.3</Text>} />);
  fireEvent.click(screen.getByTestId('register-bar-menu'));
  const footer = screen.getByTestId('nav-drawer-footer');
  expect(footer.textContent).toBe('v1.2.3');
  expect(screen.getByTestId('nav-drawer-panel').contains(footer)).toBe(true);
  const nav = screen.getByTestId('nav-drawer').querySelector('nav');
  expect(nav).not.toBeNull();
  expect(nav?.contains(footer)).toBe(false);
});

it('draws no footer in the rail or the drawer without navFooter', () => {
  const { rerender } = render(<Shell />);
  expect(screen.queryByTestId('nav-rail-footer')).toBeNull();
  Object.assign(dimensions, { width: 360, height: 640 });
  rerender(<Shell />);
  fireEvent.click(screen.getByTestId('register-bar-menu'));
  expect(screen.getByTestId('nav-drawer-panel')).toBeDefined();
  expect(screen.queryByTestId('nav-drawer-footer')).toBeNull();
});
