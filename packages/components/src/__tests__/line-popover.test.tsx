import { act, cleanup, fireEvent, render, renderHook, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi, type Mock } from 'vitest';
import { formatMoney, MoneyFormatProvider } from '@tallyui/core';
import { Popover, PortalHost } from '@tallyui/primitives';
import { SPLIT_PART_QUANTITY, useBarcodeScanner } from '@tallyui/pos';
import { I18nProvider } from '../i18n';
import { LinePopover, type LinePopoverProps } from '../sale/line-popover';
import { findFiber, renderedClasses } from './fiber';

vi.mock('react-native', async (importOriginal) => ({
  ...await importOriginal<typeof import('react-native')>(),
  useWindowDimensions: () => ({ width: 1280, height: 800, scale: 1, fontScale: 1 }),
}));

afterEach(cleanup);

function open(props: Partial<LinePopoverProps> & Pick<LinePopoverProps, 'kind'>) {
  const onApply: Mock<LinePopoverProps['onApply']> = vi.fn(props.onApply ?? (() => null));
  render(<><LinePopover lineName="Shirt" currency="EUR" value={props.kind === 'price' ? 1250 : 1} {...props} onApply={onApply} /><PortalHost /></>);
  fireEvent.click(screen.getByRole('button', { name: `Edit ${props.kind} of Shirt` }));
  return onApply;
}
const keys = (...names: string[]) => names.forEach((name) =>
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name })));
const physical = (...names: string[]) => names.forEach((key) => act(() => { fireEvent.keyDown(document, { key }); }));

describe('cart keypad with the scanner enabled', () => {
  afterEach(() => { vi.useRealTimers(); });

  function cartKeys(keys: string[], madeGap: number, handledGap: number) {
    vi.useFakeTimers();
    const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
    const onScan = vi.fn();
    renderHook(() => useBarcodeScanner({ onScan }));
    const onApply = open({ kind: 'quantity', commit: 'close' });
    wait(300);
    expect(screen.getByTestId('quantity-popover-qty-value').textContent).toBe('1');
    wait(1);
    const start = performance.now();
    if (madeGap > handledGap) wait(keys.length * madeGap);
    keys.forEach((key, index) => {
      wait(handledGap);
      const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
      Object.defineProperty(event, 'timeStamp', { value: start + index * madeGap });
      fireEvent(document.activeElement ?? document.body, event);
    });
    wait(1000);
    return { onApply, onScan };
  }

  it('K5 a delayed scan closes the cart keypad without writing and reports the whole code', () => {
    const code = '4006381333931';
    const { onApply, onScan } = cartKeys([...code, 'Enter'], 4, 30);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(onApply).not.toHaveBeenCalled();
    expect(screen.getByTestId('quantity-popover-trigger-value').textContent).toBe('1');
    expect(onScan).toHaveBeenCalledExactlyOnceWith(code);
  });

  it('K6 queued typing stays visible in the open cart keypad', () => {
    const { onApply, onScan } = cartKeys([...'12345678'], 120, 1);
    expect(screen.getByTestId('quantity-popover-qty-value').textContent).toBe('12345678');
    expect(onApply).not.toHaveBeenCalled();
    expect(onScan).not.toHaveBeenCalled();
  });
});

it('R22 quantity ignores Cmd, Ctrl and Alt digits but takes plain digits', () => {
  open({ kind: 'quantity', value: 2 });
  const draft = () => screen.getByTestId('quantity-popover-value').textContent;
  for (const event of [{ key: '0', metaKey: true }, { key: '5', ctrlKey: true }, { key: '1', altKey: true }]) {
    fireEvent.keyDown(document, event);
    expect(draft()).toBe('2');
  }
  physical('5');
  expect(draft()).toBe('5');
});

it.each([
  { commit: 'apply', typed: '', refusal: null, writes: [] },
  { commit: 'apply', typed: '5', refusal: null, writes: [] },
  { commit: 'close', typed: '', refusal: null, writes: [] },
  { commit: 'close', typed: '5', refusal: null, writes: [[5]] },
  { commit: 'close', typed: '5', refusal: 'No', writes: [[5]] },
] as const)('opening Mug closes Shirt like an outside press ($commit, typed "$typed", refusal $refusal)', ({ commit, typed, refusal, writes }) => {
  const shirt = vi.fn(() => refusal);
  const mug = vi.fn(() => null);
  const onCloseRefused = vi.fn();
  render(<>
    <LinePopover kind="quantity" lineName="Shirt" currency="EUR" value={1} commit={commit} onApply={shirt} onCloseRefused={onCloseRefused} />
    <LinePopover kind="quantity" lineName="Mug" currency="EUR" value={1} onApply={mug} />
    <PortalHost />
  </>);
  fireEvent.click(screen.getByRole('button', { name: 'Edit quantity of Shirt' }));
  if (typed) physical(typed);
  fireEvent.click(screen.getByRole('button', { name: 'Edit quantity of Mug' }));
  physical('3');
  expect(screen.getAllByRole('dialog')).toHaveLength(1);
  const dialog = screen.getByRole('dialog', { name: 'Quantity for Mug' });
  expect(within(dialog).getByTestId('quantity-popover-value').textContent).toBe('3');
  expect(shirt.mock.calls).toEqual(writes);
  expect(onCloseRefused.mock.calls).toEqual(refusal ? [[refusal]] : []);
  expect(mug).not.toHaveBeenCalled();
});

it('opening the price closes the quantity of the same line', () => {
  render(<>
    <LinePopover kind="quantity" lineName="Shirt" currency="EUR" value={1} onApply={() => null} />
    <LinePopover kind="price" lineName="Shirt" currency="EUR" value={1250} onApply={() => null} />
    <PortalHost />
  </>);
  fireEvent.click(screen.getByRole('button', { name: 'Edit quantity of Shirt' }));
  expect(screen.getByRole('dialog', { name: 'Quantity for Shirt' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Edit price of Shirt' }));
  expect(screen.getAllByRole('dialog')).toHaveLength(1);
  expect(screen.getByRole('dialog', { name: 'Price for Shirt' })).toBeTruthy();
});

it('switching from Shirt to Mug keeps focus in Mug and Escape returns it to its trigger', () => {
  render(<>
    <LinePopover kind="quantity" lineName="Shirt" currency="EUR" value={1} onApply={() => null} />
    <LinePopover kind="quantity" lineName="Mug" currency="EUR" value={1} onApply={() => null} />
    <PortalHost />
  </>);
  const shirt = screen.getByRole('button', { name: 'Edit quantity of Shirt' });
  const mug = screen.getByRole('button', { name: 'Edit quantity of Mug' });
  shirt.focus();
  fireEvent.click(shirt);
  const returned = vi.fn();
  shirt.addEventListener('focus', returned);
  mug.focus();
  fireEvent.click(mug);
  expect(returned).not.toHaveBeenCalled();
  expect(screen.getByRole('dialog', { name: 'Quantity for Mug' }).contains(document.activeElement)).toBe(true);
  physical('Escape');
  expect(document.activeElement).toBe(mug);
});

it.each(['close', 'unmount'])('opening Mug after Shirt leaves by %s does not write Shirt again', (how) => {
  const shirt = vi.fn(() => null);
  const mug = <LinePopover kind="quantity" lineName="Mug" currency="EUR" value={1} onApply={() => null} />;
  const { rerender } = render(<>
    <LinePopover kind="quantity" lineName="Shirt" currency="EUR" value={1} commit="close" onApply={shirt} />
    {mug}
    <PortalHost />
  </>);
  const trigger = screen.getByRole('button', { name: 'Edit quantity of Shirt' });
  fireEvent.click(trigger);
  physical('5');
  if (how === 'close') fireEvent.click(trigger);
  else rerender(<>{null}{mug}<PortalHost /></>);
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(shirt.mock.calls).toEqual(how === 'close' ? [[5]] : []);
  fireEvent.click(screen.getByRole('button', { name: 'Edit quantity of Mug' }));
  expect(screen.getByRole('dialog', { name: 'Quantity for Mug' })).toBeTruthy();
  expect(shirt.mock.calls).toEqual(how === 'close' ? [[5]] : []);
});

it('keeps the quantity overlay out of the tab order and hidden from screen readers', () => {
  open({ kind: 'quantity' });
  const overlay = screen.getByTestId('quantity-popover-overlay');
  expect(overlay.getAttribute('tabindex')).toBe('-1');
  expect(overlay.getAttribute('aria-hidden')).toBe('true');
});

it('types a whole quantity on the keypad and Apply writes it, from a named dialog that takes focus', () => {
  const onApply = open({ kind: 'quantity' });
  const dialog = screen.getByRole('dialog', { name: 'Quantity for Shirt' });
  expect(dialog.contains(document.activeElement)).toBe(true);
  expect(within(dialog).queryByRole('button', { name: 'Decimal point' })).toBeNull();
  keys('1', '2');
  expect(screen.getByTestId('quantity-popover-value').textContent).toBe('12');
  keys('Apply');
  expect(onApply).toHaveBeenCalledExactlyOnceWith(12);
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('types a price with its decimal key, or from the keyboard, and Apply writes minor units', () => {
  const onApply = open({ kind: 'price' });
  keys('1', '4', 'Decimal point', '5');
  expect(screen.getByTestId('price-popover-value').textContent).toBe('14.5');
  keys('Apply');
  fireEvent.click(screen.getByRole('button', { name: 'Edit price of Shirt' }));
  physical('9', 'Backspace', '8');
  keys('Apply');
  expect(onApply.mock.calls).toEqual([[1450], [800]]);
});

it.each(['Cancel', 'Escape'])('%s closes after typing and writes nothing', (how) => {
  const onApply = open({ kind: 'quantity' });
  keys('4');
  if (how === 'Cancel') keys('Cancel'); else physical('Escape');
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(onApply).not.toHaveBeenCalled();
});

it("a quick-discount key sets the price that much off the line's price", () => {
  const onApply = open({ kind: 'price', quickDiscounts: [10] });
  keys('Discount (10%)');
  expect(screen.getByTestId('price-popover-value').textContent).toBe(formatMoney({ amount: 1125, currency: 'EUR' }));
  keys('Apply');
  expect(onApply).toHaveBeenCalledExactlyOnceWith(1125);
});

it('Apply with nothing typed writes nothing; a refusal shows and the popover stays open', () => {
  const unchanged = open({ kind: 'price' });
  keys('Apply');
  expect(unchanged).not.toHaveBeenCalled();
  expect(screen.queryByRole('dialog')).toBeNull();
  cleanup();
  const refusing = open({ kind: 'quantity', onApply: vi.fn(() => 'No') });
  keys('3', 'Apply');
  expect(refusing).toHaveBeenCalledExactlyOnceWith(3);
  expect(within(screen.getByRole('dialog')).getByRole('alert').textContent).toBe('No');
});

it('a mapped pos refusal shows in the dialog through its catalogue key (French)', () => {
  const fr = { fr: { 'pos_sale.split_part_quantity': 'Cette ligne a une quantité partielle, elle ne peut donc pas être divisée par unités.' } };
  const onApply = vi.fn(() => SPLIT_PART_QUANTITY);
  render(<I18nProvider locale="fr" resources={fr}>
    <LinePopover kind="quantity" lineName="Shirt" currency="EUR" value={1} onApply={onApply} /><PortalHost />
  </I18nProvider>);
  fireEvent.click(screen.getByRole('button', { name: 'Edit quantity of Shirt' }));
  keys('3', 'Apply');
  expect(onApply).toHaveBeenCalledExactlyOnceWith(3);
  expect(within(screen.getByRole('dialog')).getByRole('alert').textContent)
    .toBe('Cette ligne a une quantité partielle, elle ne peut donc pas être divisée par unités.');
});

it('a price above its regular price shows the regular one struck through; equal, or a quantity, shows none', () => {
  const regular = `Regular price ${formatMoney({ amount: 1250, currency: 'EUR' })}`;
  open({ kind: 'price', value: 1000, regularValue: 1250 });
  expect(within(screen.getByRole('dialog')).getByLabelText(regular)).toBeTruthy();
  cleanup();
  open({ kind: 'price', value: 1000, regularValue: 1000 });
  expect(screen.queryByLabelText(/^Regular price/)).toBeNull();
  cleanup();
  open({ kind: 'quantity', regularValue: 1250 });
  expect(screen.queryByLabelText(/^Regular price/)).toBeNull();
});

it('an action closes the popover, then calls its onPress, and writes nothing', () => {
  const onPress = vi.fn();
  const onApply = vi.fn(() => null);
  render(<><LinePopover kind="quantity" lineName="Coffee" currency="EUR" value={1} onApply={onApply}
    actions={[{ id: 'remove', label: 'Remove', destructive: true, onPress }]} /><PortalHost /></>);
  fireEvent.click(screen.getByRole('button', { name: 'Edit quantity of Coffee' }));
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Remove Coffee' }));
  expect(onPress).toHaveBeenCalledOnce();
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(onApply).not.toHaveBeenCalled();
});

it('commit="close": a quantity draws no value line; typed digits show in the row', () => {
  open({ kind: 'quantity', value: 3, commit: 'close' });
  expect(screen.queryByTestId('quantity-popover-value')).toBeNull();
  keys('1', '2');
  expect(screen.getByTestId('quantity-popover-qty').textContent).toBe('12');
  cleanup();
  open({ kind: 'quantity', value: 3, commit: 'close' });
  keys('0');
  expect(screen.getByTestId('quantity-popover-qty').textContent).toBe('0');
  cleanup();
  open({ kind: 'price', commit: 'close' });
  expect(screen.getByTestId('price-popover-value')).toBeTruthy();
  cleanup();
  open({ kind: 'quantity' });
  expect(screen.getByTestId('quantity-popover-value')).toBeTruthy();
});

it('commit="close": − and + write the quantity at once, with no Apply or Cancel drawn', () => {
  const onApply = vi.fn((_value: number): string | null => null);
  const ui = (value: number) => <><LinePopover kind="quantity" lineName="Shirt" currency="EUR" value={value} onApply={onApply}
    commit="close" /><PortalHost /></>;
  const { rerender } = render(ui(3));
  fireEvent.click(screen.getByRole('button', { name: 'Edit quantity of Shirt' }));
  fireEvent.click(screen.getByTestId('quantity-popover-step-up'));
  expect(onApply).toHaveBeenCalledExactlyOnceWith(4);
  rerender(ui(4));
  expect(screen.getByTestId('quantity-popover-qty').textContent).toBe('4');
  fireEvent.click(screen.getByRole('button', { name: 'One fewer' }));
  expect(onApply.mock.calls).toEqual([[4], [3]]);
  expect(screen.getByRole('dialog')).toBeTruthy();
  expect(screen.queryByTestId('quantity-popover-apply')).toBeNull();
  expect(screen.queryByTestId('quantity-popover-cancel')).toBeNull();
});

it('commit="close": − at quantity 1 reads Remove, calls onRemove and writes nothing', () => {
  const onRemove = vi.fn();
  const onApply = open({ kind: 'quantity', value: 1, commit: 'close', onRemove });
  expect(screen.queryByTestId('quantity-popover-step-down')).toBeNull();
  const remove = screen.getByTestId('quantity-popover-remove');
  expect(remove.getAttribute('aria-label')).toBe('Remove');
  expect(remove.textContent).toBe('');
  expect(remove.querySelector('svg')).not.toBeNull();
  fireEvent.click(remove);
  expect(onRemove).toHaveBeenCalledOnce();
  expect(onApply).not.toHaveBeenCalled();
  expect(screen.queryByRole('dialog')).toBeNull();
  cleanup();
  const alone = open({ kind: 'quantity', value: 1, commit: 'close' });
  expect(screen.queryByTestId('quantity-popover-remove')).toBeNull();
  const down = screen.getByTestId('quantity-popover-step-down');
  expect(down.getAttribute('aria-disabled')).toBe('true');
  fireEvent.click(down);
  expect(alone).not.toHaveBeenCalled();
  expect(screen.getByRole('dialog')).toBeTruthy();
});

it('commit="close": Done writes the typed quantity; Escape closes and writes nothing; a press outside writes it', () => {
  const onApply = open({ kind: 'quantity', commit: 'close' });
  const reopen = () => fireEvent.click(screen.getByRole('button', { name: 'Edit quantity of Shirt' }));
  keys('5');
  const done = screen.getByTestId('quantity-popover-done');
  expect(done.getAttribute('aria-label')).toBe('Done');
  expect(done.textContent).toBe('');
  expect(done.querySelector('svg')).not.toBeNull();
  fireEvent.click(done);
  expect(onApply.mock.calls).toEqual([[5]]);
  expect(screen.queryByRole('dialog')).toBeNull();
  reopen();
  keys('7');
  physical('Escape');
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(onApply.mock.calls).toEqual([[5]]);
  reopen();
  keys('8');
  fireEvent.click(screen.getByTestId('quantity-popover-overlay'));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(onApply.mock.calls).toEqual([[5], [8]]);
});

it('commit="close": a refused step shows the refusal and the typed quantity', () => {
  const onApply = open({ kind: 'quantity', value: 2, commit: 'close', onApply: () => 'No more stock' });
  keys('6');
  fireEvent.click(screen.getByRole('button', { name: 'One more' }));
  expect(onApply).toHaveBeenCalledExactlyOnceWith(7);
  const dialog = screen.getByRole('dialog');
  expect(within(dialog).getByRole('alert').textContent).toBe('No more stock');
  expect(screen.getByTestId('quantity-popover-qty').textContent).toBe('6');
});

it.each(['Done', 'a press outside'])('S10: a refused + leaves the typed quantity, which %s then offers to the host', (how) => {
  const onCloseRefused = vi.fn();
  const onApply = open({ kind: 'quantity', value: 1, commit: 'close', onApply: () => 'No more stock', onCloseRefused });
  keys('5', 'One more');
  expect(screen.getByTestId('quantity-popover-qty').textContent).toBe('5');
  expect(screen.getByRole('alert').textContent).toBe('No more stock');
  expect(onApply.mock.calls).toEqual([[6]]);
  fireEvent.click(screen.getByTestId(how === 'Done' ? 'quantity-popover-done' : 'quantity-popover-overlay'));
  // As a typed 5 refused without the step: Done shows it and stays open, a press outside tells the host.
  expect(onApply.mock.calls).toEqual([[6], [5]]);
  expect(screen.queryByRole('dialog') !== null).toBe(how === 'Done');
  expect(onCloseRefused.mock.calls).toEqual(how === 'Done' ? [] : [['No more stock']]);
});

it('B8: a refused + leaves the typed quantity, which a press outside then writes once', () => {
  const onCloseRefused = vi.fn();
  const onApply = open({ kind: 'quantity', value: 1, commit: 'close', onApply: (to) => to > 5 ? 'No more stock' : null, onCloseRefused });
  keys('5', 'One more');
  expect(screen.getByTestId('quantity-popover-qty').textContent).toBe('5');
  fireEvent.click(screen.getByTestId('quantity-popover-overlay'));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(onApply.mock.calls).toEqual([[6], [5]]);
  expect(onCloseRefused).not.toHaveBeenCalled();
});

it('S11: an accepted − after typing is written once', () => {
  const onApply = vi.fn((_value: number): string | null => null);
  const ui = (value: number) => <><LinePopover kind="quantity" lineName="Shirt" currency="EUR" value={value} onApply={onApply}
    commit="close" /><PortalHost /></>;
  const { rerender } = render(ui(1));
  fireEvent.click(screen.getByRole('button', { name: 'Edit quantity of Shirt' }));
  keys('5', 'One fewer');
  rerender(ui(4));
  expect(screen.getByTestId('quantity-popover-qty').textContent).toBe('4');
  expect(screen.queryByRole('alert')).toBeNull();
  fireEvent.click(screen.getByTestId('quantity-popover-done'));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(onApply.mock.calls).toEqual([[4]]);
});

it('a refused − on a typed 0, which is no quantity, shows the stored quantity again', () => {
  const onApply = open({ kind: 'quantity', value: 3, commit: 'close', onApply: () => 'No more stock' });
  keys('0', 'One fewer');
  expect(screen.getByTestId('quantity-popover-qty').textContent).toBe('3');
  fireEvent.click(screen.getByTestId('quantity-popover-done'));
  expect(onApply.mock.calls).toEqual([[2]]);
});

it('without commit, Apply and Cancel are drawn and there is no stepper row or Done', () => {
  const onApply = open({ kind: 'quantity', onRemove: vi.fn() });
  expect(screen.getByTestId('quantity-popover-apply')).toBeTruthy();
  expect(screen.getByTestId('quantity-popover-cancel')).toBeTruthy();
  for (const id of ['step-down', 'step-up', 'remove', 'done']) expect(screen.queryByTestId(`quantity-popover-${id}`)).toBeNull();
  keys('4');
  fireEvent.click(screen.getByTestId('quantity-popover-overlay'));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(onApply).not.toHaveBeenCalled();
});

it('price commit="close": Done, with no Apply, Cancel or stepper row, writes the typed price once', () => {
  const onApply = open({ kind: 'price', commit: 'close' });
  for (const id of ['apply', 'cancel', 'step-down', 'step-up', 'remove']) {
    expect(screen.queryByTestId(`price-popover-${id}`)).toBeNull();
    expect(screen.queryByTestId(`quantity-popover-${id}`)).toBeNull();
  }
  expect(screen.queryByRole('button', { name: 'One more' })).toBeNull();
  keys('1', '4', 'Decimal point', '5');
  fireEvent.click(screen.getByTestId('price-popover-done'));
  expect(onApply).toHaveBeenCalledExactlyOnceWith(1450);
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('price commit="close": a press outside writes the typed price; Escape after typing writes nothing', () => {
  const onApply = open({ kind: 'price', commit: 'close' });
  keys('9');
  fireEvent.click(screen.getByTestId('price-popover-overlay'));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(onApply).toHaveBeenCalledExactlyOnceWith(900);
  fireEvent.click(screen.getByRole('button', { name: 'Edit price of Shirt' }));
  keys('7');
  physical('Escape');
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(onApply.mock.calls).toEqual([[900]]);
});

it('price commit="close": a quick-discount key then a press outside writes the discounted price', () => {
  const onApply = open({ kind: 'price', commit: 'close', quickDiscounts: [10] });
  keys('Discount (10%)');
  fireEvent.click(screen.getByTestId('price-popover-overlay'));
  expect(onApply).toHaveBeenCalledExactlyOnceWith(1125);
});

it.each(['the key on the screen', 'the keyboard'])('B7: Backspace after a quick-discount key drops the discount, and Done writes nothing (%s)', (way) => {
  const onApply = open({ kind: 'price', commit: 'close', quickDiscounts: [10] });
  keys('Discount (10%)');
  if (way === 'the keyboard') physical('Backspace'); else keys('Delete last digit');
  expect(screen.getByTestId('price-popover-value').textContent).toBe(formatMoney({ amount: 1250, currency: 'EUR' }));
  fireEvent.click(screen.getByTestId('price-popover-done'));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(onApply).not.toHaveBeenCalled();
});

it('price commit="close": a refusal on a press outside goes to onCloseRefused; one on Done shows inline', () => {
  const onCloseRefused = vi.fn();
  open({ kind: 'price', commit: 'close', onApply: () => 'No', onCloseRefused });
  keys('3');
  fireEvent.click(screen.getByTestId('price-popover-overlay'));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(onCloseRefused).toHaveBeenCalledExactlyOnceWith('No');
  fireEvent.click(screen.getByRole('button', { name: 'Edit price of Shirt' }));
  keys('4');
  fireEvent.click(screen.getByTestId('price-popover-done'));
  expect(within(screen.getByRole('dialog')).getByRole('alert').textContent).toBe('No');
  expect(onCloseRefused).toHaveBeenCalledOnce();
});

it('price commit="close": the panel does not repeat the struck regular price; apply still shows it', () => {
  const regular = `Regular price ${formatMoney({ amount: 1250, currency: 'EUR' })}`;
  open({ kind: 'price', commit: 'close', value: 1000, regularValue: 1250 });
  const dialog = screen.getByRole('dialog');
  expect(within(dialog).queryByLabelText(regular)).toBeNull();
  expect(within(dialog).getByTestId('price-popover-value').textContent).toBe(formatMoney({ amount: 1000, currency: 'EUR' }));
  cleanup();
  open({ kind: 'price', value: 1000, regularValue: 1250 });
  expect(within(screen.getByRole('dialog')).getByLabelText(regular)).toBeTruthy();
});

it('price commit="close": a lit quick key shows the discounted price in the value row and no hint line', () => {
  open({ kind: 'price', commit: 'close', value: 800, quickDiscounts: [10] });
  const dialog = screen.getByRole('dialog');
  fireEvent.click(within(dialog).getByTestId('price-discount-10'));
  expect(within(dialog).getByTestId('price-popover-value').textContent).toBe(formatMoney({ amount: 720, currency: 'EUR' }));
  expect(within(dialog).getAllByText(/−10%/)).toHaveLength(1);
});

it('LP1: under a COMMA store, the keypad price stays canonical (1.500 KWD is 1500 minor)', () => {
  const onApply = vi.fn(() => null);
  render(<MoneyFormatProvider format={{ decimalSeparator: ',', thousandSeparator: '.' }}>
    <LinePopover kind="price" lineName="Shirt" currency="KWD" value={1250} onApply={onApply} /><PortalHost />
  </MoneyFormatProvider>);
  fireEvent.click(screen.getByRole('button', { name: 'Edit price of Shirt' }));
  keys('1', 'Decimal point', '5', '0', '0', 'Apply');
  expect(onApply).toHaveBeenCalledExactlyOnceWith(1500);
});

it('commit="close": the quantity sits as plain text between − and +', () => {
  open({ kind: 'quantity', value: 3, commit: 'close' });
  const box = screen.getByTestId('quantity-popover-qty');
  expect(box.textContent).toBe('3');
  const row = box.parentElement!;
  const ids = Array.from(row.children).map((el) => el.getAttribute('data-testid'));
  expect(ids).toEqual(['quantity-popover-step-down', 'quantity-popover-qty', 'quantity-popover-step-up']);
});

it('commit="close": a 13-digit quantity stays one clipped line in its cell, and Done writes none of it', () => {
  const onApply = open({ kind: 'quantity', value: 3, commit: 'close' });
  for (const digit of '1234567890123') { vi.setSystemTime(Date.now() + 40); physical(digit); }
  vi.useRealTimers();
  const text = screen.getByTestId('quantity-popover-qty-value');
  expect(text.textContent).toBe('1234567890123');
  expect(getComputedStyle(text).whiteSpace).toBe('nowrap');
  expect(getComputedStyle(text).textOverflow).toBe('ellipsis');
  fireEvent.click(screen.getByTestId('quantity-popover-done'));
  expect(onApply).not.toHaveBeenCalled();
});

it('commit="close": both keypads grow from their trigger with collisions off (quantity centred, price right-aligned); apply placements stay', () => {
  // The Content fiber itself, by type: its own props, never an ancestor's.
  const content = () => findFiber(screen.getByRole('dialog'), (fiber) => fiber.type === Popover.Content)!.memoizedProps!;
  open({ kind: 'quantity', commit: 'close' });
  expect(content()).toMatchObject({ align: 'center', avoidCollisions: false, side: 'bottom' });
  cleanup();
  open({ kind: 'price', commit: 'close' });
  expect(content()).toMatchObject({ align: 'end', avoidCollisions: false, side: 'bottom' });
  cleanup();
  open({ kind: 'quantity' });
  expect(content()).toMatchObject({ align: 'start', sideOffset: 4, avoidCollisions: true });
  cleanup();
  open({ kind: 'price' });
  expect(content()).toMatchObject({ align: 'end', sideOffset: 4, avoidCollisions: true });
});

it('price commit="close": growing down, the value row is the panel\'s first row with its hairline below it', () => {
  open({ kind: 'price', commit: 'close', quickDiscounts: [10] });
  const row = screen.getByTestId('price-popover-value-row');
  expect(row.parentElement?.firstElementChild).toBe(row);
  expect(renderedClasses(row)).toContain('border-b');
  expect(renderedClasses(row)).not.toContain('border-t');
});
