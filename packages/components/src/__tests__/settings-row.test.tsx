import * as React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { Text } from 'react-native';
import { SettingsFlatContext } from '../settings/flat-context';
import { SettingsRow } from '../settings/settings-row';

vi.mock('react-native', async (importOriginal) => {
  const rn = await importOriginal<typeof import('react-native')>();
  const withClass = (Base: React.ElementType) =>
    React.forwardRef((props: { className?: string }, ref) => <Base ref={ref} {...props} dataSet={{ class: props.className }} />);
  return { ...rn, View: withClass(rn.View), Text: withClass(rn.Text) };
});

describe('SettingsRow', () => {
  it('(M7) an omitted or empty labelMark adds no box and leaves the markup unchanged', () => {
    const { container, rerender } = render(<SettingsRow label="Language" description="Select language" />);
    const label = screen.getByText('Language');
    expect(label.parentElement?.children).toHaveLength(2);
    expect(label.nextElementSibling).toBe(screen.getByText('Select language'));
    const original = container.innerHTML;
    for (const labelMark of [null, false, '']) {
      rerender(<SettingsRow label="Language" description="Select language" labelMark={labelMark} />);
      expect(container.innerHTML).toBe(original);
    }
  });

  it('renders label', () => {
    render(<SettingsRow label="Language" />);
    expect(screen.getByText('Language')).toBeDefined();
  });

  it('renders description when provided', () => {
    render(<SettingsRow label="Language" description="Select your preferred language" />);
    expect(screen.getByText('Select your preferred language')).toBeDefined();
  });

  it('renders action slot', () => {
    render(<SettingsRow label="Dark Mode" action={<Text>Toggle</Text>} />);
    expect(screen.getByText('Toggle')).toBeDefined();
  });

  it('(SR1) labelClassName and descriptionClassName win over the defaults', () => {
    render(<SettingsRow label="Language" description="Select language" labelClassName="text-base font-semibold" descriptionClassName="text-sm" />);
    const label = screen.getByText('Language').getAttribute('data-class')?.split(' ');
    const description = screen.getByText('Select language').getAttribute('data-class')?.split(' ');
    expect(label).toContain('text-base');
    expect(label).toContain('font-semibold');
    expect(label).not.toContain('text-sm');
    expect(label).not.toContain('font-medium');
    expect(description).toContain('text-sm');
    expect(description).not.toContain('text-xs');
  });

  it('(SR2) without them, the default classes stand', () => {
    render(<SettingsRow label="Language" description="Select language" />);
    expect(screen.getByText('Language').getAttribute('data-class')).toBe('text-sm font-medium text-foreground');
    expect(screen.getByText('Select language').getAttribute('data-class')).toBe('text-xs text-muted-foreground');
  });

  it('(SR3) a falsy action draws nothing', () => {
    const { container } = render(<SettingsRow label="Language" action={0} />);
    expect(container.textContent).toBe('Language');
  });

  it('(SR4) an empty description logs no text-node error', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      render(<SettingsRow label="Language" description="" />);
      expect(error).not.toHaveBeenCalled();
    } finally {
      error.mockRestore();
    }
  });

  it('(SR5) flat rows use a 44 px minimum height and other rows keep their padding', () => {
    const row = <SettingsRow label="Language" testID="row" />;
    const { rerender } = render(<SettingsFlatContext.Provider value={true}>{row}</SettingsFlatContext.Provider>);
    const flat = screen.getByTestId('row').getAttribute('data-class')?.split(' ');
    expect(flat).toContain('min-h-11');
    expect(flat).toContain('py-1');
    expect(flat).not.toContain('py-3');
    rerender(row);
    const defaults = screen.getByTestId('row').getAttribute('data-class')?.split(' ');
    expect(defaults).toContain('px-4');
    expect(defaults).toContain('py-3');
    expect(defaults).not.toContain('min-h-11');
    expect(defaults).not.toContain('py-1');
  });

  it('(SR6) a host side padding wins over the default', () => {
    render(<SettingsRow label="Language" testID="row" className="px-2" />);
    const tokens = screen.getByTestId('row').getAttribute('data-class')?.split(' ');
    expect(tokens).toContain('px-2');
    expect(tokens).not.toContain('px-4');
  });

  it('(SR7) labelColumnClassName wins over the label column defaults', () => {
    render(<SettingsRow label="Language" labelColumnClassName="w-40 flex-none" />);
    const tokens = screen.getByText('Language').parentElement?.getAttribute('data-class')?.split(' ');
    expect(tokens).toEqual(expect.arrayContaining(['w-40', 'flex-none', 'gap-0.5']));
    expect(tokens).not.toContain('flex-1');
  });

  it('(SR8) without it, the label column keeps flex-1 gap-0.5', () => {
    render(<SettingsRow label="Language" />);
    expect(screen.getByText('Language').parentElement?.getAttribute('data-class')).toBe('flex-1 gap-0.5');
  });

  it('(SR9) actionClassName lands on the action wrapper', () => {
    render(<SettingsRow label="Language" actionClassName="lg:flex-1" action={<Text testID="row-action">x</Text>} />);
    expect(screen.getByTestId('row-action').parentElement?.getAttribute('data-class')).toBe('lg:flex-1');
  });

  it('(SR10) without it, the action wrapper has no class', () => {
    render(<SettingsRow label="Language" action={<Text testID="row-action">x</Text>} />);
    expect(screen.getByTestId('row-action').parentElement?.getAttribute('data-class') ?? '').toBe('');
  });
});
