import * as React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PortalHost } from '@tallyui/primitives';
import type { PairingError, PairingPhase, TillDisplayEntry } from '@tallyui/pos';
import { CustomerDisplaySettings, type CustomerDisplaySettingsProps } from '../settings';
import { Text } from '../ui/text';

// Preserve the row and dot classes before react-native-web hashes them.
vi.mock('react-native', async (importOriginal) => {
  const rn = await importOriginal<typeof import('react-native')>();
  const withClass = (Base: React.ElementType) =>
    React.forwardRef((props: { className?: string }, ref) => <Base ref={ref} {...props} dataSet={{ class: props.className }} />);
  return { ...rn, View: withClass(rn.View), Pressable: withClass(rn.Pressable) };
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const now = Date.parse('2026-11-11T10:00:00Z');
const entry = (displayId: string, name: string, link: TillDisplayEntry['link'], connected: boolean, lastSeenAt: string | null = null): TillDisplayEntry => ({
  display: { displayId, name, cashierId: 'c1', lastSeenAt, connected }, link,
});
const claim = (claimId: string, displayName: string, checkCode: string) => ({ claimId, displayName, checkCode, expiresAt: '2026-11-11T10:05:00Z' });
const codePhase = (claims: ReturnType<typeof claim>[] = []): PairingPhase => ({ phase: 'code', code: '482913', expiresAt: '2026-11-11T10:05:00Z', claims });

type Overrides = Partial<Omit<CustomerDisplaySettingsProps, 'pairing'>> & { phase?: PairingPhase; forgetError?: PairingError | null };
const element = ({ phase = { phase: 'idle' }, forgetError = null, ...props }: Overrides, handlers: Handlers) => (
  <>
    <CustomerDisplaySettings
      pairing={{ phase, forgetError }} displays={{ status: 'online', displays: [] }} formatTime={() => '10:05'}
      {...handlers} {...props}
    />
    <PortalHost />
  </>
);
type Handlers = ReturnType<typeof makeHandlers>;
const makeHandlers = () => ({
  onStartPairing: vi.fn(), onConfirm: vi.fn(), onDecline: vi.fn(), onCancelPairing: vi.fn(), onForget: vi.fn(),
});
const show = (overrides: Overrides = {}) => {
  const handlers = makeHandlers();
  const view = render(element(overrides, handlers));
  return { ...handlers, rerender: (next: Overrides) => view.rerender(element(next, handlers)) };
};
const text = (id: string) => screen.getByTestId(id).textContent;
const classes = (el: Element | null) => el?.getAttribute('data-class')?.split(' ') ?? [];
const disabled = (id: string) => screen.getByTestId(id).getAttribute('aria-disabled');
const type = (id: string, value: string) => fireEvent.change(screen.getByTestId(id), { target: { value } });
const value = (id: string) => (screen.getByTestId(id) as HTMLInputElement).value;
const twoClaims = () => codePhase([claim('k1', 'Counter', '4821'), claim('k2', 'Window', '9034')]);

describe('CustomerDisplaySettings', () => {
  it('Pair line D1', () => {
    show();
    const line = screen.getByText('Open the display page on another device, then enter a pairing code.');
    expect(line.compareDocumentPosition(screen.getByTestId('pairing-start')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('Pair line D2', () => {
    show({ phase: codePhase() });
    expect(text('pairing-code')).toBe('482913');
    expect(screen.getByText('Open the display page on another device, then enter a pairing code.')).toBeTruthy();
  });

  it('draws no display-page block without displayPageSlot', () => {
    show();
    expect(screen.queryByTestId('customer-display-page')).toBeNull();
  });

  it('draws the host displayPageSlot above Pair a display', () => {
    show({ displayPageSlot: <Text>Open pos.example.com/display on the display</Text> });
    const page = screen.getByTestId('customer-display-page');
    expect(page.textContent).toContain('Open pos.example.com/display on the display');
    expect(page.compareDocumentPosition(screen.getByText('Pair a display')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(page.contains(screen.getByText('Pair a display'))).toBe(false);
  });

  it('lists the displays with their states; Forget asks first, and only the dialog Forget forgets', () => {
    const { onForget } = show({ displays: { status: 'online', displays: [
      entry('d1', 'Counter', 'open', true), entry('d2', 'Window', 'connecting', true),
      entry('d3', 'Bar', 'closed', true), entry('d4', 'Patio', 'closed', false),
    ] } });
    expect(text('display-d1')).toContain('CounterConnected');
    expect(text('display-state-d2')).toBe('Connecting…');
    expect(text('display-state-d3')).toBe('Waiting for the display');
    expect(text('display-state-d4')).toBe('Offline');
    for (const id of ['d1', 'd2', 'd3', 'd4']) {
      expect(screen.queryByTestId(`forget-${id}`)).toBeNull();
      fireEvent.click(screen.getByTestId(`display-menu-${id}`));
      expect(text(`forget-${id}`)).toBe('Forget');
      fireEvent.click(screen.getByTestId(`display-menu-${id}`));
    }
    expect(screen.queryByText('No displays paired yet.')).toBeNull();

    fireEvent.click(screen.getByTestId('display-menu-d2'));
    fireEvent.click(screen.getByTestId('forget-d2'));
    expect(onForget).not.toHaveBeenCalled();
    expect(screen.getByText('Forget Window?')).toBeTruthy();
    expect(screen.getByText('It will need a new code to pair again.')).toBeTruthy();
    fireEvent.click(screen.getByTestId('forget-cancel-d2'));
    expect(onForget).not.toHaveBeenCalled();
    expect(screen.queryByText('Forget Window?')).toBeNull();

    fireEvent.click(screen.getByTestId('display-menu-d2'));
    fireEvent.click(screen.getByTestId('forget-d2'));
    fireEvent.click(screen.getByTestId('forget-confirm-d2'));
    expect(onForget).toHaveBeenCalledTimes(1);
    expect(onForget).toHaveBeenCalledWith('d2');
    expect(screen.queryByText('Forget Window?')).toBeNull();
  });

  it.each([
    [null, 'Not seen yet'],
    ['not a date', 'Not seen yet'],
    [59, 'Last seen just now'],
    [60, 'Last seen 1 minute ago'],
    [59 * 60 + 59, 'Last seen 59 minutes ago'],
    [60 * 60, 'Last seen 1 hour ago'],
    [23 * 3600 + 59 * 60, 'Last seen 23 hours ago'],
    [24 * 3600, 'Last seen 1 day ago'],
    [49 * 3600, 'Last seen 2 days ago'],
    [-10, 'Last seen just now'],
  ] as const)('last seen at age %s seconds reads "%s"', (age, sentence) => {
    vi.useFakeTimers({ now, toFake: ['Date'] });
    const lastSeenAt = typeof age === 'number' ? new Date(now - age * 1000).toISOString() : age;
    show({ displays: { status: 'online', displays: [entry('d2', 'Window', 'closed', false, lastSeenAt)] } });
    expect(text('display-last-seen-d2')).toBe(sentence);
  });

  it('places the state below the name and last seen in the same column, with the menu outside', () => {
    show({ displays: { status: 'online', displays: [entry('d2', 'Window', 'closed', false, '2026-11-11T09:00:00Z')] } });
    const name = screen.getByTestId('display-name-d2');
    const lastSeen = screen.getByTestId('display-last-seen-d2');
    const state = screen.getByTestId('display-state-d2');
    expect(lastSeen.parentElement).toBe(name.parentElement);
    expect(state.parentElement).toBe(name.parentElement);
    expect(classes(name.parentElement)).toContain('flex-1');
    expect(classes(name.parentElement)).not.toContain('flex-row');
    expect(name.nextElementSibling).toBe(lastSeen);
    expect(lastSeen.nextElementSibling).toBe(state);
    expect(name.parentElement?.contains(screen.getByTestId('display-menu-d2'))).toBe(false);
  });

  it('hides an old last-seen time until the live link closes', () => {
    vi.useFakeTimers({ now, toFake: ['Date'] });
    const seen = new Date(now - 2 * 3_600_000).toISOString();
    const { rerender } = show({ displays: { status: 'online', displays: [entry('d2', 'Window', 'open', true, seen)] } });
    expect(screen.queryByTestId('display-last-seen-d2')).toBeNull();
    rerender({ displays: { status: 'online', displays: [entry('d2', 'Window', 'closed', true, seen)] } });
    expect(text('display-last-seen-d2')).toBe('Last seen 2 hours ago');
  });

  it.each([
    ['open', 'bg-success'], ['connecting', 'bg-muted-foreground'], ['closed', 'bg-muted-foreground'],
  ] as const)('uses a %s link to choose the %s status dot', (link, dot) => {
    show({ displays: { status: 'online', displays: [entry('d2', 'Window', link, true)] } });
    expect(classes(screen.getByTestId('display-state-d2').firstElementChild)).toContain(dot);
  });

  it('names the menu button for its display', () => {
    show({ displays: { status: 'online', displays: [entry('d2', 'Window', 'closed', false)] } });
    expect(screen.getByRole('button', { name: 'Actions for Window' })).toBe(screen.getByTestId('display-menu-d2'));
  });

  it('gives the display menu a 44 by 44 px touch target', () => {
    show({ displays: { status: 'online', displays: [entry('d2', 'Window', 'closed', false)] } });
    const menu = classes(screen.getByTestId('display-menu-d2'));
    expect(menu).toContain('h-11');
    expect(menu).toContain('w-11');
    expect(menu).not.toContain('h-8');
    expect(menu).not.toContain('w-8');
  });

  it('updates the open Forget dialog when its display is renamed', () => {
    const counter = entry('d1', 'Counter', 'open', true);
    const { rerender, onForget } = show({ displays: { status: 'online', displays: [counter, entry('d2', 'Window', 'closed', false)] } });
    fireEvent.click(screen.getByTestId('display-menu-d2'));
    fireEvent.click(screen.getByTestId('forget-d2'));
    expect(screen.getByText('Forget Window?')).toBeTruthy();
    rerender({ displays: { status: 'online', displays: [counter, entry('d2', 'Front window', 'closed', false)] } });
    expect(screen.getByText('Forget Front window?')).toBeTruthy();
    expect(screen.queryByText('Forget Window?')).toBeNull();
    fireEvent.click(screen.getByTestId('forget-confirm-d2'));
    expect(onForget).toHaveBeenCalledExactlyOnceWith('d2');
  });

  it('closes the dialog without forgetting when its display leaves the list', () => {
    const counter = entry('d1', 'Counter', 'open', true);
    const { rerender, onForget } = show({ displays: { status: 'online', displays: [counter, entry('d2', 'Window', 'closed', false)] } });
    fireEvent.click(screen.getByTestId('display-menu-d2'));
    fireEvent.click(screen.getByTestId('forget-d2'));
    expect(screen.getByTestId('forget-dialog-d2')).toBeTruthy();
    rerender({ displays: { status: 'online', displays: [counter] } });
    expect(screen.queryByTestId('forget-dialog-d2')).toBeNull();
    expect(screen.queryByText('Forget Window?')).toBeNull();
    expect(onForget).not.toHaveBeenCalled();
  });

  it('draws a hairline only between display rows', () => {
    show({ displays: { status: 'online', displays: [entry('d1', 'Counter', 'open', true), entry('d2', 'Window', 'closed', false)] } });
    expect(classes(screen.getByTestId('display-d1'))).not.toContain('border-t');
    expect(classes(screen.getByTestId('display-d2'))).toContain('border-t');
  });

  it('updates last seen on the minute tick without new props', () => {
    vi.useFakeTimers({ now, toFake: ['Date', 'setInterval', 'clearInterval'] });
    show({ displays: { status: 'online', displays: [entry('d2', 'Window', 'closed', false, new Date(now).toISOString())] } });
    expect(text('display-last-seen-d2')).toBe('Last seen just now');
    act(() => { vi.advanceTimersByTime(60_000); });
    expect(text('display-last-seen-d2')).toBe('Last seen 1 minute ago');
  });

  it('shows the empty line with no displays', () => {
    show();
    expect(screen.getByText('No displays paired yet.')).toBeTruthy();
  });

  it.each([
    ['forbidden', 'Sign in as a cashier who can pair customer displays.'],
    ['limit', 'Too many pairing attempts. Try again in a few minutes.'],
    ['expired', 'The code expired. Start again for a new code.'],
    ['not_found', 'That display is no longer waiting. Ask it to enter the code again.'],
    ['device_refused', 'This till is not recognised by the store. Ask an admin to reset it.'],
    ['network', "Can't reach the store. Check the connection and try again."],
    ['server', "The store couldn't finish that. Try again."],
  ] as const)('idle with %s shows its message, and the button starts pairing', (error, message) => {
    const { onStartPairing } = show({ phase: { phase: 'idle', error } });
    expect(text('pairing-error')).toBe(message);
    fireEvent.click(screen.getByTestId('pairing-start'));
    expect(onStartPairing).toHaveBeenCalledTimes(1);
  });

  it('idle with no error shows no message; minting disables the button with a loader', () => {
    const { onStartPairing, rerender } = show();
    expect(screen.queryByTestId('pairing-error')).toBeNull();
    expect(disabled('pairing-start')).toBeNull();
    rerender({ phase: { phase: 'minting' } });
    expect(disabled('pairing-start')).toBe('true');
    expect(screen.getByTestId('pairing-start').querySelector('[role="progressbar"]')).not.toBeNull();
    fireEvent.click(screen.getByTestId('pairing-start'));
    expect(onStartPairing).not.toHaveBeenCalled();
  });

  it('shows the remaining time in the muted code panel by default', () => {
    vi.useFakeTimers({ now, toFake: ['Date', 'setInterval', 'clearInterval'] });
    const expiresAt = new Date(now + 10 * 60_000).toISOString();
    show({ phase: { phase: 'code', code: '482913', expiresAt, claims: [] }, formatTime: undefined });
    const panel = screen.getByTestId('pairing-code-panel');
    expect(classes(panel)).toContain('bg-muted');
    expect(panel.contains(screen.getByTestId('pairing-code'))).toBe(true);
    expect(panel.textContent).toContain('Enter this code on the display. It expires in 10 minutes.');
    act(() => { vi.advanceTimersByTime(9 * 60_000); });
    expect(panel.textContent).toContain('It expires in 1 minute.');
    act(() => { vi.advanceTimersByTime(31_000); });
    expect(panel.textContent).toContain('It expires in less than a minute.');
  });

  it('updates the countdown as a code goes from 90 to 70 to 59 seconds left', () => {
    vi.useFakeTimers({ now, toFake: ['Date', 'setInterval', 'clearInterval'] });
    const expiresAt = new Date(now + 90_000).toISOString();
    show({ phase: { phase: 'code', code: '482913', expiresAt, claims: [] }, formatTime: undefined });
    expect(text('pairing-code-panel')).toContain('It expires in 2 minutes.');
    act(() => { vi.advanceTimersByTime(20_000); });
    expect(text('pairing-code-panel')).toContain('It expires in 1 minute.');
    act(() => { vi.advanceTimersByTime(11_000); });
    expect(text('pairing-code-panel')).toContain('It expires in less than a minute.');
  });

  it('reads the clock when a code appears 50 seconds after the page mounted', () => {
    vi.useFakeTimers({ now, toFake: ['Date', 'setInterval', 'clearInterval'] });
    const { rerender } = show({ formatTime: undefined });
    act(() => { vi.advanceTimersByTime(50_000); });
    const expiresAt = new Date(Date.now() + 10 * 60_000).toISOString();
    rerender({ phase: { phase: 'code', code: '482913', expiresAt, claims: [] }, formatTime: undefined });
    expect(text('pairing-code-panel')).toContain('It expires in 10 minutes.');
  });

  it('code shows the code and its expiry from formatTime, waits for a display, and Cancel cancels', () => {
    const formatTime = vi.fn(() => '10:05 AM');
    const { onCancelPairing } = show({ phase: codePhase(), formatTime });
    expect(text('pairing-code')).toBe('482913');
    expect(formatTime).toHaveBeenCalledWith('2026-11-11T10:05:00Z');
    expect(screen.getByText('Enter this code on the display. Expires at 10:05 AM.')).toBeTruthy();
    expect(screen.getByText('Waiting for a display…')).toBeTruthy();
    expect(screen.queryByTestId('pairing-start')).toBeNull();
    fireEvent.click(screen.getByTestId('pairing-cancel'));
    expect(onCancelPairing).toHaveBeenCalledTimes(1);
  });

  it('a claim row shows its name and a labelled check code field; Confirm and Decline call back with its id', () => {
    const { onConfirm, onDecline } = show({ phase: twoClaims() });
    expect(screen.queryByText('Waiting for a display…')).toBeNull();
    expect(screen.getByText("Type the check code shown on your display. If a display you don't recognise asks to pair, decline it.")).toBeTruthy();
    expect(text('claim-k1')).toContain('Counter wants to pair. Type the check code it shows.');
    expect(screen.getByLabelText('Check code for Counter')).toBe(screen.getByTestId('check-input-k1'));
    type('check-input-k2', '9034');
    fireEvent.click(screen.getByTestId('confirm-k2'));
    expect(onConfirm).toHaveBeenCalledWith('k2');
    fireEvent.click(screen.getByTestId('decline-k1'));
    expect(onDecline).toHaveBeenCalledWith('k1');
  });

  it('K1: the till never shows the check code', () => {
    show({ phase: codePhase([claim('k1', 'Counter', '4821')]) });
    expect(document.body.textContent).not.toContain('4821');
    expect(screen.queryByTestId('check-k1')).toBeNull();
  });

  it('K2: a matching code, spaces ignored, confirms that claim and declines nothing', () => {
    const { onConfirm, onDecline } = show({ phase: twoClaims() });
    type('check-input-k1', ' 48 21 ');
    fireEvent.click(screen.getByTestId('confirm-k1'));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onConfirm).toHaveBeenCalledWith('k1');
    expect(onDecline).not.toHaveBeenCalled();
    expect(screen.queryByTestId('pairing-mismatch')).toBeNull();
  });

  it('K3: a code that does not match declines that claim, says so and empties the field', () => {
    const { onConfirm, onDecline } = show({ phase: twoClaims() });
    type('check-input-k1', '4812');
    fireEvent.click(screen.getByTestId('confirm-k1'));
    expect(onDecline).toHaveBeenCalledTimes(1);
    expect(onDecline).toHaveBeenCalledWith('k1');
    expect(onConfirm).not.toHaveBeenCalled();
    expect(text('pairing-mismatch')).toBe("That check code didn't match, so that display was refused. To pair your display, cancel and generate a new code.");
    expect(value('check-input-k1')).toBe('');
    expect(disabled('confirm-k1')).toBe('true');
  });

  it('K4: Confirm waits for a typed code', () => {
    const { onConfirm, onDecline } = show({ phase: twoClaims() });
    expect(disabled('confirm-k1')).toBe('true');
    type('check-input-k1', '   ');
    expect(disabled('confirm-k1')).toBe('true');
    fireEvent.click(screen.getByTestId('confirm-k1'));
    expect(onConfirm).not.toHaveBeenCalled();
    expect(onDecline).not.toHaveBeenCalled();
    type('check-input-k1', '4');
    expect(disabled('confirm-k1')).toBeNull();
  });

  it('K6: the mismatch notice clears when a new code shows, and when the code view is left', () => {
    const { rerender } = show({ phase: twoClaims() });
    type('check-input-k1', '0000');
    fireEvent.click(screen.getByTestId('confirm-k1'));
    expect(screen.getByTestId('pairing-mismatch')).toBeTruthy();
    rerender({ phase: twoClaims() });
    expect(screen.getByTestId('pairing-mismatch')).toBeTruthy();
    rerender({ phase: { phase: 'code', code: '771205', expiresAt: '2026-11-11T10:10:00Z', claims: [] } });
    expect(screen.queryByTestId('pairing-mismatch')).toBeNull();

    rerender({ phase: twoClaims() });
    type('check-input-k1', '0000');
    fireEvent.click(screen.getByTestId('confirm-k1'));
    expect(screen.getByTestId('pairing-mismatch')).toBeTruthy();
    rerender({ phase: { phase: 'minting' } });
    rerender({ phase: twoClaims() });
    expect(screen.queryByTestId('pairing-mismatch')).toBeNull();
  });

  it('K5: confirming keeps the claims on screen with their fields and buttons disabled', () => {
    const { onConfirm, onDecline, rerender } = show({ phase: twoClaims() });
    type('check-input-k1', '4821');
    type('check-input-k2', '9034');
    rerender({ phase: { phase: 'confirming', claimId: 'k1' } });
    expect(value('check-input-k1')).toBe('4821');
    for (const id of ['check-input-k1', 'check-input-k2']) expect(screen.getByTestId(id).hasAttribute('readonly')).toBe(true);
    for (const id of ['confirm-k1', 'decline-k1', 'confirm-k2', 'decline-k2']) expect(disabled(id)).toBe('true');
    fireEvent.click(screen.getByTestId('confirm-k2'));
    fireEvent.click(screen.getByTestId('decline-k1'));
    expect(onConfirm).not.toHaveBeenCalled();
    expect(onDecline).not.toHaveBeenCalled();
    rerender({ phase: { phase: 'idle' } });
    expect(screen.queryByTestId('claim-k1')).toBeNull();
    expect(text('pairing-start')).toBe('Generate pairing code');
  });

  it('K7: the mismatch notice is announced as an alert', () => {
    show({ phase: twoClaims() });
    type('check-input-k1', '0000');
    fireEvent.click(screen.getByTestId('confirm-k1'));
    expect(screen.getByRole('alert')).toBe(screen.getByTestId('pairing-mismatch'));
  });

  it('K8: each field is named for its display', () => {
    show({ phase: codePhase([claim('k1', 'Counter', '4821'), claim('k2', 'Bar', '9034')]) });
    expect(screen.getByLabelText('Check code for Counter')).toBe(screen.getByTestId('check-input-k1'));
    expect(screen.getByLabelText('Check code for Bar')).toBe(screen.getByTestId('check-input-k2'));
  });

  it.each(['482', '48210'])('K9: %s, a prefix or an extension of the check code, declines and never confirms', (typedCode) => {
    const { onConfirm, onDecline } = show({ phase: twoClaims() });
    type('check-input-k1', typedCode);
    fireEvent.click(screen.getByTestId('confirm-k1'));
    expect(onDecline).toHaveBeenCalledExactlyOnceWith('k1');
    expect(onConfirm).not.toHaveBeenCalled();
  });

  // Enter in the field is RN-web's submitEditing.
  it('K10: Enter after the right code confirms that claim once', () => {
    const { onConfirm, onDecline } = show({ phase: twoClaims() });
    type('check-input-k2', '9034');
    fireEvent.keyDown(screen.getByTestId('check-input-k2'), { key: 'Enter' });
    expect(onConfirm).toHaveBeenCalledExactlyOnceWith('k2');
    expect(onDecline).not.toHaveBeenCalled();
  });

  it('K11: Enter does nothing with an empty field, or while confirming', () => {
    const { onConfirm, onDecline, rerender } = show({ phase: twoClaims() });
    fireEvent.keyDown(screen.getByTestId('check-input-k1'), { key: 'Enter' });
    type('check-input-k2', '   ');
    fireEvent.keyDown(screen.getByTestId('check-input-k2'), { key: 'Enter' });
    expect(onConfirm).not.toHaveBeenCalled();
    expect(onDecline).not.toHaveBeenCalled();

    type('check-input-k1', '4821');
    type('check-input-k2', '0000');
    rerender({ phase: { phase: 'confirming', claimId: 'k1' } });
    fireEvent.keyDown(screen.getByTestId('check-input-k1'), { key: 'Enter' });
    fireEvent.keyDown(screen.getByTestId('check-input-k2'), { key: 'Enter' });
    expect(onConfirm).not.toHaveBeenCalled();
    expect(onDecline).not.toHaveBeenCalled();
  });

  it('O1: "Pair a display" comes before "Paired displays", as in WCPOS v2', () => {
    show({ displays: { status: 'online', displays: [entry('d1', 'Counter', 'open', true)] } });
    const pair = screen.getByText('Pair a display');
    const paired = screen.getByText('Paired displays');
    expect(pair.compareDocumentPosition(paired) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('O2: the status line comes before both groups', () => {
    show({ displays: { status: 'paused', displays: [], pauseReason: 'device_refused' } });
    const status = screen.getByTestId('customer-display-status');
    for (const title of ['Pair a display', 'Paired displays']) {
      expect(status.compareDocumentPosition(screen.getByText(title)) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
  });

  it('forgetError shows its message under the list', () => {
    show({ forgetError: 'not_found', displays: { status: 'online', displays: [entry('d1', 'Counter', 'open', true)] } });
    expect(text('forget-error')).toBe('That display is no longer waiting. Ask it to enter the code again.');
    expect(screen.getByTestId('display-d1').compareDocumentPosition(screen.getByTestId('forget-error')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it.each([
    ['offline', "Can't reach the store. Open displays keep showing the sale; new connections wait."],
    ['paused', 'Sign in as a cashier who can pair customer displays.'],
  ] as const)('the %s status shows its line', (status, line) => {
    show({ displays: { status, displays: [] } });
    expect(text('customer-display-status')).toBe(line);
  });

  it('C1: paused with device_refused says the store does not recognise this till', () => {
    show({ displays: { status: 'paused', displays: [], pauseReason: 'device_refused' } });
    expect(text('customer-display-status')).toBe('This till is not recognised by the store. Ask an admin to reset it.');
  });

  it.each([['forbidden'], ['signed_out'], [null], [undefined]] as const)('C2: paused with pauseReason %s shows the sign-in line', (pauseReason) => {
    show({ displays: { status: 'paused', displays: [], ...(pauseReason === undefined ? {} : { pauseReason }) } });
    expect(text('customer-display-status')).toBe('Sign in as a cashier who can pair customer displays.');
  });

  it.each(['online', 'closed'] as const)('the %s status shows no line', (status) => {
    show({ displays: { status, displays: [] } });
    expect(screen.queryByTestId('customer-display-status')).toBeNull();
  });
});
