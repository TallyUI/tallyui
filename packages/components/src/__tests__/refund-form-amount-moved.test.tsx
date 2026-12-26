import { Activity, Fragment, StrictMode, Suspense, use, useState, type ComponentProps, type ComponentType, type ReactNode } from 'react';
import { AccessibilityInfo, Animated } from 'react-native';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { formatMoney, MoneyFormatProvider } from '@tallyui/core';
import type { RefundQuote, RefundSelection } from '@tallyui/pos';
import { PortalHost } from '@tallyui/primitives';
import { RefundForm, type RefundFormProps } from '../order/refund-form';
import { LinePopover } from '../sale/line-popover';
import type { Button } from '../ui/button';
import { quantityBox } from './refund-quantity';

vi.mock('react-native', async (importOriginal) => ({
  ...await importOriginal<typeof import('react-native')>(),
  useWindowDimensions: () => ({ width: 1280, height: 800, scale: 1, fontScale: 1 }),
}));

// The Confirm press guard (refund-form-confirm-guard.test.tsx) reads this clock; here it moves 1 s per read so every Confirm press lands after the guard.
vi.mock('../lib/clock', () => { let now = 0; return { monotonicNow: () => (now += 1000) }; });

// Every render's Confirm and refund buttons, for the tests that press one the screen no longer offers.
const confirmButtons: ComponentProps<typeof Button>[] = [];
const submitButtons: ComponentProps<typeof Button>[] = [];
vi.mock('../ui/button', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../ui/button')>();
  return { ...actual, Button: (props: ComponentProps<typeof Button>) => {
    if (props.testID === 'refund-confirm') confirmButtons.push(props);
    if (props.testID === 'refund-submit') submitButtons.push(props);
    return <actual.Button {...props} />;
  } };
});

beforeEach(() => { confirmButtons.length = submitButtons.length = 0; render(<PortalHost />); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

// 4.00 a shirt and 6.00 a mug, tax included, and 5.00 of shipping.
const shirt = { id: 'a', name: 'Shirt', quantity: 3, totalMinor: 1000, taxMinor: 200 };
const mug = { id: 'b', name: 'Mug', quantity: 2, totalMinor: 1000, taxMinor: 200 };
const fixture = {
  lines: [shirt, mug], refunds: [], refundedMinor: 0, refundableShippingMinor: 500,
  currency: 'EUR', orderReference: '1042', orderTotalMinor: 2900,
};
const card = { title: 'Card', available: true };
const cheaper = { lines: [{ ...shirt, totalMinor: 500, taxMinor: 100 }, mug] };
const shippingGone = { refundableShippingMinor: 0 };

const eur = (minor: number) => formatMoney({ amount: minor, currency: 'EUR' });
const asks = (minor: number) => `Refund ${eur(minor)} for Order #1042?`;
const was = (from: number, to: number) => `The refund was ${eur(from)} when you pressed Refund. It is now ${eur(to)}. Check it, then refund again.`;
const CHANGED = 'This refund changed while you were confirming it. Check it, then refund again.';
const text = (testID: string) => screen.queryByTestId(testID)?.textContent;
const sentence = () => text('refund-moved');
const stepOpen = () => screen.queryByRole('alertdialog') !== null;
const press = () => fireEvent.click(screen.getByTestId('refund-submit'));
const pressConfirm = () => act(async () => { fireEvent.click(screen.getByTestId('refund-confirm')); });
const confirmDisabled = () => (screen.getByTestId('refund-confirm') as HTMLButtonElement).disabled;
const change = (testID: string, value: string) => fireEvent.change(screen.getByTestId(testID), { target: { value } });
const keypadOpen = () => screen.queryByTestId('count-popover-overlay') !== null;
const type = (id: string, digits: string) => {
  fireEvent.click(quantityBox(id));
  expect(keypadOpen()).toBe(true);
  for (const digit of digits) fireEvent.click(screen.getByTestId(`count-popover-keypad-key-${digit}`));
};
const enter = (id: string, digits: string) => { type(id, digits); fireEvent.click(screen.getByTestId('count-popover-done')); };
type Quote = Omit<RefundQuote, 'selectionKey'>;
const ready = (totalMinor: number): Quote => ({ status: 'ready', totalMinor,
  lines: [{ orderLineId: 'a', quantity: 2, netMinor: totalMinor - 700, taxMinor: 200, stockOnly: false }] });

/** Two shirts and the shipping chosen, 13.00, with a reason; `quoted` prices it through the store. */
function setup({ Wrap = Fragment, shipping = '5.00', quoted, ...first }: {
  Wrap?: ComponentType<{ children: ReactNode }> | typeof Fragment | typeof StrictMode; shipping?: string; quoted?: Quote;
} & Partial<RefundFormProps> = {}) {
  const onConfirm = vi.fn();
  const onSelectionChange = vi.fn<(selection: RefundSelection) => void>();
  let props: RefundFormProps = { ...fixture, lineLayout: 'table', onConfirm, onCancel: vi.fn(), onSelectionChange, ...first };
  const ui = () => <Wrap><RefundForm {...props} /></Wrap>;
  const { rerender } = render(ui());
  const set = (next: Partial<RefundFormProps>) => { props = { ...props, ...next }; rerender(ui()); };
  const quote = (next: Quote) => set({ quote: { selectionKey: onSelectionChange.mock.lastCall![0].selectionKey, ...next } });
  change('refund-reason', 'Damaged');
  if (shipping) change('refund-shipping', shipping);
  enter('a', '2');
  if (quoted) quote(quoted);
  return { onConfirm: props.onConfirm as typeof onConfirm, set, quote };
}
type Form = ReturnType<typeof setup>;

function openStep(totalMinor = 1300) {
  press();
  expect(text('refund-confirm-text')).toBe(asks(totalMinor));
}

/** The step is closed, nothing was sent, and the form says `message` (undefined: nothing about a change). */
function closed({ onConfirm }: Form, message?: string) {
  expect(stepOpen()).toBe(false);
  expect(sentence()).toBe(message);
  expect(onConfirm).not.toHaveBeenCalled();
}

async function sends({ onConfirm }: Form, totalMinor: number, more: object = {}) {
  openStep(totalMinor);
  expect(sentence()).toBeUndefined();
  await pressConfirm();
  expect(onConfirm).toHaveBeenCalledTimes(1);
  expect(onConfirm.mock.calls[0]![0]).toMatchObject({ totalMinor, ...more });
}

/** Row 1: the step was open at 13.00 when another refund took the shipping. */
function moved(first: Parameters<typeof setup>[0] = {}) {
  const form = setup(first);
  openStep();
  form.set(shippingGone);
  closed(form, was(1300, 800));
  return form;
}

it.each([['plain', Fragment], ['StrictMode', StrictMode]])('rows 1, 22: shipping refunded elsewhere closes the step and says both amounts (%s)', async (_, Wrap) => {
  const form = moved({ Wrap });
  expect(screen.getByTestId('refund-moved').getAttribute('role')).toBe('alert');
  expect(text('refund-submit')).toBe(`Refund ${eur(800)} in cash`);
  await sends(form, 800, { lines: [{ orderLineId: 'a', quantity: 2, restock: true }], shippingMinor: 0 });
});

it('row 1: a press that reaches Confirm in the render that saw the change sends nothing', async () => {
  const form = setup();
  openStep();
  confirmButtons.length = 0;
  form.set(shippingGone);
  const pressed = confirmButtons[0]!;
  expect(pressed.disabled).toBe(true);
  await act(async () => { await (pressed.onPress as unknown as () => Promise<void>)(); });
  closed(form, was(1300, 800));
});

it('row 2: a second change keeps the agreed amount and shows the newest', () => {
  const form = moved();
  form.set(cheaper);
  closed(form, was(1300, 400));
});

it('row 3: the figures coming back take the sentence away and leave the step closed', () => {
  const form = moved();
  form.set({ refundableShippingMinor: 500 });
  closed(form);
});

it.each<[string, Parameters<typeof setup>[0], Partial<RefundFormProps>, string, string]>([
  ['row 4: less shipping left than typed', {}, { refundableShippingMinor: 300 }, 'refund-invalid', `Shipping can be at most ${eur(300)}.`],
  ['row 5: more already refunded', {}, { refundedMinor: 2000 }, 'refund-invalid', `You can refund at most ${eur(900)}.`],
  ['row 6: the only chosen line gone', { shipping: '' }, { lines: [mug] }, 'refund-invalid', 'Choose something to refund.'],
  ['row 8: the only payment allowed gone', { originalMethod: { ...card, only: true } }, { originalMethod: { ...card, available: false, only: true } },
    'refund-method-unavailable', 'Original payment method refunds are unavailable for this order.'],
])("%s closes the step with the form's own message", (_, first, next, testID, message) => {
  const form = setup(first);
  openStep(first!.shipping === '' ? 800 : 1300);
  form.set(next);
  closed(form);
  expect(text(testID)).toBe(message);
});

it('row 6: a chosen line gone with shipping left says both amounts', () => {
  const form = setup();
  openStep();
  form.set({ lines: [mug] });
  closed(form, was(1300, 500));
});

it('row 7: the same total going out another way closes the step too', () => {
  const form = setup({ originalMethod: card });
  openStep();
  form.set({ originalMethod: { ...card, available: false } });
  closed(form, CHANGED);
  expect(text('refund-submit')).toBe(`Refund ${eur(1300)} in cash`);
});

// The form's own figure is 13.00, so 12.90 also shows that the estimate drawn meanwhile is not judged.
it.each([[1300, Fragment], [1290, Fragment], [1290, StrictMode]])('rows 9, 22: a quote of %i asked for again and unchanged leaves the step alone', async (totalMinor, Wrap) => {
  const form = setup({ Wrap, quoted: ready(totalMinor) });
  openStep(totalMinor);
  form.quote({ status: 'loading' });
  expect(stepOpen()).toBe(true);
  expect(confirmDisabled()).toBe(true);
  expect(text('refund-confirm-text')).toBe(asks(totalMinor));
  form.quote(ready(totalMinor));
  expect(stepOpen()).toBe(true);
  expect(text('refund-confirm-text')).toBe(asks(totalMinor));
  expect(sentence()).toBeUndefined();
  await pressConfirm();
  expect(form.onConfirm.mock.calls).toEqual([[expect.objectContaining({ totalMinor }), {}]]);
});

it("row 9: a refusal of the form's own pricer that the quote lifts does not close the step while the quote is asked for again", () => {
  const form = setup({ quoted: ready(1300), unroundedBasis: { currency: 'EUR', lines: [{ orderLineId: 'a', grossMajor: '999' }] } });
  openStep();
  form.quote({ status: 'loading' });
  expect(stepOpen()).toBe(true);
  expect(confirmDisabled()).toBe(true);
  form.quote(ready(1300));
  expect(stepOpen()).toBe(true);
  expect(confirmDisabled()).toBe(false);
  // One the quote does not lift closes it, also while waiting.
  form.quote({ status: 'loading' });
  form.set({ refundableShippingMinor: 300 });
  closed(form);
});

it('row 10: a quote that comes back with another total closes the step', () => {
  const form = setup({ quoted: ready(1300) });
  openStep();
  form.quote({ status: 'loading' });
  form.quote(ready(1250));
  closed(form, was(1300, 1250));
});

it('rule B: a refund that is now stock only is said without an amount', () => {
  const form = setup({ quoted: ready(1300) });
  openStep();
  form.quote({ status: 'ready', totalMinor: 0, lines: [{ orderLineId: 'a', quantity: 2, netMinor: 0, taxMinor: 0, stockOnly: true }] });
  closed(form, CHANGED);
});

it.each([
  ['refused', 'refund-quote-refused', 'Too late to refund.'], ['failed', 'refund-quote-failed', "Couldn't get the store's figure"],
] as const)("row 11: a quote that comes back %s closes the step with the form's own message", (status, testID, message) => {
  const form = setup({ quoted: ready(1290) });
  openStep(1290);
  form.quote({ status: 'loading' });
  form.quote({ status, message: 'Too late to refund.' });
  closed(form);
  expect(text(testID)).toBe(message);
});

it('row 12: going offline leaves the step open with Confirm off', () => {
  const form = setup();
  openStep();
  form.set({ online: false });
  expect(stepOpen()).toBe(true);
  expect(confirmDisabled()).toBe(true);
  form.set({ online: true });
  expect(confirmDisabled()).toBe(false);
  expect(sentence()).toBeUndefined();
});

it.each(['answered', 'failed'])('rows 13, 14: the refund being sent arrives in the props, then the send is %s', async (end) => {
  let resolve!: () => void;
  let reject!: (error: Error) => void;
  const onConfirm = vi.fn(() => new Promise<void>((yes, no) => { resolve = yes; reject = no; }));
  const form = setup({ onConfirm });
  openStep();
  await pressConfirm();
  form.set({ refunds: [{ lines: [{ orderLineId: 'a', quantity: 1 }] }], refundedMinor: 900, ...shippingGone });
  // Nothing typed under the step can close it during the send either.
  change('refund-reason', '');
  change('refund-adjustment', '1.00');
  expect(stepOpen()).toBe(true);
  expect(text('refund-confirm-text')).toBe(asks(1300));
  expect(sentence()).toBeUndefined();
  change('refund-reason', 'Damaged');
  change('refund-adjustment', '');
  await act(async () => { if (end === 'answered') resolve(); else reject(new Error('Offline')); });
  expect(stepOpen()).toBe(false);
  expect(sentence()).toBeUndefined();
  expect(text('refund-error')).toBe(end === 'answered' ? undefined : 'Offline');
  expect(text('refund-total')).toBe(eur(800));
  expect(onConfirm.mock.calls).toEqual([[expect.objectContaining({ totalMinor: 1300, shippingMinor: 500 }), expect.anything()]]);
});

it.each<[string, Partial<RefundFormProps>, () => void]>([
  ['quantity', shippingGone, () => enter('a', '1')],
  ['restock box', shippingGone, () => fireEvent.click(screen.getByTestId('refund-restock-a'))],
  ['shipping', cheaper, () => change('refund-shipping', '4.00')],
  ['adjustment', shippingGone, () => change('refund-adjustment', '1.00')],
  ['destination', shippingGone, () => fireEvent.click(screen.getByTestId('refund-destination-cash'))],
])('row 15: changing the %s takes the sentence away', (_, next, edit) => {
  const form = setup({ originalMethod: card });
  openStep();
  form.set(next);
  expect(sentence()).toBeDefined();
  edit();
  closed(form);
});

it('row 16: what was agreed is what the screen showed at the press', () => {
  const form = setup();
  const { onPress } = submitButtons.at(-1)!;
  act(() => { (onPress as unknown as () => void)(); form.set(shippingGone); });
  closed(form, was(1300, 800));
});

it('row 17: new objects with the same figures leave the step open', () => {
  const form = setup({ originalMethod: card });
  openStep();
  form.set({ lines: [{ ...shirt }, { ...mug }], refunds: [], originalMethod: { ...card } });
  expect(stepOpen()).toBe(true);
  expect(confirmDisabled()).toBe(false);
  expect(sentence()).toBeUndefined();
});

it('row 18: typing the reason keeps the sentence', () => {
  const form = moved();
  change('refund-reason', 'Damaged in the post');
  closed(form, was(1300, 800));
});

it('row 19: the refund button closes an open keypad with its write, and the next press asks for the new amount', async () => {
  const form = setup({ shipping: '' });
  enter('a', '1');
  type('a', '2');
  press();
  expect(keypadOpen()).toBe(false);
  expect(quantityBox('a').textContent).toBe('2');
  closed(form);
  await sends(form, 800, { lines: [{ orderLineId: 'a', quantity: 2, restock: true }] });
});

it('row 20: a number over what is left is refused on the line, and no press opens the step', () => {
  const form = setup();
  type('a', '5');
  press();
  expect(keypadOpen()).toBe(false);
  expect(text('refund-qty-error-a')).toBe('Only 3 left to refund.');
  closed(form);
  press();
  closed(form);
});

it('row 21: with nothing typed the first press only closes the keypad', () => {
  const form = setup();
  type('a', '');
  press();
  expect(keypadOpen()).toBe(false);
  expect(quantityBox('a').textContent).toBe('2');
  closed(form);
  openStep();
});

/** Draws the form in a screen that can be hidden and shown again. */
function hideable(first: Parameters<typeof setup>[0] = {}) {
  let mode: 'visible' | 'hidden' = 'visible';
  const form = setup({ ...first, Wrap: ({ children }: { children: ReactNode }) => <Activity mode={mode}>{children}</Activity> });
  return { form, show: (next: typeof mode) => { mode = next; form.set({}); } };
}

it('row 23: the step is still open after the screen was hidden, and closes when the figures changed meanwhile', () => {
  const { form, show } = hideable();
  openStep();
  show('hidden');
  show('visible');
  expect(text('refund-confirm-text')).toBe(asks(1300));
  expect(confirmDisabled()).toBe(false);
  expect(sentence()).toBeUndefined();
  show('hidden');
  form.set(shippingGone);
  show('visible');
  closed(form, was(1300, 800));
});

it('rule G: a keypad that was hidden and shown again is still closed by the refund button', () => {
  const { form, show } = hideable();
  type('a', '1');
  show('hidden');
  show('visible');
  expect(keypadOpen()).toBe(true);
  press();
  expect(keypadOpen()).toBe(false);
  expect(quantityBox('a').textContent).toBe('1');
  closed(form);
  openStep(900);
});

it('rule A: the step keeps the amount of the press while it fades out', async () => {
  vi.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(false);
  const form = setup();
  await act(async () => {});
  openStep();
  // Holds the exit open: animations otherwise end at once under test.
  let end: Animated.EndCallback | undefined;
  vi.spyOn(Animated, 'parallel').mockImplementation(() => ({
    start: (callback: Animated.EndCallback) => { end = callback; }, stop: () => {}, reset: () => {},
  }) as unknown as Animated.CompositeAnimation);
  form.set(shippingGone);
  expect(text('refund-confirm-text')).toBe(asks(1300));
  expect(sentence()).toBe(was(1300, 800));
  await pressConfirm();
  act(() => end!({ finished: true }));
  closed(form, was(1300, 800));
});

it.each([['plain', Fragment], ['StrictMode', StrictMode]])('review row 1: a line gone in the render of its press does not swallow the refund button (%s)', (_, Wrap) => {
  const form = setup({ Wrap });
  const box = quantityBox('a');
  act(() => { form.set({ lines: [mug] }); fireEvent.click(box); });
  expect(screen.queryByTestId('refund-line-a')).toBeNull();
  expect(keypadOpen()).toBe(false);
  openStep(500);
});

it('review row 2: the same with a plain state update and a real click', async () => {
  let setLines!: (lines: RefundFormProps['lines']) => void;
  function Host() {
    const [lines, set] = useState<RefundFormProps['lines']>(fixture.lines);
    setLines = set;
    return <RefundForm {...fixture} lines={lines} lineLayout="table" onConfirm={() => {}} onCancel={() => {}} />;
  }
  render(<Host />);
  change('refund-reason', 'Damaged');
  change('refund-shipping', '5.00');
  enter('a', '2');
  const env = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
  const box = quantityBox('a');
  env.IS_REACT_ACT_ENVIRONMENT = false;
  try {
    setLines([mug]);
    box.click();
    await vi.waitFor(() => expect(text('refund-submit')).toBe(`Refund ${eur(500)} in cash`));
    expect(keypadOpen()).toBe(false);
    screen.getByTestId('refund-submit').click();
    await vi.waitFor(() => expect(text('refund-confirm-text')).toBe(asks(500)));
  } finally { env.IS_REACT_ACT_ENVIRONMENT = true; }
});

/** A keypad for Socks beside the form; `leave` makes it go away or suspend in the render of its own press. */
function besideForm(how: 'gone' | 'suspended') {
  const never = new Promise<void>(() => {});
  let setLeft!: (left: boolean) => void;
  function Waits({ on, children }: { on: boolean; children: ReactNode }) {
    if (on) use(never);
    return children;
  }
  function Cart() {
    const [left, set] = useState(false);
    setLeft = set;
    if (left && how === 'gone') return null;
    return <Suspense fallback={null}><Waits on={left}>
      <LinePopover kind="quantity" lineName="Socks" currency="EUR" value={1} onApply={() => null} />
    </Waits></Suspense>;
  }
  setup({ Wrap: ({ children }: { children: ReactNode }) => <><Cart />{children}</> });
  const socks = screen.getByRole('button', { name: 'Edit quantity of Socks' });
  return { leave: () => act(async () => { setLeft(true); fireEvent.click(socks); }) };
}

it('review row 3: a keypad opened in a tree that suspends costs the refund button one press at most', async () => {
  await besideForm('suspended').leave();
  expect(screen.queryByTestId('quantity-popover-overlay')).toBeNull();
  press();
  if (!stepOpen()) press();
  expect(text('refund-confirm-text')).toBe(asks(1300));
});

it('review row 4: a cart line gone in the render of its press does not swallow the refund button', async () => {
  await besideForm('gone').leave();
  expect(screen.queryByTestId('quantity-popover-overlay')).toBeNull();
  openStep();
});

it.each<[string, Partial<RefundFormProps>]>([['', {}], [' after another line went away', { lines: [shirt] }]])(
  'review row 5: the first press writes the typed number and opens no step, the second opens it%s', (_, next) => {
    const form = setup();
    type('a', '1');
    form.set(next);
    expect(keypadOpen()).toBe(true);
    press();
    expect(keypadOpen()).toBe(false);
    expect(quantityBox('a').textContent).toBe('1');
    closed(form);
    openStep(900);
  });

it.each<[string, Partial<RefundFormProps>]>([
  ['row 6: another order', { orderReference: '1043' }],
  ['row 6: another order and total', { orderReference: '1043', ...shippingGone }],
  ['row 7: another currency', { currency: 'USD' }],
  ['row 8: another currency and total', { currency: 'USD', ...shippingGone }],
])('review %s closes the step and names no amounts', async (_, next) => {
  const form = setup();
  openStep();
  confirmButtons.length = 0;
  form.set(next);
  await act(async () => { await (confirmButtons[0]!.onPress as unknown as () => Promise<void>)(); });
  closed(form, CHANGED);
});

/** The step was open at a quoted 12.90 when the store's figure became 12.50. */
function requoted() {
  const form = setup({ quoted: ready(1290) });
  openStep(1290);
  form.quote(ready(1250));
  closed(form, was(1290, 1250));
  return form;
}

it('review row 9: the sentence names no amount while the total is an estimate', () => {
  const form = requoted();
  form.quote({ status: 'loading' });
  expect(text('refund-estimate-label')).toBe('Estimate');
  closed(form, CHANGED);
  form.quote(ready(1250));
  closed(form, was(1290, 1250));
});

it.each([
  ['refused', 'refund-quote-refused', 'Too late to refund.'], ['failed', 'refund-quote-failed', "Couldn't get the store's figure"],
] as const)("review row 10: a quote then %s leaves the sentence without amounts beside the store's message", (status, testID, message) => {
  const form = requoted();
  form.quote({ status, message: 'Too late to refund.' });
  closed(form, CHANGED);
  expect(text(testID)).toBe(message);
});

it('review row 11: two amounts that read the same are not both named', () => {
  const form = setup({ shipping: '5', Wrap: ({ children }: { children: ReactNode }) =>
    <MoneyFormatProvider format={{ decimals: 0, position: 'left', symbol: '€' }}>{children}</MoneyFormatProvider> });
  press();
  expect(text('refund-confirm-text')).toBe('Refund €13 for Order #1042?');
  form.set({ lines: [{ ...shirt, totalMinor: 955 }, mug] });
  expect(text('refund-total')).toBe('€13');
  closed(form, CHANGED);
});

it('review row 12: the sentence cleared by the next press does not come back without a new close', () => {
  const form = moved();
  openStep(800);
  expect(sentence()).toBeUndefined();
  fireEvent.click(screen.getByTestId('refund-confirm-cancel'));
  for (const refundableShippingMinor of [500, 0, 500]) {
    form.set({ refundableShippingMinor });
    expect(text('refund-total')).toBe(eur(refundableShippingMinor + 800));
    closed(form);
  }
});

it.each<[string, Partial<RefundFormProps>]>([['order', { orderReference: '1043' }], ['currency', { currency: 'USD' }]])(
  'review row 13: another %s during a send leaves the step until the send ends', async (_, next) => {
    let resolve!: () => void;
    const onConfirm = vi.fn(() => new Promise<void>((yes) => { resolve = yes; }));
    const form = setup({ onConfirm });
    openStep();
    await pressConfirm();
    form.set(next);
    expect(text('refund-confirm-text')).toBe(asks(1300));
    expect(confirmDisabled()).toBe(true);
    expect(sentence()).toBeUndefined();
    await act(async () => resolve());
    expect(stepOpen()).toBe(false);
    expect(sentence()).toBeUndefined();
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

it('row L2: a typed quantity that goes over its limit after the step closed names no amount', () => {
  const form = moved();
  form.set({ refunds: [{ lines: [{ orderLineId: 'a', quantity: 2 }] }] });
  expect(text('refund-qty-error-a')).toBe('Only 1 left to refund.');
  closed(form);
  expect(screen.queryByText(/It is now/)).toBeNull();
});
