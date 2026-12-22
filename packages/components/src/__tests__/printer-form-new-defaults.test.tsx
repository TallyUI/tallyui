import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PortalHost } from '@tallyui/primitives';
import { PrinterForm, type PrinterFormProps } from '../settings';

afterEach(cleanup);

const setup = (props: Partial<PrinterFormProps> = {}) => {
  const onSave = props.onSave ?? vi.fn(() => null);
  const onCancel = props.onCancel ?? vi.fn();
  render(<><PrinterForm onSave={onSave} onCancel={onCancel} {...props} /><PortalHost /></>);
  return { onSave, onCancel };
};
const type = (field: string, value: string) => fireEvent.change(screen.getByTestId(`printer-form-${field}`), { target: { value } });
const press = (button: string) => fireEvent.click(screen.getByTestId(`printer-form-${button}`));
const validFields = () => { type('name', '  Bar  '); type('address', ' 10.0.0.5 '); };
const pressed = (button: string) => screen.getByTestId(`printer-form-${button}`).getAttribute('aria-pressed');
const vendorLabels = () => screen.getAllByTestId(/^printer-form-vendor-/).map((item) => item.textContent);

describe('PrinterForm new printer defaults', () => {
  it('N1: offers all makes and starts on Generic with Set as default off and Connection visible', () => {
    setup();
    expect(vendorLabels()).toEqual(['Epson', 'Star', 'Generic']);
    expect(pressed('vendor-generic')).toBe('true');
    expect(screen.getByTestId('printer-form-default').getAttribute('aria-checked')).toBe('false');
    expect(screen.getByTestId('printer-form-row-connection')).toBeTruthy();
  });

  it('N2: draws Epson before Star and saves the requested initial make', () => {
    const { onSave } = setup({ vendors: ['star', 'epson'], initialVendor: 'epson' });
    expect(vendorLabels()).toEqual(['Epson', 'Star']);
    expect(pressed('vendor-epson')).toBe('true');
    validFields();
    press('save');
    expect(onSave).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ vendor: 'epson' }));
  });

  it('N3: selects and saves the first make drawn when Generic is absent', () => {
    const { onSave } = setup({ vendors: ['epson', 'star'] });
    expect(vendorLabels()).toEqual(['Epson', 'Star']);
    expect(pressed('vendor-epson')).toBe('true');
    validFields();
    press('save');
    expect(onSave).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ vendor: 'epson' }));
  });

  it('N4: starts on Generic even when Epson comes first', () => {
    setup({ vendors: ['epson', 'generic'] });
    expect(vendorLabels()).toEqual(['Epson', 'Generic']);
    expect(pressed('vendor-generic')).toBe('true');
  });

  it("N5: keeps the edited printer's make available after changing it", () => {
    setup({ vendors: ['epson', 'star'], initialVendor: 'star',
      printer: { id: 'p1', name: 'Bar', connectionType: 'network', vendor: 'generic' } });
    expect(vendorLabels()).toEqual(['Epson', 'Star', 'Generic']);
    expect(pressed('vendor-generic')).toBe('true');
    press('vendor-epson');
    expect(pressed('vendor-epson')).toBe('true');
    expect(vendorLabels()).toEqual(['Epson', 'Star', 'Generic']);
  });

  it('N6: shows a discovered Generic make only while selected', async () => {
    setup({ vendors: ['epson', 'star'],
      onDiscover: async () => [{ name: 'Bar', address: '10.0.0.5', vendor: 'generic' }] });
    expect(vendorLabels()).toEqual(['Epson', 'Star']);
    press('discover');
    await screen.findByTestId('printer-form-found-0');
    press('found-0');
    expect(vendorLabels()).toEqual(['Epson', 'Star', 'Generic']);
    expect(pressed('vendor-generic')).toBe('true');
    press('vendor-epson');
    expect(pressed('vendor-epson')).toBe('true');
    expect(vendorLabels()).toEqual(['Epson', 'Star']);
  });

  it('N7: shows and selects an initial make outside the offered list', () => {
    setup({ vendors: ['epson', 'star'], initialVendor: 'generic' });
    expect(vendorLabels()).toEqual(['Epson', 'Star', 'Generic']);
    expect(pressed('vendor-generic')).toBe('true');
  });

  it('N8: starts and saves a new printer as the default when requested', () => {
    const { onSave } = setup({ initialIsDefault: true });
    expect(screen.getByTestId('printer-form-default').getAttribute('aria-checked')).toBe('true');
    validFields();
    press('save');
    expect(onSave).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ isDefault: true }));
  });

  it('N9: ignores initialIsDefault when editing', () => {
    setup({ initialIsDefault: true, printer: { id: 'p1', name: 'Bar', connectionType: 'network', isDefault: false } });
    expect(screen.getByTestId('printer-form-default').getAttribute('aria-checked')).toBe('false');
  });

  it('N10: hides Connection for Network alone and saves a network draft', () => {
    const { onSave } = setup({ connections: ['network'] });
    expect(screen.queryByTestId('printer-form-row-connection')).toBeNull();
    expect(screen.getByTestId('printer-form-address')).toBeTruthy();
    expect(screen.getByTestId('printer-form-port')).toBeTruthy();
    validFields();
    press('save');
    expect(onSave).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ connectionType: 'network' }));
  });

  it('N11: keeps Connection visible when switching an edited USB printer to Network', () => {
    setup({ connections: ['network'], printer: { id: 'p1', name: 'Bar', connectionType: 'usb' } });
    expect(screen.getByTestId('printer-form-row-connection')).toBeTruthy();
    expect(pressed('connection-usb')).toBe('true');
    press('connection-network');
    expect(screen.getByTestId('printer-form-row-connection')).toBeTruthy();
    expect(pressed('connection-network')).toBe('true');
    expect(screen.getByTestId('printer-form-connection-usb')).toBeTruthy();
  });

  it('N12: hides Connection for Bluetooth alone and searches Bluetooth', async () => {
    const onDiscover = vi.fn(async () => []);
    setup({ connections: ['bluetooth'], onDiscover });
    expect(screen.queryByTestId('printer-form-row-connection')).toBeNull();
    press('discover');
    expect(onDiscover).toHaveBeenCalledExactlyOnceWith('bluetooth');
    await screen.findByTestId('printer-form-found-empty');
  });
});
