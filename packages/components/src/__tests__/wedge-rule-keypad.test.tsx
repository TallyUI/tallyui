import { useState } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useWedgeRule } from '@tallyui/pos';
import { PortalHost } from '@tallyui/primitives';
import { LinePopover } from '../sale/line-popover';

vi.mock('react-native', async (importOriginal) => ({
  ...await importOriginal<typeof import('react-native')>(),
  useWindowDimensions: () => ({ width: 1280, height: 800, scale: 1, fontScale: 1 }),
}));
beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

// id, wait, press and scan as in scan-closes-keypad.test.tsx.
const id = (name: string) => screen.getByTestId(name);
const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
function press(key: string) {
  const target = document.activeElement ?? document.body;
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
  act(() => { target.dispatchEvent(event); });
  if (key === 'Enter' && !event.defaultPrevented && (target.tagName === 'BUTTON' || target.getAttribute('role') === 'button')) fireEvent.click(target);
}
const scan = (code: string) => [...code, 'Enter'].forEach((key) => { press(key); wait(4); });

function Rule() {
  useWedgeRule({ minChars: 4 });
  return null;
}
function Line() {
  const [quantity, setQuantity] = useState(1);
  return <LinePopover kind="quantity" lineName="Shirt" currency="EUR" value={quantity} commit="close" onApply={(next) => { setQuantity(next); return null; }} />;
}

it.each([
  ['with useWedgeRule at 4 closes the keypad and leaves the quantity', true, '1'],
  ['without the hook is typed, and Enter sets the quantity (#3378)', false, '4711'],
])('a scan of 4711 %s', (_title, rule, quantity) => {
  render(<>{rule && <Rule />}<Line /><PortalHost /></>);
  act(() => id('quantity-popover-trigger').focus());
  fireEvent.click(id('quantity-popover-trigger'));
  wait(300);
  expect(screen.queryByTestId('quantity-popover-panel')).not.toBeNull();
  scan('4711');
  wait(1000);
  expect(screen.queryByTestId('quantity-popover-panel')).toBeNull();
  expect(id('quantity-popover-trigger-value').textContent).toBe(quantity);
});
