import { StrictMode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { PaymentMethodDescriptor } from '@tallyui/core';
import type { DriverStatus, PaymentDriver, ReaderInfo } from '@tallyui/pos';
import { I18nProvider } from '../i18n';
import { ReaderConnection } from '../sale/reader-connection';
import { renderedClasses } from './fiber';

afterEach(() => cleanup());

/** A hand-made driver: `status` is mutable and `push` notifies its subscribers. */
function fakeDriver(initial: DriverStatus = { connection: 'disconnected', reader: null }) {
  const listeners = new Set<(status: DriverStatus) => void>();
  const driver = {
    provider: 'fake',
    capabilities: { discovery: 'harness', cancel: 'app', refund: false },
    availability: () => ({ available: true }),
    collect: vi.fn(),
    discoverReaders: vi.fn(),
    connect: vi.fn(),
    cancel: vi.fn(),
    status: initial,
    status$: {
      get: () => driver.status,
      subscribe: (listener: (status: DriverStatus) => void) => {
        listeners.add(listener);
        return () => { listeners.delete(listener); };
      },
    },
    push(next: DriverStatus) {
      driver.status = next;
      listeners.forEach((listener) => listener(next));
    },
  };
  return driver as typeof driver & PaymentDriver;
}

const method: PaymentMethodDescriptor = {
  id: 'card-reader',
  title: 'Card reader',
  kind: 'card',
  capture: {
    mode: 'device',
    provider: 'fake',
    hardware: {
      discovery: 'sdk',
      transports: [
        { transport: 'bluetooth', offline: 'none', tips: 'none' },
        { transport: 'tap_to_pay', offline: 'none', tips: 'none' },
      ],
    },
  },
  capabilities: { amount: { partial: true }, change: false, refunds: { via: 'device', partial: true }, tips: 'none', offline: 'none', void: true },
  defaults: { rounding: null, openDrawer: false },
};

const wisePad: ReaderInfo = { id: 'r1', label: 'WisePad 3', battery: 80, transport: 'bluetooth' };
const line = () => screen.getByTestId('reader-connection-status').textContent;

describe('ReaderConnection', () => {
  it('(rc1) names the connected reader with its battery', () => {
    render(<ReaderConnection driver={fakeDriver({ connection: 'connected', reader: wisePad })} method={method} />);
    expect(line()).toBe('WisePad 3 · Connected · 80%');
  });

  it('(rc1b) shows a flat battery as 0%, not as no battery', () => {
    render(<ReaderConnection driver={fakeDriver({ connection: 'connected', reader: { ...wisePad, battery: 0 } })} method={method} />);
    expect(line()).toBe('WisePad 3 · Connected · 0%');
  });

  it('(rc-fr) the connected line follows the locale', () => {
    const resources = { fr: {
      'pos_checkout.reader_state_line': '{state} : {reader}',
      'pos_checkout.reader_connected': 'Connecté',
      'pos_checkout.reader_connected_battery': 'Connecté, {battery} %',
    } };
    render(<I18nProvider locale="fr" resources={resources}>
      <ReaderConnection driver={fakeDriver({ connection: 'connected', reader: wisePad })} method={method} />
    </I18nProvider>);
    expect(line()).toBe('Connecté, 80 % : WisePad 3');
    cleanup();
    render(<I18nProvider locale="fr" resources={resources}>
      <ReaderConnection driver={fakeDriver({ connection: 'connected', reader: { id: 'r2', label: 'WisePad 3', transport: 'bluetooth' } })} method={method} />
    </I18nProvider>);
    expect(line()).toBe('Connecté : WisePad 3');
  });

  it('BC5 uses text-base for the settings link label', () => {
    render(<ReaderConnection driver={fakeDriver()} method={method} onOpenSettings={vi.fn()} />);
    const link = screen.getByTestId('reader-connection-settings-link');
    const classes = renderedClasses(within(link).getByText('Connect in Settings → Card readers'));
    expect(classes).toContain('text-base');
    expect(classes).not.toContain('text-sm');
  });

  it('(rc2) disconnected shows the settings link only with onOpenSettings', () => {
    const onOpenSettings = vi.fn();
    const { rerender } = render(<ReaderConnection driver={fakeDriver()} method={method} onOpenSettings={onOpenSettings} />);
    expect(line()).toBe('No reader connected');
    const link = screen.getByTestId('reader-connection-settings-link');
    expect(link.textContent).toBe('Connect in Settings → Card readers');
    fireEvent.click(link);
    expect(onOpenSettings).toHaveBeenCalledTimes(1);
    rerender(<ReaderConnection driver={fakeDriver()} method={method} />);
    expect(screen.queryByTestId('reader-connection-settings-link')).toBeNull();
  });

  it('(rc3) connecting and updating', () => {
    const driver = fakeDriver({ connection: 'connecting', reader: null });
    render(<ReaderConnection driver={driver} method={method} />);
    expect(line()).toBe('Connecting…');
    act(() => driver.push({ connection: 'updating', reader: null, progress: 0.42 }));
    expect(line()).toBe('Updating reader software 42%');
  });

  it('(rc4) a Tap to Pay reader is "This device"', () => {
    render(<ReaderConnection driver={fakeDriver({ connection: 'connected', reader: { id: 'uuid-1', label: 'uuid-1', transport: 'tap_to_pay' } })} method={method} />);
    expect(line()).toBe('This device · Connected');
  });

  it('(rc5) reconnects the remembered reader over the first transport', async () => {
    const driver = fakeDriver();
    driver.discoverReaders.mockResolvedValue([wisePad]);
    driver.connect.mockImplementation(async () => { driver.push({ connection: 'connected', reader: wisePad }); });
    const onTransport = vi.fn();
    render(<ReaderConnection driver={driver} method={method} rememberedReaderId="r1" handoff={{ token: 't' }} onTransport={onTransport} />);
    await waitFor(() => expect(onTransport).toHaveBeenCalledWith('bluetooth'));
    expect(driver.discoverReaders).toHaveBeenCalledTimes(1);
    expect(driver.discoverReaders).toHaveBeenCalledWith('bluetooth', { until: 'r1' });
    expect(driver.connect).toHaveBeenCalledWith(wisePad, { token: 't' });
    await waitFor(() => expect(line()).toBe('WisePad 3 · Connected · 80%'));
  });

  it('(rc6) a remembered reader already held is used as it is', async () => {
    const driver = fakeDriver({ connection: 'connected', reader: wisePad });
    const onTransport = vi.fn();
    render(<ReaderConnection driver={driver} method={method} rememberedReaderId="r1" onTransport={onTransport} />);
    await waitFor(() => expect(line()).toBe('WisePad 3 · Connected · 80%'));
    expect(onTransport).toHaveBeenCalledTimes(1);
    expect(onTransport).toHaveBeenCalledWith('bluetooth');
    expect(driver.discoverReaders).not.toHaveBeenCalled();
    expect(driver.connect).not.toHaveBeenCalled();
  });

  it('(rc7) a failed discovery says the reconnect failed', async () => {
    const driver = fakeDriver();
    driver.discoverReaders.mockRejectedValue(new Error('bluetooth off'));
    render(<ReaderConnection driver={driver} method={method} rememberedReaderId="r1" />);
    await waitFor(() => expect(line()).toBe('Could not reconnect to the reader'));
    expect(driver.connect).not.toHaveBeenCalled();
  });

  it('(rc8) no remembered reader, no discovery', async () => {
    const driver = fakeDriver();
    render(<ReaderConnection driver={driver} method={method} />);
    await act(async () => {});
    expect(driver.discoverReaders).not.toHaveBeenCalled();
    expect(line()).toBe('No reader connected');
  });

  it('(rc9) a reader connected during discovery is used as it is', async () => {
    const driver = fakeDriver();
    driver.discoverReaders.mockImplementation(async () => {
      driver.push({ connection: 'connected', reader: wisePad });
      return [wisePad];
    });
    const onTransport = vi.fn();
    render(<ReaderConnection driver={driver} method={method} rememberedReaderId="r1" onTransport={onTransport} />);
    await waitFor(() => expect(onTransport).toHaveBeenCalledTimes(1));
    expect(onTransport).toHaveBeenCalledWith(wisePad.transport);
    expect(driver.connect).not.toHaveBeenCalled();
  });

  it('(rc10) StrictMode connects once', async () => {
    const driver = fakeDriver();
    driver.discoverReaders.mockResolvedValue([wisePad]);
    driver.connect.mockImplementation(async () => { driver.push({ connection: 'connected', reader: wisePad }); });
    const onTransport = vi.fn();
    render(
      <StrictMode>
        <ReaderConnection driver={driver} method={method} rememberedReaderId="r1" handoff={{ token: 't' }} onTransport={onTransport} />
      </StrictMode>,
    );
    await waitFor(() => expect(onTransport).toHaveBeenCalledWith('bluetooth'));
    await waitFor(() => expect(line()).toBe('WisePad 3 · Connected · 80%'));
    expect(driver.connect).toHaveBeenCalledTimes(1);
  });

  it('(rc11) an unmount mid-discovery connects nothing', async () => {
    const driver = fakeDriver();
    let resolve!: (readers: ReaderInfo[]) => void;
    driver.discoverReaders.mockReturnValue(new Promise<ReaderInfo[]>((r) => { resolve = r; }));
    const onTransport = vi.fn();
    const { unmount } = render(<ReaderConnection driver={driver} method={method} rememberedReaderId="r1" onTransport={onTransport} />);
    unmount();
    resolve([wisePad]);
    await act(async () => {});
    expect(driver.connect).not.toHaveBeenCalled();
    expect(onTransport).not.toHaveBeenCalled();
  });
});
