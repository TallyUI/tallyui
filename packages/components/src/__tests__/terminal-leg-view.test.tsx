import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { PaymentMethodDescriptor } from '@tallyui/core';
import type { DriverStatus, PaymentDriver } from '@tallyui/pos';
import { I18nProvider } from '../i18n';
import { TerminalLegView, type TerminalLegViewProps } from '../sale/terminal-leg-view';

// react-native-web atomizes className into hashed classes, so copy it to a data attribute (as status-badge.test.tsx).
vi.mock('react-native', async (importOriginal) => {
  const rn = await importOriginal<typeof import('react-native')>();
  const withClass = (Base: React.ElementType) =>
    React.forwardRef((props: { className?: string }, ref) => <Base ref={ref} {...props} dataSet={{ class: props.className }} />);
  return { ...rn, View: withClass(rn.View), Text: withClass(rn.Text) };
});

afterEach(() => cleanup());

/** A hand-made driver: `status` is mutable, `push` notifies, `capabilities.cancel` is settable. */
function fakeDriver(cancel: 'app' | 'on_device' = 'app', initial: DriverStatus = { connection: 'disconnected', reader: null }) {
  const listeners = new Set<(status: DriverStatus) => void>();
  const driver = {
    provider: 'fake',
    capabilities: { discovery: 'harness', cancel, refund: false },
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
  id: 'terminal',
  title: 'terminal',
  kind: 'card',
  capture: { mode: 'device', provider: 'fake', hardware: { discovery: 'sdk', transports: [{ transport: 'bluetooth', offline: 'none', tips: 'none' }] } },
  capabilities: { amount: { partial: true }, change: false, refunds: { via: 'device', partial: true }, tips: 'none', offline: 'none', void: true },
  defaults: { rounding: null, openDrawer: false },
};

const props = (overrides: Partial<TerminalLegViewProps> = {}): TerminalLegViewProps => ({
  amountMinor: 500, currency: 'USD', phase: 'collecting', method, driver: fakeDriver(), ...overrides,
});
const status = () => screen.getByTestId('terminal-leg-status');
const dotClasses = () => (status().firstElementChild?.getAttribute('data-class') ?? '').split(' ');
const selected = (i: number) => screen.getByTestId(`terminal-leg-step-${i}`).getAttribute('aria-selected');

describe('TerminalLegView', () => {
  it('(t1) leads with the amount on the terminal under its caption', () => {
    render(<TerminalLegView {...props()} />);
    expect(screen.getByTestId('terminal-leg-caption').textContent).toBe('ON THE TERMINAL');
    expect(screen.getByTestId('terminal-leg-amount').textContent).toContain('5.00');
    const text = screen.getByTestId('terminal-leg').textContent ?? '';
    expect(text.indexOf('ON THE TERMINAL')).toBeLessThan(text.indexOf('5.00'));
  });

  it('(t2) collecting with an app cancel shows Cancel on terminal', () => {
    const onCancel = vi.fn();
    render(<TerminalLegView {...props({ onCancel })} />);
    expect(status().textContent).toBe('Present card on the reader');
    const cancel = screen.getByTestId('terminal-leg-cancel');
    expect(cancel.textContent).toBe('Cancel on terminal');
    fireEvent.click(cancel);
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('terminal-leg-cancel-hint')).toBeNull();
  });

  it('(t3) collecting with an on-device cancel shows the hint, no button', () => {
    render(<TerminalLegView {...props({ driver: fakeDriver('on_device') })} />);
    expect(screen.queryByTestId('terminal-leg-cancel')).toBeNull();
    expect(screen.getByTestId('terminal-leg-cancel-hint').textContent).toBe('Cancel on the reader');
  });

  it('(t4) a final failure names the reason in red, with Try again and Choose another way', () => {
    const onRetry = vi.fn();
    const onChooseAnother = vi.fn();
    render(<TerminalLegView {...props({ phase: 'final', outcome: 'failed', failureReason: 'card_declined', onRetry, onChooseAnother })} />);
    expect(status().textContent).toBe('Payment failed: Card declined');
    expect(dotClasses()).toContain('bg-destructive');
    expect(screen.queryByTestId('terminal-leg-cancel')).toBeNull();
    fireEvent.click(screen.getByTestId('terminal-leg-retry'));
    fireEvent.click(screen.getByTestId('terminal-leg-another'));
    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(onChooseAnother).toHaveBeenCalledTimes(1);
  });

  it('(t5) a timed-out void is grey, not red', () => {
    render(<TerminalLegView {...props({ phase: 'final', outcome: 'voided', failureReason: 'timed_out' })} />);
    expect(status().textContent).toBe('Timed out — payment cancelled');
    expect(dotClasses()).toContain('bg-muted-foreground');
    expect(dotClasses()).not.toContain('bg-destructive');
  });

  it('(t6) a void with no reason reads Payment cancelled, grey', () => {
    render(<TerminalLegView {...props({ phase: 'final', outcome: 'voided' })} />);
    expect(status().textContent).toBe('Payment cancelled');
    expect(dotClasses()).toContain('bg-muted-foreground');
    expect(screen.getByTestId('terminal-leg-retry').textContent).toBe('Try again');
    expect(screen.getByTestId('terminal-leg-another').textContent).toBe('Choose another way');
  });

  it('(t7) keeps Approved through cancellation', () => {
    const driver = fakeDriver();
    const { rerender } = render(<TerminalLegView {...props({ driver, phase: 'confirming' })} />);
    expect(selected(2)).toBe('true');
    rerender(<TerminalLegView {...props({ driver, phase: 'cancelling' })} />);
    expect(selected(2)).toBe('true');
    rerender(<TerminalLegView {...props({ driver, phase: 'final', outcome: 'voided' })} />);
    expect(selected(2)).toBe('true');
    expect(selected(0)).toBe('false');
    expect(selected(1)).toBe('false');
  });

  it('(t8) names a Tap to Pay reader "This device", not its id', () => {
    const uuid = '2f6b80ca-0000-4000-8000-000000000000';
    render(<TerminalLegView {...props({ driver: fakeDriver('app', { connection: 'connected', reader: { id: uuid, label: uuid, transport: 'tap_to_pay' } }) })} />);
    expect(screen.getByTestId('terminal-leg-reader').textContent).toBe('terminal · This device');
    expect(screen.getByTestId('terminal-leg').textContent).not.toContain(uuid);
  });

  it('(t9) reads device connection and battery from the driver status stream', () => {
    const driver = fakeDriver();
    render(<TerminalLegView {...props({ driver })} />);
    expect(screen.queryByTestId('terminal-leg-reader-connected')).toBeNull();
    act(() => driver.push({ connection: 'connected', reader: { id: 'r1', label: 'Counter 1', battery: 55, transport: 'bluetooth' } }));
    expect(screen.getByTestId('terminal-leg-reader-connected').textContent).toBe('Connected · 55%');
    expect(screen.getByTestId('terminal-leg-reader').textContent).toBe('terminal · Counter 1');
    act(() => driver.push({ connection: 'disconnected', reader: null }));
    expect(screen.getByTestId('terminal-leg').textContent).not.toContain('55%');
  });

  it.each(['captured', 'authorized'] as const)('(t10) a final %s leg renders nothing', (outcome) => {
    const { container } = render(<TerminalLegView {...props({ phase: 'final', outcome })} />);
    expect(container.innerHTML).toBe('');
  });

  it.each([
    { phase: 'cancelling', cancel: 'app', text: 'Cancelling…', button: true, hint: false },
    { phase: 'cancelling', cancel: 'on_device', text: 'Cancel on the reader', button: false, hint: false },
    { phase: 'confirming', cancel: 'app', text: 'Confirming…', button: false, hint: false },
  ] as const)('(t11) $phase with a $cancel cancel', ({ phase, cancel, text, button, hint }) => {
    render(<TerminalLegView {...props({ phase, driver: fakeDriver(cancel) })} />);
    expect(status().textContent).toBe(text);
    const cancelButton = screen.queryByTestId('terminal-leg-cancel');
    if (button) expect(cancelButton?.getAttribute('aria-disabled')).toBe('true');
    else expect(cancelButton).toBeNull();
    expect(screen.queryByTestId('terminal-leg-cancel-hint') !== null).toBe(hint);
  });

  it('(t12) an unknown failure reason is shown as itself', () => {
    render(<TerminalLegView {...props({ phase: 'final', outcome: 'failed', failureReason: 'some_new_reason' })} />);
    expect(status().textContent).toContain('some_new_reason');
  });

  it('R1: stripe_refused shows that no payment was started', () => {
    render(<TerminalLegView {...props({ phase: 'final', outcome: 'failed', failureReason: 'stripe_refused' })} />);
    expect(status().textContent).toBe('Payment failed: The card provider refused it, so no payment was started. Try again.');
  });

  it('store_configuration asks the store owner to change the setting', () => {
    render(<TerminalLegView {...props({ phase: 'final', outcome: 'failed', failureReason: 'store_configuration' })} />);
    expect(status().textContent).toBe('Payment failed: A setting on the store needs changing. Ask the store owner to fix it.');
  });

  it('(t13) a failed leg\'s current step is red', () => {
    const driver = fakeDriver();
    const { rerender } = render(<TerminalLegView {...props({ driver, phase: 'collecting' })} />);
    rerender(<TerminalLegView {...props({ driver, phase: 'final', outcome: 'failed', failureReason: 'card_declined' })} />);
    expect(selected(1)).toBe('true');
    expect(screen.getByTestId('terminal-leg-step-1').getAttribute('data-class')).toContain('text-destructive');
  });

  it('(t14) final with no outcome reads as a cancelled leg', () => {
    render(<TerminalLegView {...props({ phase: 'final', outcome: undefined })} />);
    expect(status().textContent).toBe('Payment cancelled');
    expect(dotClasses()).not.toContain('bg-destructive');
    expect(screen.getByTestId('terminal-leg-retry').textContent).toBe('Try again');
  });

  it('(t15) the reader line reads its order from the catalogue', () => {
    render(<I18nProvider locale="fr" resources={{ fr: { 'pos_checkout.reader_method_line': '{reader} ({method})' } }}>
      <TerminalLegView {...props({ driver: fakeDriver('app', { connection: 'connected', reader: { id: 'r1', label: 'Counter 1', transport: 'bluetooth' } }) })} />
    </I18nProvider>);
    expect(screen.getByTestId('terminal-leg-reader').textContent).toBe('Counter 1 (terminal)');
  });
});
