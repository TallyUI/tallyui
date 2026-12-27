import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { AccessibilityInfo, BackHandler, Platform } from 'react-native';
import { afterEach, expect, it, vi } from 'vitest';
import { PortalHost } from '@tallyui/primitives';
import { LinePopover } from '../sale/line-popover';
import { QuantityKeypad } from '../sale/quantity-keypad';

const phone = { width: 390, height: 844, scale: 1, fontScale: 1 };
const wide = { ...phone, width: 1280, height: 800 };
let dimensions = phone;
vi.mock('react-native', async (importOriginal) => ({
  ...await importOriginal<typeof import('react-native')>(),
  useWindowDimensions: () => dimensions,
}));

const platform = Platform as { OS: string };
const original = platform.OS;
afterEach(() => {
  cleanup();
  platform.OS = original;
  vi.restoreAllMocks();
});

const tooLarge = 'That number is too large. Nothing was changed.';
const entries = ['none', 'unchanged', 'valid', 'too large', 'refused'] as const;
const digits = { none: '', unchanged: '2', valid: '5', 'too large': '1234567890123', refused: '5' };

// Each row follows the five entries above. Only a message in the keypad keeps it open.
const skipWrite = { call: false, keypad: null, host: null };
const write = { call: true, keypad: null, host: null };
const lineConfirm = [skipWrite, skipWrite, write, { ...skipWrite, keypad: tooLarge }, { ...write, keypad: 'No' }];
const countConfirm = [skipWrite, skipWrite, write, { ...skipWrite, keypad: tooLarge }, { ...write, host: 'No' }];
const saveOnClose = [skipWrite, skipWrite, write, { ...skipWrite, host: tooLarge }, { ...write, host: 'No' }];
const discard = [skipWrite, skipWrite, skipWrite, skipWrite, skipWrite];

const surfaces = [
  { kind: 'quantity', commit: 'close', stored: 2, typed: 5, ways: {
    confirm: lineConfirm, enter: lineConfirm, scrim: saveOnClose, focus: saveOnClose, another: saveOnClose,
    escape: discard, back: discard, action: discard,
  } },
  { kind: 'price', commit: 'close', stored: 200, typed: 500, ways: {
    confirm: lineConfirm, enter: lineConfirm, scrim: saveOnClose, focus: saveOnClose, another: saveOnClose,
    escape: discard, back: discard, action: discard,
  } },
  { kind: 'quantity', commit: 'apply', stored: 2, typed: 5, ways: {
    confirm: lineConfirm, enter: lineConfirm, scrim: discard, focus: discard, another: discard,
    escape: discard, back: discard, cancel: discard, action: discard,
  } },
  { kind: 'price', commit: 'apply', stored: 200, typed: 500, ways: {
    confirm: lineConfirm, enter: lineConfirm, scrim: discard, focus: discard, another: discard,
    escape: discard, back: discard, cancel: discard, action: discard,
  } },
  { kind: 'count', commit: 'close', stored: 2, typed: 5, ways: {
    confirm: countConfirm, enter: countConfirm, scrim: saveOnClose, focus: saveOnClose, another: saveOnClose,
    escape: discard, back: discard,
  } },
] as const;

for (const { kind, commit, stored, typed, ways } of surfaces) {
  for (const [look, size] of Object.entries({ wide, phone })) {
    for (const [way, outcomes] of Object.entries(ways)) {
      for (const [index, entry] of entries.entries()) {
        const expected = outcomes[index];
        it(`${kind} ${commit} ${look} ${entry} via ${way}`, async () => {
          dimensions = size;
          vi.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
          if (way === 'back') platform.OS = 'android';
          const back = vi.spyOn(BackHandler, 'addEventListener').mockReturnValue({ remove: vi.fn() });
          const apply = vi.fn(() => entry === 'refused' ? 'No' : null);
          const host = vi.fn();
          const action = vi.fn();
          const second = vi.fn(() => null);
          const other = kind === 'price' ? 'quantity' : 'price';
          render(<>
            {kind === 'count' ? <QuantityKeypad name="Shirt" value={stored} onCommit={apply} onRefused={host} />
              : <LinePopover kind={kind} commit={commit} lineName="Shirt" currency="EUR" value={stored}
                onApply={apply} onCloseRefused={host} actions={[{ id: 'edit', label: 'Edit', onPress: action }]} />}
            {way === 'another' && <LinePopover kind={other} commit="close" lineName="Mug" currency="EUR"
              value={800} onApply={second} />}
            <button data-testid="outside" />
            <PortalHost />
          </>);
          const click = (part: string) => fireEvent.click(screen.getByTestId(`${kind}-popover-${part}`));
          click('trigger');
          const panel = await screen.findByTestId(`${kind}-popover-panel`);
          for (const key of digits[entry]) {
            if (way === 'back') click(`keypad-key-${key}`);
            else { vi.setSystemTime(Date.now() + 40); fireEvent.keyDown(document, { key }); }
          }
          vi.useRealTimers();
          if (entry !== 'none') {
            const value = kind !== 'price' && commit === 'close' ? 'qty-value' : 'value';
            expect(screen.getByTestId(`${kind}-popover-${value}`).textContent).toBe(digits[entry]);
          }
          expect(apply).not.toHaveBeenCalled();
          switch (way) {
            case 'confirm': click(commit === 'close' ? 'done' : 'apply'); break;
            case 'enter': fireEvent.keyDown(document.activeElement!, { key: 'Enter' }); break;
            case 'scrim': click('overlay'); break;
            case 'focus': act(() => screen.getByTestId('outside').focus()); break;
            case 'another': fireEvent.click(screen.getByTestId(`${other}-popover-trigger`)); break;
            case 'escape': fireEvent.keyDown(panel, { key: 'Escape' }); break;
            case 'back': {
              const [name, press] = back.mock.calls.at(-1)!;
              expect(name).toBe('hardwareBackPress');
              act(() => { expect(press()).toBe(true); });
              break;
            }
            case 'cancel': click('cancel'); break;
            case 'action': click('action-edit'); break;
          }

          if (expected.keypad) {
            expect(screen.getByTestId(`${kind}-popover-panel`)).toBe(panel);
            expect(within(panel).getByRole('alert').textContent).toBe(expected.keypad);
          } else {
            await waitFor(() => expect(screen.queryByTestId(`${kind}-popover`)).toBeNull());
          }
          if (way === 'another') {
            expect(await screen.findByTestId(`${other}-popover`)).toBeTruthy();
            expect(second).not.toHaveBeenCalled();
          }
          expect(apply.mock.calls).toEqual(expected.call ? [[typed]] : []);
          expect(host.mock.calls).toEqual(expected.host ? [[expected.host]] : []);
          expect(action.mock.calls).toEqual(way === 'action' ? [[]] : []);
        });
      }
    }
  }
}
