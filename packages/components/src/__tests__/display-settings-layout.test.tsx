import * as React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, within } from '@testing-library/react';
import { DisplaySettings, type DisplaySettingsProps } from '../settings';

// jsdom's window is 0x0 (a phone); the theme grid tests set a size and afterEach restores it.
const dimensions = { width: 0, height: 0, scale: 1, fontScale: 1 };
// react-native-web atomizes className into hashed classes, so copy it to a data attribute.
vi.mock('react-native', async (importOriginal) => {
  const rn = await importOriginal<typeof import('react-native')>();
  const withClass = (Base: React.ElementType) =>
    React.forwardRef((props: { className?: string }, ref) => <Base ref={ref} {...props} dataSet={{ class: props.className }} />);
  return { ...rn, Pressable: withClass(rn.Pressable), View: withClass(rn.View), Text: withClass(rn.Text), useWindowDimensions: () => dimensions };
});

const settings: DisplaySettingsProps['settings'] = { 'ui.theme': 'light', 'ui.scale': 'compact', 'ui.font': 'auto', 'ui.icons': 'auto' };
const display = <DisplaySettings settings={settings} setSetting={vi.fn<DisplaySettingsProps['setSetting']>()} />;

afterEach(() => {
  cleanup();
  Object.assign(dimensions, { width: 0, height: 0 });
});

const classesOf = (element: Element) => element.getAttribute('data-class')?.split(' ') ?? [];

it('keeps each section in its own card by default', () => {
  render(display);
  const root = classesOf(screen.getByTestId('display-settings-theme').parentElement!);
  expect(root).toContain('gap-6');
  expect(root).not.toContain('gap-4');
  for (const id of ['theme', 'scale', 'fonts', 'icons']) {
    const group = screen.getByTestId(`display-settings-${id}`);
    expect(classesOf(group)).not.toContain('border-t');
    const header = classesOf(group.children[0]!);
    expect(header).toContain('px-4');
    expect(header).toContain('py-2');
    const box = classesOf(group.children[1]!);
    expect(box).toContain('rounded-lg');
    expect(box).toContain('border');
    expect(box).toContain('border-border');
    expect(box).toContain('bg-card');
  }
  expect(screen.getByRole('radiogroup', { name: 'Theme' }).getAttribute('data-class')?.split(' ')).toContain('p-3');
  expect(screen.getByTestId('settings-scale-box').getAttribute('data-class')?.split(' ')).toContain('p-3');
  expect(classesOf(screen.getByRole('radiogroup', { name: 'Theme' }))).not.toContain('pt-5');
  expect(classesOf(screen.getByRole('radiogroup', { name: 'Theme' }))).not.toContain('pt-8');
  expect(classesOf(screen.getByTestId('settings-scale-box'))).not.toContain('pt-5');
  expect(classesOf(screen.getByTestId('settings-scale-box'))).not.toContain('pb-1');
  for (const name of ['Fonts', 'Icons']) {
    expect(classesOf(screen.getByRole('radiogroup', { name }))).not.toContain('pt-2');
  }
  for (const id of ['fonts', 'icons']) {
    expect(screen.getByTestId(`settings-${id}-auto-row`).getAttribute('data-class')?.split(' ')).toContain('px-4');
    expect(classesOf(screen.getByTestId(`settings-${id}-auto-row`))).toContain('py-3');
  }
});

it("flat draws v2's ruled sections with no side padding", () => {
  render(<DisplaySettings settings={settings} setSetting={vi.fn<DisplaySettingsProps['setSetting']>()} variant="flat" />);
  const root = classesOf(screen.getByTestId('display-settings-theme').parentElement!);
  expect(root).toContain('gap-4');
  expect(root).not.toContain('gap-6');
  for (const id of ['theme', 'scale', 'fonts', 'icons']) {
    const group = screen.getByTestId(`display-settings-${id}`);
    const header = classesOf(group.children[0]!);
    expect(header).not.toContain('py-2');
    expect(header).not.toContain('px-4');
    const box = classesOf(group.children[1]!);
    expect(box).not.toContain('rounded-lg');
    expect(box).not.toContain('border');
    expect(box).not.toContain('bg-card');
  }
  expect(screen.getByTestId('display-settings-theme').getAttribute('data-class')?.split(' ')).not.toContain('border-t');
  for (const id of ['scale', 'fonts', 'icons']) {
    const classes = screen.getByTestId(`display-settings-${id}`).getAttribute('data-class')?.split(' ');
    expect(classes).toContain('border-t');
    expect(classes).toContain('border-border');
    expect(classes).toContain('pt-4');
    expect(classes).not.toContain('pt-2');
  }
  const theme = classesOf(screen.getByRole('radiogroup', { name: 'Theme' }));
  expect(theme).toContain('pt-8');
  expect(theme).not.toContain('pt-5');
  expect(theme).not.toContain('pb-3');
  expect(theme).not.toContain('pb-1');
  expect(theme).not.toContain('py-3');
  expect(theme).not.toContain('p-3');
  const scale = classesOf(screen.getByTestId('settings-scale-box'));
  expect(scale).toContain('pt-5');
  expect(scale).toContain('pb-1');
  expect(scale).not.toContain('pb-3');
  expect(scale).not.toContain('py-3');
  expect(scale).not.toContain('p-3');
  for (const name of ['Fonts', 'Icons']) {
    expect(classesOf(screen.getByRole('radiogroup', { name }))).toContain('pt-2');
  }
  const rows = screen.getAllByTestId(/^settings-(fonts|icons)-.+-row$/);
  expect(rows).toHaveLength(10);
  for (const row of rows) {
    expect(row.getAttribute('data-class')?.split(' ')).not.toContain('px-4');
    expect(classesOf(row)).toContain('py-2');
    expect(classesOf(row)).not.toContain('py-3');
  }
});

it("draws each Fonts and Icons option label in muted ink, as v2's RadioGroupOption Label", () => {
  render(display);
  const rows = screen.getAllByTestId(/^settings-(fonts|icons)-[a-z0-9]+-row$/);
  expect(rows.length).toBeGreaterThanOrEqual(6);
  for (const row of rows) {
    const radio = within(row).getByTestId(/^settings-(fonts|icons)-[a-z0-9]+$/);
    const label = document.getElementById(radio.getAttribute('aria-labelledby')!);
    const tokens = classesOf(label!);
    expect(tokens).toContain('text-muted-foreground');
    expect(tokens).toContain('font-medium');
    expect(tokens).not.toContain('text-foreground');
  }
});

it('outlines only the selected theme card', () => {
  render(display);
  const light = screen.getByTestId('settings-theme-light').getAttribute('data-class')?.split(' ');
  expect(light).toContain('border-primary');
  expect(light).toContain('bg-muted');
  expect(light).not.toContain('bg-selected');
  for (const id of ['system', 'dark']) {
    const classes = screen.getByTestId(`settings-theme-${id}`).getAttribute('data-class')?.split(' ');
    expect(classes).toContain('border-border');
    expect(classes).not.toContain('border-primary');
    expect(classes).not.toContain('bg-muted');
  }
});

it('THEME-TILE-TITLE-INK: uses base-size medium titles and small muted descriptions on every theme tile', () => {
  render(display);
  for (const id of ['system', 'light', 'dark']) {
    const [title, description] = within(screen.getByTestId(`settings-theme-${id}`)).getAllByText(/.+/).map(classesOf);
    expect(title).toContain('text-base');
    expect(title).toContain('font-medium');
    expect(title).not.toContain('text-sm');
    expect(title).not.toContain('font-semibold');
    expect(description).toContain('text-xs');
    expect(description).toContain('text-muted-foreground');
  }
});

it('joins the scale steps into one control', () => {
  render(display);
  const scale = screen.getByRole('group', { name: 'Scale' }).getAttribute('data-class')?.split(' ');
  expect(scale).toContain('rounded-lg');
  expect(scale).toContain('border');
  expect(scale).not.toContain('flex-wrap');
  expect(scale).toContain('max-w-full');
  for (const id of ['auto', 'compact', 'regular', 'spacious']) {
    const item = screen.getByTestId(`settings-scale-${id}`).getAttribute('data-class')?.split(' ');
    expect(item).toContain('min-w-0');
    expect(item).toEqual(expect.arrayContaining(['flex-auto', 'px-2', 'sm:flex-1', 'sm:px-3']));
    expect(item).not.toContain('px-3');
    expect(item).not.toContain('flex-1');
    expect(item).not.toContain('min-w-20');
  }
  const auto = screen.getByTestId('settings-scale-auto').getAttribute('data-class')?.split(' ');
  expect(auto).not.toContain('bg-selected');
  expect(auto).not.toContain('border-l');
  expect(screen.getByTestId('settings-scale-compact').getAttribute('data-class')?.split(' ')).toContain('bg-selected');
  for (const id of ['compact', 'regular', 'spacious']) {
    expect(screen.getByTestId(`settings-scale-${id}`).getAttribute('data-class')?.split(' ')).toContain('border-l');
  }
});

// The theme cards in each row, in order, and the row's cell count (empty cells pad a short last row).
const themeRow = (index: number) => {
  const row = screen.getByTestId(`settings-theme-row-${index}`);
  const cards = within(row).queryAllByTestId(/^settings-theme-(system|light|dark)$/).map((card) => card.getAttribute('data-testid'));
  return { cards, cells: row.children.length };
};

it("lays the theme cards in v2's five-column tile grid on a wide window", () => {
  Object.assign(dimensions, { width: 1280, height: 800 });
  render(display);
  expect(themeRow(0)).toEqual({ cards: ['settings-theme-system', 'settings-theme-light', 'settings-theme-dark'], cells: 5 });
  expect(screen.queryByTestId('settings-theme-row-1')).toBeNull();
  const root = classesOf(screen.getByRole('radiogroup', { name: 'Theme' }));
  expect(root).not.toContain('flex-row');
  expect(root).toContain('w-full');
  expect(root).toContain('gap-2');
  for (const id of ['system', 'light', 'dark']) {
    expect(classesOf(screen.getByTestId(`settings-theme-${id}`).parentElement!)).toEqual(['min-w-0', 'flex-1']);
  }
});

it('splits the theme cards into two columns on a 360 px phone', () => {
  Object.assign(dimensions, { width: 360, height: 740 });
  render(display);
  expect(themeRow(0)).toEqual({ cards: ['settings-theme-system', 'settings-theme-light'], cells: 2 });
  expect(themeRow(1)).toEqual({ cards: ['settings-theme-dark'], cells: 2 });
  expect(classesOf(screen.getByTestId('settings-theme-row-1').children[1]!)).toEqual(['min-w-0', 'flex-1']);
});

it("takes the theme columns from the grid's measured width once it has laid out", () => {
  Object.assign(dimensions, { width: 1280, height: 800 });
  render(display);
  expect(themeRow(0).cells).toBe(5);
  // react-native-web keeps a View's onLayout on its node (useElementLayout); jsdom has no ResizeObserver to call it.
  const grid = screen.getByTestId('settings-theme-grid') as HTMLElement & { __reactLayoutHandler: (event: unknown) => void };
  act(() => grid.__reactLayoutHandler({ nativeEvent: { layout: { width: 264, height: 0, x: 0, y: 0 } } }));
  expect(themeRow(0)).toEqual({ cards: ['settings-theme-system', 'settings-theme-light'], cells: 2 });
  expect(themeRow(1)).toEqual({ cards: ['settings-theme-dark'], cells: 2 });
});

it("runs the sections in v2's order, Appearance, Scale, Icons, Fonts", () => {
  render(display);
  const sections = ['theme', 'scale', 'icons', 'fonts'].map((id) => screen.getByTestId(`display-settings-${id}`));
  for (const [index, section] of sections.slice(1).entries()) {
    expect(sections[index]!.compareDocumentPosition(section) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  }
  expect(within(sections[0]!).getByText('Appearance')).toBeTruthy();
  expect(within(sections[0]!).queryByText('Theme')).toBeNull();
  expect(sections[0]!.contains(screen.getByRole('radiogroup', { name: 'Theme' }))).toBe(true);
});
