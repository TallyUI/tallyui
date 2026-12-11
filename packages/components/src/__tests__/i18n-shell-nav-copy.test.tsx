import * as React from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { Text } from 'react-native';
import { afterEach, expect, it, vi } from 'vitest';
import { I18nProvider } from '../i18n';
import { NavDrawer, NavRail, type ShellNavItem } from '../shell';

const dimensions = { width: 1280, height: 800, scale: 1, fontScale: 1 };
vi.mock('react-native', async (importOriginal) => {
  const rn = await importOriginal<typeof import('react-native')>();
  const withClass = (Base: React.ElementType) =>
    React.forwardRef((props: { className?: string }, ref) => <Base ref={ref} {...props} dataSet={{ class: props.className }} />);
  return { ...rn, View: withClass(rn.View), Pressable: withClass(rn.Pressable), Text: withClass(rn.Text), useWindowDimensions: () => dimensions };
});

const items: ShellNavItem[] = [
  { id: 'pos', label: 'POS', icon: <Text>p</Text> },
  { id: 'orders', label: 'Orders', icon: <Text>o</Text>, badge: 3 },
];

const fr = { fr: {
  'shell_nav.close_menu': 'Fermer le menu',
  'shell_nav.menu': 'Menu principal',
  'shell_nav.main': 'Navigation principale',
} };

afterEach(() => cleanup());

it('(F1) translates the open drawer’s dialog, navigation and backdrop names', () => {
  render(
    <I18nProvider locale="fr" resources={fr}>
      <NavDrawer open onOpenChange={vi.fn()} items={items} onNavigate={vi.fn()} />
    </I18nProvider>,
  );
  expect(screen.getByRole('dialog', { name: 'Menu principal' })).toBeDefined();
  expect(screen.getByRole('navigation', { name: 'Navigation principale' })).toBeDefined();
  expect(screen.getByTestId('nav-drawer-backdrop').getAttribute('aria-label')).toBe('Fermer le menu');
  for (const label of ['Close menu', 'Menu', 'Main']) {
    expect(screen.queryByLabelText(label)).toBeNull();
  }
});

it('(F2) translates the rail’s navigation name', () => {
  render(
    <I18nProvider locale="fr" resources={fr}>
      <NavRail items={items} onNavigate={vi.fn()} />
    </I18nProvider>,
  );
  expect(screen.getByRole('navigation', { name: 'Navigation principale' })).toBeDefined();
});

it('(E1) keeps the English drawer and rail names without a provider', () => {
  const { rerender } = render(<NavDrawer open onOpenChange={vi.fn()} items={items} onNavigate={vi.fn()} />);
  expect(screen.getByRole('dialog', { name: 'Menu' })).toBeDefined();
  expect(screen.getByRole('navigation', { name: 'Main' })).toBeDefined();
  expect(screen.getByTestId('nav-drawer-backdrop').getAttribute('aria-label')).toBe('Close menu');

  rerender(<NavRail items={items} onNavigate={vi.fn()} />);
  expect(screen.getByRole('navigation', { name: 'Main' })).toBeDefined();
});
