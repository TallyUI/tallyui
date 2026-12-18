import * as React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { BarcodeScanningSettings } from '../settings/barcode-scanning-settings';

vi.mock('react-native', async (importOriginal) => {
  const rn = await importOriginal<typeof import('react-native')>();
  const withClass = (Base: React.ElementType) =>
    React.forwardRef((props: { className?: string }, ref) => <Base ref={ref} {...props} dataSet={{ class: props.className }} />);
  return { ...rn, View: withClass(rn.View), Text: withClass(rn.Text) };
});

const values = { threshold: 24, minChars: 8, prefix: '', suffix: '' };

describe('BarcodeScanningSettings row layout', () => {
  it('(BR1) each Scanning label is regular weight in a fixed lg column', () => {
    render(<BarcodeScanningSettings values={values} onChange={vi.fn()} />);
    for (const label of ['Barcode Average Time Input Threshold (ms)', 'Barcode Minimum Length',
      'Barcode Scanner Prefix', 'Barcode Scanner Suffix']) {
      const element = screen.getByText(label);
      const tokens = element.getAttribute('data-class')?.split(' ');
      expect(tokens).toContain('font-normal');
      expect(tokens).not.toContain('font-medium');
      const column = element.parentElement?.getAttribute('data-class')?.split(' ');
      expect(column).toEqual(expect.arrayContaining(['flex-1', 'lg:w-72', 'lg:flex-none']));
      expect(column).not.toContain('md:w-72');
      expect(column).not.toContain('md:flex-none');
    }
  });

  it('(BR2) each Scanning field is w-28 on a phone and lg:w-80 wide', () => {
    render(<BarcodeScanningSettings values={values} onChange={vi.fn()} />);
    for (const id of ['threshold', 'min-chars', 'prefix', 'suffix']) {
      const root = screen.getByTestId(`settings-barcode-${id}`).parentElement?.closest('[data-class~="h-11"]');
      const tokens = root?.getAttribute('data-class')?.split(' ');
      expect(tokens).toEqual(expect.arrayContaining(['h-11', 'w-28', 'lg:w-80']));
      expect(tokens).not.toContain('md:w-80');
    }
  });

  it('(BR3) the Sound row keeps the SettingsRow defaults', () => {
    render(<BarcodeScanningSettings values={values} onChange={vi.fn()} sound={{
      values: { enabled: false, theme: 'classic', volume: 0.15, success: true, failure: true },
      onChange: vi.fn(), onTest: vi.fn(),
    }} />);
    const label = screen.getByText('Play a sound on scan');
    expect(label.getAttribute('data-class')?.split(' ')).toContain('font-medium');
    expect(label.parentElement?.getAttribute('data-class')?.split(' ')).not.toContain('lg:w-72');
  });
});
