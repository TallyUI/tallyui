import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { PortalHost } from '@tallyui/primitives';
import { LinePopover } from '../sale/line-popover';
import { QuantityKeypad, type QuantityKeypadProps } from '../sale/quantity-keypad';
import { renderedClasses } from './fiber';

vi.mock('react-native', async (importOriginal) => ({
  ...await importOriginal<typeof import('react-native')>(),
  useWindowDimensions: () => ({ width: 1280, height: 800, scale: 1, fontScale: 1 }),
}));

afterEach(cleanup);

function deferred() {
  let resolve!: (message: string | null) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<string | null>((res, rej) => { resolve = res; reject = rej; });
  return {
    promise,
    settle: (message: string | null) => act(async () => { resolve(message); await promise; }),
    fail: () => act(async () => { reject(new Error('Offline')); await promise.catch(() => {}); }),
  };
}

const trigger = () => screen.getByRole('button', { name: 'Edit quantity of Shirt' });
const open = () => fireEvent.click(trigger());
const click = (id: string) => fireEvent.click(screen.getByTestId(`count-popover-${id}`));
const key = (key: string) => fireEvent.keyDown(document, { key });
const type = (digits: string) => [...digits].forEach((digit) => click(`keypad-key-${digit}`));

function setup(initial: number, commit: QuantityKeypadProps['onCommit'] = () => null, disabled = false) {
  const onCommit = vi.fn(commit);
  const onRefused = vi.fn();
  const ui = (value: number) => <>
    <QuantityKeypad name="Shirt" value={value} onCommit={onCommit} onRefused={onRefused} disabled={disabled} className="w-full" />
    <PortalHost />
  </>;
  const { rerender, unmount } = render(ui(initial));
  open();
  function check(panel: number | null, box: number, writes: number[]) {
    expect(screen.getByTestId('count-popover-trigger-value').textContent).toBe(String(box));
    if (panel === null) {
      // The panel may still be fading out, but its overlay goes away on close.
      expect(screen.queryByTestId('count-popover-overlay')).toBeNull();
    } else {
      const dialog = screen.getByRole('dialog', { name: 'Quantity for Shirt' });
      expect(within(dialog).getByTestId('count-popover-qty-value').textContent).toBe(String(panel));
    }
    expect(onCommit.mock.calls).toEqual(writes.map((n) => [n]));
  }
  return { check, onRefused, update: (value: number) => rerender(ui(value)), unmount };
}

it('Q1: + writes at once and shows the step before it settles', async () => {
  const write = deferred();
  const { check } = setup(3, () => write.promise);
  check(3, 3, []);
  expect(screen.queryByTestId('count-popover-keypad-key-decimal')).toBeNull();
  click('step-up');
  check(4, 3, [4]);
  await write.settle(null);
  check(4, 3, [4]);
});

it('Q2: − steps from one to zero without Remove', () => {
  const { check } = setup(1);
  expect(screen.queryByRole('button', { name: 'Remove' })).toBeNull();
  click('step-down');
  check(0, 1, [0]);
  expect(screen.queryByRole('button', { name: 'Remove' })).toBeNull();
});

it('Q3: zero disables − and ignores ArrowDown', () => {
  const { check } = setup(0);
  expect(screen.getByTestId('count-popover-step-down').getAttribute('aria-disabled')).toBe('true');
  click('step-down');
  key('ArrowDown');
  check(0, 0, []);
});

it('Q4: an oversold count can step up but not down', () => {
  const { check } = setup(-2);
  check(-2, -2, []);
  click('step-up');
  expect(screen.getByTestId('count-popover-step-down').getAttribute('aria-disabled')).toBe('true');
  click('step-down');
  check(-1, -2, [-1]);
});

it('Q5: Done writes a typed zero and closes', () => {
  const { check } = setup(5);
  type('0');
  check(0, 5, []);
  click('done');
  check(null, 5, [0]);
});

it('Q6: pressing outside writes the typed count and closes', async () => {
  const write = deferred();
  const { check } = setup(5, () => write.promise);
  type('12');
  check(12, 5, []);
  click('overlay');
  check(null, 5, [12]);
  await write.settle(null);
  check(null, 5, [12]);
});

it('Q7: Escape discards the typed count', () => {
  const { check } = setup(5);
  type('12');
  check(12, 5, []);
  key('Escape');
  check(null, 5, []);
});

it('Q8: Done skips an unchanged count and an empty entry', () => {
  const { check } = setup(5);
  type('5');
  check(5, 5, []);
  click('done');
  check(null, 5, []);
  open();
  check(5, 5, []);
  click('done');
  check(null, 5, []);
});

it('Q9: a refused step restores the count and shows the message', async () => {
  const write = deferred();
  const { check, onRefused } = setup(3, () => write.promise);
  click('step-up');
  check(4, 3, [4]);
  await write.settle('No more stock');
  check(3, 3, [4]);
  expect(screen.getByRole('alert').textContent).toBe('No more stock');
  expect(onRefused.mock.calls).toEqual([]);
});

it('Q10: rejection and a synchronous throw both restore the count with the general refusal', async () => {
  const write = deferred();
  const commit = vi.fn<QuantityKeypadProps['onCommit']>(() => { throw new Error('Offline'); });
  const { check } = setup(3, commit.mockImplementationOnce(() => write.promise));
  const refusal = 'The store refused this value. Nothing was saved.';
  click('step-up');
  check(4, 3, [4]);
  await write.fail();
  check(3, 3, [4]);
  expect(screen.getByRole('alert').textContent).toBe(refusal);
  click('step-up');
  check(3, 3, [4, 4]);
  expect(screen.getByRole('alert').textContent).toBe(refusal);
});

it('Q11: refusing the first of two fast steps leaves the second in place', async () => {
  const first = deferred();
  const second = deferred();
  const { check } = setup(3, (n) => n === 4 ? first.promise : second.promise);
  click('step-up');
  click('step-up');
  check(5, 3, [4, 5]);
  await first.settle('Refused');
  check(5, 3, [4, 5]);
  await second.settle(null);
  check(5, 3, [4, 5]);
});

it('Q12: the stored value catches up and the next step starts there', async () => {
  const write = deferred();
  const { check, update } = setup(3, (n) => n === 4 ? write.promise : null);
  click('step-up');
  await write.settle(null);
  update(4);
  check(4, 4, [4]);
  click('step-up');
  check(5, 4, [4, 5]);
});

it('Q13: a changed value wins once no step is in flight', async () => {
  const write = deferred();
  const { check, update } = setup(3, () => write.promise);
  click('step-up');
  await write.settle(null);
  update(4);
  check(4, 4, [4]);
  update(3);
  check(3, 3, [4]);
  click('step-up');
  check(4, 3, [4, 4]);
});

it('Q14: the first stored value leaves a second pending step visible', async () => {
  const first = deferred();
  const second = deferred();
  const { check, update } = setup(3, (n) => n === 4 ? first.promise : second.promise);
  click('step-up');
  click('step-up');
  check(5, 3, [4, 5]);
  await first.settle(null);
  update(4);
  check(5, 4, [4, 5]);
  await second.settle(null);
  check(5, 4, [4, 5]);
});

it('Q15: Done closes before a refusal and passes the message to the host', async () => {
  const write = deferred();
  const { check, onRefused } = setup(5, () => write.promise);
  type('12');
  check(12, 5, []);
  click('done');
  check(null, 5, [12]);
  await write.settle('Refused');
  check(null, 5, [12]);
  expect(onRefused.mock.calls).toEqual([['Refused']]);
});

it('Q16: Escape sends a late step refusal to the host once', async () => {
  const write = deferred();
  const { check, onRefused } = setup(3, () => write.promise);
  click('step-up');
  check(4, 3, [4]);
  key('Escape');
  check(null, 3, [4]);
  await write.settle('Refused');
  check(null, 3, [4]);
  expect(onRefused.mock.calls).toEqual([['Refused']]);
});

it('Q17: ArrowUp and ArrowDown step the shown count', () => {
  const { check } = setup(3);
  key('ArrowUp');
  check(4, 3, [4]);
  key('ArrowDown');
  check(3, 3, [4, 3]);
});

it('Q18: disabled is announced and pressing the box does not open it', () => {
  const { check } = setup(3, () => null, true);
  expect(trigger().getAttribute('aria-disabled')).toBe('true');
  expect(renderedClasses(trigger())).toEqual(expect.arrayContaining(['w-full', 'opacity-50']));
  expect(screen.queryByRole('dialog')).toBeNull();
  check(null, 3, []);
});

it('Q19: reopening with a step in flight shows the stored value', async () => {
  const write = deferred();
  const { check, onRefused, unmount } = setup(3, () => write.promise);
  click('step-up');
  check(4, 3, [4]);
  key('Escape');
  check(null, 3, [4]);
  open();
  check(3, 3, [4]);
  unmount();
  await write.settle('Refused');
  expect(onRefused.mock.calls).toEqual([['Refused']]);
});

it('S12: a step refused by a promise restores the stored count, also after typing', async () => {
  const write = deferred();
  const { check } = setup(10, () => write.promise);
  type('5');
  click('step-up');
  check(6, 10, [6]);
  await write.settle('Refused');
  check(10, 10, [6]);
  expect(screen.getByRole('alert').textContent).toBe('Refused');
  click('done');
  check(null, 10, [6]);
});

it.each([
  ['returned', () => 'Refused', 'Refused'],
  ['thrown', () => { throw new Error('Offline'); }, 'The store refused this value. Nothing was saved.'],
])('a refusal %s at once leaves the typed count, less one after −', (_, commit, message) => {
  const { check } = setup(10, commit);
  type('5');
  click('step-up');
  check(5, 10, [6]);
  expect(screen.getByRole('alert').textContent).toBe(message);
  click('step-down');
  check(4, 10, [6, 4]);
  expect(screen.getByRole('alert').textContent).toBe(message);
});

it('LinePopover and QuantityKeypad close each other when opened together', () => {
  const onApply = vi.fn(() => null);
  const onCommit = vi.fn(() => null);
  render(<>
    <LinePopover kind="quantity" lineName="Mug" currency="EUR" value={1} commit="close" onApply={onApply} />
    <QuantityKeypad name="Shirt" value={3} onCommit={onCommit} />
    <PortalHost />
  </>);
  const cart = screen.getByTestId('quantity-popover-trigger');
  fireEvent.click(cart);
  key('ArrowUp');
  expect(screen.getByTestId('quantity-popover-qty-value').textContent).toBe('1');
  open();
  expect(screen.queryByTestId('quantity-popover')).toBeNull();
  type('5');
  expect(screen.getByTestId('count-popover-qty-value').textContent).toBe('5');
  fireEvent.click(cart);
  expect(screen.queryByTestId('count-popover')).toBeNull();
  expect(screen.getByTestId('count-popover-trigger-value').textContent).toBe('3');
  expect(screen.getByTestId('quantity-popover-qty-value').textContent).toBe('1');
  expect(onApply.mock.calls).toEqual([]);
  expect(onCommit.mock.calls).toEqual([[5]]);
});
