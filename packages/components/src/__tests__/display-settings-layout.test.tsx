import * as React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { DisplaySettings, type DisplaySettingsProps } from '../settings';

// react-native-web atomizes className into hashed classes, so copy it to a data attribute.
vi.mock('react-native', async (importOriginal) => {
  const rn = await importOriginal<typeof import('react-native')>();
  const withClass = (Base: React.ElementType) =>
    React.forwardRef((props: { className?: string }, ref) => <Base ref={ref} {...props} dataSet={{ class: props.className }} />);
  return { ...rn, Pressable: withClass(rn.Pressable), View: withClass(rn.View) };
});

const settings: DisplaySettingsProps['settings'] = { 'ui.theme': 'light', 'ui.scale': 'compact', 'ui.font': 'auto', 'ui.icons': 'auto' };
const display = <DisplaySettings settings={settings} setSetting={vi.fn<DisplaySettingsProps['setSetting']>()} />;

afterEach(cleanup);

it('keeps each section in its own card by default', () => {
  render(display);
  for (const id of ['theme', 'scale', 'fonts', 'icons']) {
    expect(screen.getByTestId(`display-settings-${id}`).getAttribute('data-class')?.split(' ')).not.toContain('border-t');
  }
  expect(screen.getByRole('radiogroup', { name: 'Theme' }).getAttribute('data-class')?.split(' ')).toContain('p-3');
  expect(screen.getByTestId('settings-scale-box').getAttribute('data-class')?.split(' ')).toContain('p-3');
  for (const id of ['fonts', 'icons']) {
    expect(screen.getByTestId(`settings-${id}-auto-row`).getAttribute('data-class')?.split(' ')).toContain('px-4');
  }
});

it("flat draws v2's ruled sections with no side padding", () => {
  render(<DisplaySettings settings={settings} setSetting={vi.fn<DisplaySettingsProps['setSetting']>()} variant="flat" />);
  expect(screen.getByTestId('display-settings-theme').getAttribute('data-class')?.split(' ')).not.toContain('border-t');
  for (const id of ['scale', 'fonts', 'icons']) {
    const classes = screen.getByTestId(`display-settings-${id}`).getAttribute('data-class')?.split(' ');
    expect(classes).toContain('border-t');
    expect(classes).toContain('border-border');
  }
  for (const control of [screen.getByRole('radiogroup', { name: 'Theme' }), screen.getByTestId('settings-scale-box')]) {
    const classes = control.getAttribute('data-class')?.split(' ');
    expect(classes).toContain('py-3');
    expect(classes).not.toContain('p-3');
  }
  const rows = screen.getAllByTestId(/^settings-(fonts|icons)-.+-row$/);
  expect(rows).toHaveLength(10);
  for (const row of rows) {
    expect(row.getAttribute('data-class')?.split(' ')).not.toContain('px-4');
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
