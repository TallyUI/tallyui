import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { Activity } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { PortalHost } from '@tallyui/primitives';
import { LinePopover, type LinePopoverProps } from '../sale/line-popover';
import { QuantityKeypad, type QuantityKeypadProps } from '../sale/quantity-keypad';

vi.mock('react-native', async (importOriginal) => ({
  ...await importOriginal<typeof import('react-native')>(),
  useWindowDimensions: () => ({ width: 1280, height: 800, scale: 1, fontScale: 1 }),
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

type Kind = 'count' | 'quantity' | 'price';
const byId = (id: string) => screen.getByTestId(id);
const outside = () => byId('outside');
const focus = (element: HTMLElement) => act(() => element.focus());
/** A key goes to what has the focus, as the browser sends it. True when the browser would still act on it. */
const press = (key: string, init: { repeat?: boolean } = {}) => fireEvent.keyDown(document.activeElement!, { key, ...init });
/** A pointer press focuses the button first. */
const point = (id: string) => { focus(byId(id)); fireEvent.click(byId(id)); };
const isOpen = (kind: Kind) => screen.queryByTestId(`${kind}-popover-overlay`) !== null;
const panel = (kind: Kind) => byId(`${kind}-popover-panel`).firstElementChild as HTMLElement;

/** Opens as the keyboard does: the trigger has the focus, Enter goes down on it, and the browser clicks it. */
function openFrom(trigger: HTMLElement) {
  focus(trigger);
  expect(press('Enter')).toBe(true);
  fireEvent.click(trigger);
}

function count(value: number, commit: QuantityKeypadProps['onCommit'] = () => null) {
  const onCommit = vi.fn(commit);
  render(<><button data-testid="outside" /><QuantityKeypad name="Shirt" value={value} onCommit={onCommit} /><PortalHost /></>);
  openFrom(byId('count-popover-trigger'));
  return onCommit;
}

function line(kind: 'quantity' | 'price', props: Partial<LinePopoverProps> = {}) {
  const onApply = vi.fn(props.onApply ?? (() => null));
  render(<><button data-testid="outside" />
    <LinePopover lineName="Shirt" currency="EUR" kind={kind} value={kind === 'price' ? 800 : 1} {...props} onApply={onApply} />
    <PortalHost /></>);
  openFrom(byId(`${kind}-popover-trigger`));
  return onApply;
}

it('K1: the open panel has the focus, without a scroll, and is neither a Tab stop nor named', () => {
  const focused = vi.spyOn(HTMLElement.prototype, 'focus');
  count(1);
  expect(document.activeElement).toBe(panel('count'));
  expect(focused.mock.contexts.at(-1)).toBe(panel('count'));
  expect(focused.mock.lastCall).toEqual([{ preventScroll: true }]);
  expect(panel('count').getAttribute('tabindex')).toBe('-1');
  expect(panel('count').hasAttribute('role') || panel('count').hasAttribute('aria-label')).toBe(false);
});

it('K2: a typed count and Enter writes it once, closes and gives the focus back to the box', () => {
  const onCommit = count(1);
  press('2');
  // Prevented: the focus is on the box before the key comes up, and the browser would press it.
  expect(press('Enter')).toBe(false);
  expect(onCommit.mock.calls).toEqual([[2]]);
  expect(isOpen('count')).toBe(false);
  expect(document.activeElement).toBe(byId('count-popover-trigger'));
});

it('K2: Enter with the focus on nothing is Done too', () => {
  const onCommit = count(1);
  press('2');
  act(() => panel('count').blur());
  expect(document.activeElement).toBe(document.body);
  press('Enter');
  expect(onCommit.mock.calls).toEqual([[2]]);
  expect(isOpen('count')).toBe(false);
});

it('K3: a typed quantity and Enter writes it and does not remove the line', () => {
  const onRemove = vi.fn();
  const onApply = line('quantity', { commit: 'close', onRemove });
  press('5');
  press('Enter');
  expect(onApply.mock.calls).toEqual([[5]]);
  expect(isOpen('quantity')).toBe(false);
  expect(onRemove).not.toHaveBeenCalled();
});

it('K4: Enter with nothing typed closes, writes nothing and does not remove the line', () => {
  const onRemove = vi.fn();
  const onApply = line('quantity', { commit: 'close', onRemove });
  expect(document.activeElement).toBe(panel('quantity'));
  press('Enter');
  expect(isOpen('quantity')).toBe(false);
  expect(onApply).not.toHaveBeenCalled();
  expect(onRemove).not.toHaveBeenCalled();
});

it.each(['close', 'apply'] as const)('K5, K6: a typed price and Enter writes it and closes (%s)', (commit) => {
  const onApply = line('price', { commit });
  press('3');
  press('Enter');
  expect(onApply.mock.calls).toEqual([[300]]);
  expect(isOpen('price')).toBe(false);
  expect(document.activeElement).toBe(byId('price-popover-trigger'));
});

it('K7: a refused price shows on Enter and the popover stays open with its focus', () => {
  const onApply = line('price', { onApply: () => 'No' });
  press('3');
  press('Enter');
  expect(onApply.mock.calls).toEqual([[300]]);
  expect(within(byId('price-popover')).getByRole('alert').textContent).toBe('No');
  expect(isOpen('price')).toBe(true);
  expect(document.activeElement).toBe(panel('price'));
});

it('K7: a refusal keeps the focus in the popover when the host moved it, and the next close still writes', () => {
  const refuse = vi.fn((): string | null => { outside().focus(); return 'No'; });
  const onApply = line('price', { commit: 'close', onApply: refuse });
  press('3');
  press('Enter');
  expect(onApply.mock.calls).toEqual([[300]]);
  expect(document.activeElement).toBe(panel('price'));
  refuse.mockImplementation(() => null);
  fireEvent.click(byId('price-popover-overlay'));
  expect(onApply.mock.calls).toEqual([[300], [300]]);
  expect(isOpen('price')).toBe(false);
});

it('K8: after a pointer press on the 2 key, Enter is Done', () => {
  const onCommit = count(1);
  point('count-popover-keypad-key-2');
  expect(document.activeElement).toBe(panel('count'));
  press('Enter');
  expect(onCommit.mock.calls).toEqual([[2]]);
  expect(isOpen('count')).toBe(false);
});

it('K8: a quick-discount press gives the focus back to the panel', () => {
  const onApply = line('price', { commit: 'close', quickDiscounts: [10] });
  point('price-discount-10');
  expect(document.activeElement).toBe(panel('price'));
  press('Enter');
  expect(onApply.mock.calls).toEqual([[720]]);
});

it('K9: Enter on + is its own: one press, and the keypad stays open', () => {
  const onCommit = count(1);
  focus(byId('count-popover-step-up'));
  expect(press('Enter')).toBe(true);
  expect(isOpen('count')).toBe(true);
  expect(onCommit).not.toHaveBeenCalled();
  fireEvent.click(byId('count-popover-step-up'));
  expect(onCommit.mock.calls).toEqual([[2]]);
  expect(isOpen('count')).toBe(true);
  expect(document.activeElement).toBe(panel('count'));
});

// react-native-web's Pressable stops an Enter before `document`, so K9 alone cannot see the panel's own check.
it('K9: an Enter aimed at any other control is not Done', () => {
  const onCommit = count(1);
  press('2');
  expect(fireEvent.keyDown(outside(), { key: 'Enter' })).toBe(true);
  expect(isOpen('count')).toBe(true);
  expect(onCommit).not.toHaveBeenCalled();
});

it('K10: Enter on Done writes the typed count once', () => {
  const onCommit = count(1);
  press('3');
  focus(byId('count-popover-done'));
  expect(press('Enter')).toBe(true);
  expect(onCommit).not.toHaveBeenCalled();
  fireEvent.click(byId('count-popover-done'));
  expect(onCommit.mock.calls).toEqual([[3]]);
  expect(isOpen('count')).toBe(false);
});

it('K11: a held Enter does nothing in the panel', () => {
  const onCommit = count(2);
  press('Enter', { repeat: true });
  press('3');
  press('Enter', { repeat: true });
  expect(isOpen('count')).toBe(true);
  expect(onCommit).not.toHaveBeenCalled();
});

it('K12: the focus moving outside writes the typed count once, closes and stays where it went', () => {
  const onCommit = count(1);
  press('2');
  focus(outside());
  expect(onCommit.mock.calls).toEqual([[2]]);
  expect(isOpen('count')).toBe(false);
  expect(document.activeElement).toBe(outside());
});

it('K12: the focus moving back to the trigger is leaving too', () => {
  const onCommit = count(1);
  press('2');
  focus(byId('count-popover-trigger'));
  expect(onCommit.mock.calls).toEqual([[2]]);
  expect(isOpen('count')).toBe(false);
});

it('K13: the focus moving outside with nothing typed closes and writes nothing', () => {
  const onCommit = count(1);
  focus(outside());
  expect(isOpen('count')).toBe(false);
  expect(onCommit).not.toHaveBeenCalled();
});

it('K14: with Apply, the focus moving outside closes and writes nothing', () => {
  const onApply = line('price');
  press('3');
  focus(outside());
  expect(isOpen('price')).toBe(false);
  expect(onApply).not.toHaveBeenCalled();
});

it('K15: a refusal when the focus moves outside goes to onCloseRefused once', () => {
  const onCloseRefused = vi.fn();
  const onApply = line('quantity', { commit: 'close', onApply: () => 'No', onCloseRefused });
  press('5');
  focus(outside());
  expect(onApply.mock.calls).toEqual([[5]]);
  expect(onCloseRefused.mock.calls).toEqual([['No']]);
  expect(isOpen('quantity')).toBe(false);
});

// One act: the press arrives before the close has rendered.
it.each([
  ['the overlay, which takes the focus', 'count-popover-overlay'],
  ['a control outside', 'outside'],
])('K16: the focus on %s and a press on the overlay write once', async (_where, target) => {
  let settle!: (message: null) => void;
  const write = new Promise<null>((resolve) => { settle = resolve; });
  const onCommit = count(1, () => write);
  press('2');
  act(() => {
    byId(target).focus();
    byId('count-popover-overlay').click();
  });
  expect(onCommit.mock.calls).toEqual([[2]]);
  expect(isOpen('count')).toBe(false);
  await act(async () => { settle(null); await write; });
  expect(onCommit.mock.calls).toEqual([[2]]);
});

it('K16: the overlay taking the focus is not leaving', () => {
  const onCommit = count(1);
  press('2');
  focus(byId('count-popover-overlay'));
  expect(isOpen('count')).toBe(true);
  expect(onCommit).not.toHaveBeenCalled();
});

it('K16: a host that moves the focus while Enter writes gets one write and keeps the focus', () => {
  const onApply = line('quantity', { commit: 'close', onApply: () => { outside().focus(); return null; } });
  press('5');
  press('Enter');
  expect(onApply.mock.calls).toEqual([[5]]);
  expect(isOpen('quantity')).toBe(false);
  expect(document.activeElement).toBe(outside());
});

it('K16: an action that moves the focus still writes nothing', () => {
  const onApply = line('quantity', { commit: 'close', actions: [{ id: 'note', label: 'Note', onPress: () => outside().focus() }] });
  press('5');
  point('quantity-popover-action-note');
  expect(isOpen('quantity')).toBe(false);
  expect(onApply).not.toHaveBeenCalled();
});

it('K17: Escape discards the typed count and gives the focus back', () => {
  const onCommit = count(1);
  press('2');
  press('Escape');
  expect(isOpen('count')).toBe(false);
  expect(onCommit).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(byId('count-popover-trigger'));
});

it('K18: opening B from the keyboard writes A once and B has the focus', () => {
  const a = vi.fn(() => null);
  const b = vi.fn(() => null);
  render(<><QuantityKeypad name="A" value={1} onCommit={a} /><QuantityKeypad name="B" value={1} onCommit={b} /><PortalHost /></>);
  openFrom(screen.getByRole('button', { name: 'Edit quantity of A' }));
  press('2');
  openFrom(screen.getByRole('button', { name: 'Edit quantity of B' }));
  expect(a.mock.calls).toEqual([[2]]);
  expect(screen.getAllByRole('dialog')).toHaveLength(1);
  const dialog = screen.getByRole('dialog', { name: 'Quantity for B' });
  expect(dialog.contains(document.activeElement)).toBe(true);
  expect(document.activeElement).toBe(panel('count'));
  press('4');
  press('Enter');
  expect(a.mock.calls).toEqual([[2]]);
  expect(b.mock.calls).toEqual([[4]]);
});

it('K19: − pressed down to 0 is disabled, and the panel has the focus and still takes digits and Enter', () => {
  const onCommit = count(2);
  point('count-popover-step-down');
  point('count-popover-step-down');
  expect(byId('count-popover-step-down').getAttribute('aria-disabled')).toBe('true');
  expect(document.activeElement).toBe(panel('count'));
  press('4');
  press('Enter');
  expect(onCommit.mock.calls).toEqual([[1], [0], [4]]);
  expect(isOpen('count')).toBe(false);
});

it.each(['count', 'quantity', 'price'] as const)('K20: a held Enter does not press the %s trigger', (kind) => {
  if (kind === 'count') count(1); else line(kind);
  const trigger = byId(`${kind}-popover-trigger`);
  // Prevented, so the browser does not click.
  expect(fireEvent.keyDown(trigger, { key: 'Enter', repeat: true })).toBe(false);
  press('Escape');
  expect(document.activeElement).toBe(trigger);
  expect(press('Enter', { repeat: true })).toBe(false);
  expect(press('Enter')).toBe(true);
});

it('a tree hidden and shown again (Activity) with a number typed has not been left', () => {
  const onCommit = vi.fn(() => null);
  // The other screen's field takes the focus in the commit that hides this one.
  const ui = (hidden: boolean) => <>
    <Activity mode={hidden ? 'hidden' : 'visible'}><QuantityKeypad name="Shirt" value={1} onCommit={onCommit} /></Activity>
    {hidden ? <input autoFocus data-testid="other" /> : null}
    <PortalHost />
  </>;
  const { rerender } = render(ui(false));
  openFrom(byId('count-popover-trigger'));
  press('2');
  rerender(ui(true));
  expect(onCommit).not.toHaveBeenCalled();
  rerender(ui(false));
  expect(onCommit).not.toHaveBeenCalled();
  expect(isOpen('count')).toBe(true);
  expect(byId('count-popover-qty-value').textContent).toBe('2');
  expect(document.activeElement).toBe(panel('count'));
  press('Enter');
  expect(onCommit.mock.calls).toEqual([[2]]);
  expect(isOpen('count')).toBe(false);
});
