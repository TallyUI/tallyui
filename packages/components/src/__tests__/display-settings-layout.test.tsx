import * as React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { DisplaySettings, type DisplaySettingsProps } from '../settings';

// react-native-web atomizes className into hashed classes, so copy it to a data attribute.
vi.mock('react-native', async (importOriginal) => {
  const rn = await importOriginal<typeof import('react-native')>();
  const withClass = (Base: React.ElementType) =>
    React.forwardRef((props: { className?: string }, ref) => <Base ref={ref} {...props} dataSet={{ class: props.className }} />);
  return { ...rn, Pressable: withClass(rn.Pressable), View: withClass(rn.View), Text: withClass(rn.Text) };
});

const settings: DisplaySettingsProps['settings'] = { 'ui.theme': 'light', 'ui.scale': 'compact', 'ui.font': 'auto', 'ui.icons': 'auto' };
const display = <DisplaySettings settings={settings} setSetting={vi.fn<DisplaySettingsProps['setSetting']>()} />;

afterEach(cleanup);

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
  expect(light).toContain('bg-selected');
  for (const id of ['system', 'dark']) {
    const classes = screen.getByTestId(`settings-theme-${id}`).getAttribute('data-class')?.split(' ');
    expect(classes).toContain('border-border');
    expect(classes).not.toContain('border-primary');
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

it('lays the theme cards out in one row', () => {
  render(display);
  expect(screen.getByRole('radiogroup', { name: 'Theme' }).getAttribute('data-class')?.split(' ')).toContain('flex-row');
});
