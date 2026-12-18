import * as React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { BarcodeScanningSettings } from '../settings/barcode-scanning-settings';

vi.mock('react-native', async (importOriginal) => {
  const rn = await importOriginal<typeof import('react-native')>();
  const withClass = (Base: React.ElementType) =>
    React.forwardRef((props: { className?: string }, ref) => <Base ref={ref} {...props} dataSet={{ class: props.className }} />);
  return { ...rn, View: withClass(rn.View), Text: withClass(rn.Text), Pressable: withClass(rn.Pressable) };
});

const values = { threshold: 24, minChars: 8, prefix: '', suffix: '' };
const device = { available: true, connected: false, connectedDeviceKey: null, connect: vi.fn(), disconnect: vi.fn() };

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

  it('(BR3) the Sound switch rows use the fixed label column', () => {
    render(<BarcodeScanningSettings values={values} onChange={vi.fn()} sound={{
      values: { enabled: true, theme: 'classic', volume: 0.15, success: true, failure: true, haptic: true },
      onChange: vi.fn(), onTest: vi.fn(),
    }} />);
    for (const label of ['Play a sound on scan', 'Success sound', 'Failure sound', 'Failure vibration']) {
      const element = screen.getByText(label);
      const tokens = element.getAttribute('data-class')?.split(' ');
      expect(tokens).toContain('font-normal');
      expect(tokens).not.toContain('font-medium');
      const column = element.parentElement?.getAttribute('data-class')?.split(' ');
      expect(column).toEqual(expect.arrayContaining(['flex-1', 'lg:w-72', 'lg:flex-none']));
      if (label === 'Play a sound on scan') {
        expect(column).not.toContain('pl-4');
      } else {
        expect(column).toContain('pl-4');
      }
    }
  });

  it('(BR4) Direct connection: label in the column, None in the field column, link trigger', () => {
    render(<BarcodeScanningSettings values={values} onChange={vi.fn()} inputSources={{
      profiles: [], controls: { hid: device, serial: device }, onRemove: vi.fn(),
    }} />);
    const label = screen.getByText('Direct connection');
    expect(label.getAttribute('data-class')?.split(' ')).toContain('font-normal');
    const column = label.parentElement?.getAttribute('data-class')?.split(' ');
    expect(column).toEqual(expect.arrayContaining(['flex-none', 'sm:flex-1', 'lg:w-72', 'lg:flex-none']));
    const row = label.parentElement?.parentElement?.getAttribute('data-class')?.split(' ');
    expect(row).toEqual(expect.arrayContaining(['flex-col', 'items-start', 'sm:flex-row', 'sm:items-center']));
    const none = screen.getByTestId('scanner-direct-none');
    expect(none.getAttribute('data-class')?.split(' ')).toEqual(expect.arrayContaining(['hidden', 'lg:flex']));
    expect(none.textContent).toBe('None');
    const trigger = screen.getByTestId('scanner-advanced-trigger');
    expect(trigger.parentElement?.closest('[data-class~="lg:flex-1"]')).toBeTruthy();
    expect(trigger.getAttribute('data-class')?.split(' ')).toEqual(expect.arrayContaining(['h-11', 'px-0', 'sm:ml-auto']));
    const text = within(trigger).getByText('Connect a scanner directly (advanced)').getAttribute('data-class')?.split(' ');
    expect(text).toContain('text-primary');
    expect(text).not.toContain('text-foreground');
  });

  it('(BR5) Direct connection with a saved scanner draws no None', () => {
    render(<BarcodeScanningSettings values={values} onChange={vi.fn()} inputSources={{
      profiles: [{
        deviceKey: 'hid:1:2', name: 'Desk', connectionType: 'hid-pos', deviceName: '',
        vendorId: 1, productId: 2, createdAt: '2026-12-17T00:00:00.000Z',
      }],
      controls: { hid: device, serial: device }, onRemove: vi.fn(),
    }} />);
    expect(screen.queryByTestId('scanner-direct-none')).toBeNull();
    expect(screen.getByTestId('scanner-advanced-trigger')).toBeDefined();
  });

  it("(BR6) Sound sub-rows are indented and Volume's slider sits in the field column", () => {
    render(<BarcodeScanningSettings values={values} onChange={vi.fn()} sound={{
      values: { enabled: true, theme: 'classic', volume: 0.15, success: true, failure: true, haptic: true },
      onChange: vi.fn(), onTest: vi.fn(),
    }} />);
    expect(screen.getByText('Sound theme').getAttribute('data-class')?.split(' ')).toContain('pl-8');
    const column = screen.getByText('Volume').parentElement;
    const tokens = column?.getAttribute('data-class')?.split(' ');
    expect(tokens).toEqual(expect.arrayContaining(['flex-none', 'pl-4', 'sm:flex-1', 'lg:w-72', 'lg:flex-none']));
    expect(tokens).not.toContain('flex-1');
    const wrapper = screen.getByTestId('barcode-sound-volume').parentElement?.closest('[data-class~="lg:max-w-80"]');
    expect(wrapper?.getAttribute('data-class')?.split(' ')).toContain('flex-1');
    const action = wrapper?.parentElement;
    expect(action?.getAttribute('data-class')?.split(' ')).toEqual(expect.arrayContaining(['flex-1', 'flex-row']));
    expect(action).toBe(column?.nextElementSibling);
  });
});
