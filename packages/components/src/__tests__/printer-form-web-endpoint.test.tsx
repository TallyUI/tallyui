import * as React from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PortalHost } from '@tallyui/primitives';
import { PrinterForm, type PrinterFormProps, type PrinterWebEndpoint } from '../settings';

vi.mock('react-native', async (importOriginal) => {
  const rn = await importOriginal<typeof import('react-native')>();
  const withClass = (Base: React.ElementType) =>
    React.forwardRef((props: { className?: string }, ref) => <Base ref={ref} {...props} dataSet={{ class: props.className }} />);
  return { ...rn, Pressable: withClass(rn.Pressable), View: withClass(rn.View), Text: withClass(rn.Text) };
});

afterEach(cleanup);

const setup = (props: Partial<PrinterFormProps> = {}) => {
  const onSave = props.onSave ?? vi.fn(() => null);
  const onCancel = props.onCancel ?? vi.fn();
  render(<><PrinterForm onSave={onSave} onCancel={onCancel} {...props} /><PortalHost /></>);
  return { onSave, onCancel };
};
const type = (field: string, value: string) => fireEvent.change(screen.getByTestId(`printer-form-${field}`), { target: { value } });
const press = (button: string) => fireEvent.click(screen.getByTestId(`printer-form-${button}`));

describe('PrinterForm web print endpoint', () => {
  const printer = { id: 'p1', name: 'Bar', connectionType: 'network', vendor: 'epson', address: '10.0.0.5', port: 9100 } as const;
  const found = { name: 'Front', address: '10.0.0.7', vendor: 'star', port: 9100 } as const;
  const onDiscover = async () => [found];
  const endpoint: PrinterWebEndpoint = { url: 'https://10.0.0.5/print', explanation: 'This page requires HTTPS.' };

  it('E1: omitting webEndpoint leaves the form and found row without endpoints', async () => {
    setup({ printer, onDiscover });
    press('discover');
    const row = await screen.findByTestId('printer-form-found-0');
    expect(row.getAttribute('aria-label')).toBe('Front, 10.0.0.7');
    expect(screen.queryByTestId('printer-form-endpoint')).toBeNull();
    expect(screen.queryByTestId('printer-form-found-0-endpoint')).toBeNull();
  });

  it('E2: shows the host URL between the network line and Find Printers', () => {
    const webEndpoint = vi.fn(() => endpoint);
    setup({ printer, webEndpoint, onDiscover });
    expect(webEndpoint).toHaveBeenCalledWith({ vendor: 'epson', address: '10.0.0.5', port: 9100 });
    const box = screen.getByTestId('printer-form-endpoint');
    expect(box.previousElementSibling).toBe(screen.getByTestId('printer-form-network-line'));
    expect(box.nextElementSibling).toBe(screen.getByTestId('printer-form-discover').parentElement);
    expect(within(box).getByText('Web print endpoint')).toBeTruthy();
    const url = within(box).getByText(endpoint.url);
    expect(url.getAttribute('data-class')?.split(/\s+/)).toEqual(expect.arrayContaining(['min-w-0', 'wrap-anywhere']));
  });

  it('E3: shows the host explanation below the URL', () => {
    setup({ printer, webEndpoint: () => endpoint });
    const explanation = screen.getByTestId('printer-form-endpoint-explanation');
    expect(explanation.textContent).toBe(endpoint.explanation);
    expect(explanation.previousElementSibling).toBe(screen.getByText(endpoint.url));
  });

  it('E4: shows only the URL when the host omits the explanation', () => {
    setup({ printer, webEndpoint: () => ({ url: endpoint.url }) });
    expect(screen.getByText(endpoint.url)).toBeTruthy();
    expect(screen.queryByTestId('printer-form-endpoint-explanation')).toBeNull();
  });

  it('E5: hides the box when the host returns undefined', () => {
    const webEndpoint = vi.fn(() => undefined);
    setup({ printer, webEndpoint });
    expect(webEndpoint).toHaveBeenCalledWith({ vendor: 'epson', address: '10.0.0.5', port: 9100 });
    expect(screen.queryByTestId('printer-form-endpoint')).toBeNull();
  });

  it('E6: updates the endpoint after each address, port and vendor change', () => {
    const webEndpoint = vi.fn<NonNullable<PrinterFormProps['webEndpoint']>>(({ vendor, address, port }) => ({
      url: `https://${address}:${port}/${vendor}`,
    }));
    setup({ printer, webEndpoint });
    const box = within(screen.getByTestId('printer-form-endpoint'));
    type('address', '10.0.0.6');
    expect(webEndpoint).toHaveBeenLastCalledWith({ vendor: 'epson', address: '10.0.0.6', port: 9100 });
    expect(box.getByText('https://10.0.0.6:9100/epson')).toBeTruthy();
    type('port', '9101');
    expect(webEndpoint).toHaveBeenLastCalledWith({ vendor: 'epson', address: '10.0.0.6', port: 9101 });
    expect(box.getByText('https://10.0.0.6:9101/epson')).toBeTruthy();
    press('vendor-star');
    expect(webEndpoint).toHaveBeenLastCalledWith({ vendor: 'star', address: '10.0.0.6', port: 9101 });
    expect(box.getByText('https://10.0.0.6:9101/star')).toBeTruthy();
  });

  it.each(['system', 'bluetooth', 'usb'] as const)('E7: skips the endpoint for %s', (connectionType) => {
    const webEndpoint = vi.fn(() => endpoint);
    setup({ printer: { ...printer, connectionType }, webEndpoint });
    expect(webEndpoint).not.toHaveBeenCalled();
    expect(screen.queryByTestId('printer-form-endpoint')).toBeNull();
  });

  it('E8: skips empty and whitespace-only addresses', () => {
    const webEndpoint = vi.fn(() => endpoint);
    setup({ webEndpoint });
    expect(screen.queryByTestId('printer-form-endpoint')).toBeNull();
    type('address', '   ');
    expect(webEndpoint).not.toHaveBeenCalled();
    expect(screen.queryByTestId('printer-form-endpoint')).toBeNull();
  });

  it('E9: passes the trimmed address', () => {
    const webEndpoint = vi.fn(() => endpoint);
    setup({ webEndpoint });
    type('address', '  10.0.0.5  ');
    expect(webEndpoint).toHaveBeenCalledWith({ vendor: 'generic', address: '10.0.0.5', port: 9100 });
  });

  it.each(['', '0', '70000'])('E10: passes undefined for port "%s"', (port) => {
    const webEndpoint = vi.fn(() => endpoint);
    setup({ printer, webEndpoint });
    type('port', port);
    expect(webEndpoint).toHaveBeenLastCalledWith({ vendor: 'epson', address: '10.0.0.5', port: undefined });
  });

  it('E11: uses the found printer’s own values and includes the line in its accessible name', async () => {
    const webEndpoint = vi.fn(() => ({ url: 'http://10.0.0.7/print' }));
    setup({ webEndpoint, onDiscover });
    type('port', '9200');
    press('discover');
    const row = await screen.findByTestId('printer-form-found-0');
    expect(webEndpoint).toHaveBeenCalledWith({ vendor: 'star', address: '10.0.0.7', port: 9100 });
    const line = 'Web printing will use: http://10.0.0.7/print';
    expect(within(row).getByTestId('printer-form-found-0-endpoint').textContent).toBe(line);
    expect(screen.getByRole('button', { name: `Front, 10.0.0.7, ${line}` })).toBe(row);
  });

  it('E12: uses the current vendor or port when a found printer omits it', async () => {
    const webEndpoint = vi.fn(() => endpoint);
    setup({ webEndpoint, onDiscover: async () => [
      { name: 'Front', address: '10.0.0.7', port: 9101 },
      { name: 'Back', address: '10.0.0.8', vendor: 'star' },
    ] });
    press('vendor-epson');
    type('port', '9200');
    press('discover');
    await screen.findByTestId('printer-form-found-1-endpoint');
    expect(webEndpoint).toHaveBeenCalledWith({ vendor: 'epson', address: '10.0.0.7', port: 9101 });
    expect(webEndpoint).toHaveBeenCalledWith({ vendor: 'star', address: '10.0.0.8', port: 9200 });
  });

  it('E13: omits the found line when the host returns undefined', async () => {
    const webEndpoint = vi.fn(() => undefined);
    setup({ webEndpoint, onDiscover });
    press('discover');
    const row = await screen.findByTestId('printer-form-found-0');
    expect(webEndpoint).toHaveBeenCalledWith({ vendor: 'star', address: '10.0.0.7', port: 9100 });
    expect(row.getAttribute('aria-label')).toBe('Front, 10.0.0.7');
    expect(screen.queryByTestId('printer-form-found-0-endpoint')).toBeNull();
  });

  it.each(['bluetooth', 'usb'] as const)('E14: skips found %s printers', async (kind) => {
    const webEndpoint = vi.fn(() => endpoint);
    setup({ connections: [kind], webEndpoint, onDiscover });
    press('discover');
    await screen.findByTestId('printer-form-found-0');
    expect(webEndpoint).not.toHaveBeenCalled();
    expect(screen.queryByTestId('printer-form-found-0-endpoint')).toBeNull();
  });
});
