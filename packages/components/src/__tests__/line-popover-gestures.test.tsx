import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AccessibilityInfo, Animated } from 'react-native';
import { afterEach, expect, it, vi } from 'vitest';
import { PortalHost } from '@tallyui/primitives';
import { LinePopover, type LinePopoverProps } from '../sale/line-popover';
import { QuantityKeypad } from '../sale/quantity-keypad';

const phone = { width: 390, height: 844, scale: 1, fontScale: 1 };
const wide = { ...phone, width: 1280, height: 800 };
let dimensions = phone;
vi.mock('react-native', async (importOriginal) => ({
  ...await importOriginal<typeof import('react-native')>(),
  useWindowDimensions: () => dimensions,
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

type Kind = 'quantity' | 'price' | 'count';
const id = (kind: Kind, part: string) => screen.getByTestId(`${kind}-popover-${part}`);
const click = (kind: Kind, part: string) => fireEvent.click(id(kind, part));
function type(text: string) {
  for (const key of text) fireEvent.keyDown(document, { key });
}
async function closed(kind: Kind) {
  await waitFor(() => expect(screen.queryByTestId(`${kind}-popover`)).toBeNull());
}

async function open(kind: Kind, props: Partial<LinePopoverProps> = {}, reduced = true) {
  vi.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(reduced);
  const write = vi.fn(() => null);
  const refused = vi.fn();
  const other: Kind = kind === 'price' ? 'quantity' : 'price';
  const second = vi.fn(() => null);
  const view = () => <>
    {kind === 'count' ? <QuantityKeypad name="Shirt" value={2} onCommit={write} onRefused={refused} />
      : <LinePopover kind={kind} lineName="Shirt" currency="EUR" value={kind === 'price' ? 1000 : 2}
        commit="close" {...props} onApply={write} onCloseRefused={refused} />}
    <LinePopover kind={other} commit="close" lineName="Mug" currency="EUR" value={800} onApply={second} />
    <button data-testid="outside" />
    <button data-testid="outside-again" />
    <PortalHost />
  </>;
  const { rerender } = render(view());
  const trigger = id(kind, 'trigger');
  act(() => trigger.focus());
  expect(fireEvent.keyDown(trigger, { key: 'Enter' })).toBe(true);
  fireEvent.click(trigger);
  await screen.findByTestId(`${kind}-popover-panel`);
  const panel = document.activeElement!;
  expect(id(kind, 'panel').contains(panel)).toBe(true);
  return { write, refused, trigger, panel, other, second, turn: () => rerender(view()) };
}

function holdExit() {
  let finish: Animated.EndCallback;
  vi.spyOn(Animated, 'parallel').mockImplementation(() => ({
    start: (cb: Animated.EndCallback) => { finish = cb; }, stop: () => {}, reset: () => {},
  }) as Animated.CompositeAnimation);
  return () => act(() => finish({ finished: true }));
}

const ways = ['confirm', 'enter', 'scrim', 'focus', 'another', 'escape'] as const;
const pairs = ways.flatMap((first) => ways.map((second) => [first, second] as const));

for (const [look, size] of Object.entries({ wide, phone })) {
  for (const [kind, commit, typed, saves] of [
    ['quantity', 'close', 5, ['confirm', 'enter', 'scrim', 'focus', 'another']],
    ['price', 'apply', 500, ['confirm', 'enter']],
    ['count', 'close', 5, ['confirm', 'enter', 'scrim', 'focus', 'another']],
  ] as const) {
    it.each(pairs)(`G1 ${look} ${kind} ${commit} %s then %s takes the first exit`, async (first, next) => {
      dimensions = size;
      const { write, panel, other, second } = await open(kind, { commit });
      type('5');
      function leave(way: typeof ways[number], outside: string) {
        switch (way) {
          case 'confirm': click(kind, commit === 'close' ? 'done' : 'apply'); break;
          case 'enter': fireEvent.keyDown(panel, { key: 'Enter' }); break;
          case 'scrim': click(kind, 'overlay'); break;
          case 'focus': screen.getByTestId(outside).focus(); break;
          case 'another': click(other, 'trigger'); break;
          case 'escape': fireEvent.keyDown(panel, { key: 'Escape' }); break;
        }
      }
      act(() => {
        leave(first, 'outside');
        leave(next, 'outside-again');
      });
      await closed(kind);
      expect(write.mock.calls).toEqual(saves.some((way) => way === first) ? [[typed]] : []);
      expect(second).not.toHaveBeenCalled();
    });
  }

  it.each([
    ['quantity', 'step-up'], ['quantity', 'step-down'], ['count', 'step-up'], ['count', 'step-down'],
    ['quantity', 'remove'], ['quantity', 'action-edit'], ['price', 'action-edit'],
    ['quantity', 'digit'], ['price', 'digit'], ['count', 'digit'], ['price', 'discount'],
  ] as const)(`G2 ${look} leaving %s ignores %s`, async (kind, button) => {
    dimensions = size;
    const onRemove = vi.fn();
    const onPress = vi.fn();
    const { write, refused, panel } = await open(kind, {
      ...(button === 'remove' ? { value: 1, onRemove } : {}),
      actions: [{ id: 'edit', label: 'Edit', onPress }],
      quickDiscounts: [10],
    }, false);
    const finish = holdExit();
    if (button === 'remove' || button === 'action-edit') click(kind, button);
    else fireEvent.keyDown(panel, { key: 'Escape' });
    expect(onRemove).toHaveBeenCalledTimes(button === 'remove' ? 1 : 0);
    expect(onPress).toHaveBeenCalledTimes(button === 'action-edit' ? 1 : 0);
    expect(id(kind, 'panel').contains(panel)).toBe(true);
    if (button === 'digit') {
      click(kind, 'keypad-key-7');
      click(kind, 'done');
    } else if (button === 'discount') {
      fireEvent.click(screen.getByTestId('price-discount-10'));
      click(kind, 'done');
    } else click(kind, button);
    finish();
    await closed(kind);
    expect(write).not.toHaveBeenCalled();
    expect(refused).not.toHaveBeenCalled();
    expect(onRemove).toHaveBeenCalledTimes(button === 'remove' ? 1 : 0);
    expect(onPress).toHaveBeenCalledTimes(button === 'action-edit' ? 1 : 0);
  });

  it.each(['quantity', 'count'] as const)(`G3 ${look} %s steps again after the exit`, async (kind) => {
    dimensions = size;
    const { write, panel, trigger } = await open(kind, {}, false);
    const finish = holdExit();
    fireEvent.keyDown(panel, { key: 'Escape' });
    click(kind, 'step-up');
    expect(write).not.toHaveBeenCalled();
    finish();
    await closed(kind);
    fireEvent.click(trigger);
    await screen.findByTestId(`${kind}-popover-panel`);
    click(kind, 'step-up');
    expect(write.mock.calls).toEqual([[3]]);
  });

  it.each(['quantity', 'price', 'count'] as const)(`G4 ${look} %s held Enter on panel, Done and trigger`, async (kind) => {
    dimensions = size;
    const { panel, trigger, write } = await open(kind);
    const repeat = (element: Element) => fireEvent.keyDown(element, { key: 'Enter', repeat: true });
    for (let i = 0; i < 3; i++) repeat(panel);
    expect(id(kind, 'panel').contains(panel)).toBe(true);
    expect(write).not.toHaveBeenCalled();
    type('5');
    const done = id(kind, 'done');
    act(() => done.focus());
    expect(document.activeElement).toBe(done);
    for (let i = 0; i < 3; i++) {
      // today: Done allows the browser's default on a repeated Enter.
      expect(repeat(done)).toBe(true);
    }
    expect(write).not.toHaveBeenCalled();
    // jsdom does not send the focused button's click for Enter.
    expect(fireEvent.keyDown(done, { key: 'Enter' })).toBe(true);
    fireEvent.click(done);
    await closed(kind);
    expect(write.mock.calls).toEqual([[kind === 'price' ? 500 : 5]]);
    expect(document.activeElement).toBe(trigger);
    for (let i = 0; i < 3; i++) expect(repeat(trigger)).toBe(false);
    expect(write.mock.calls).toEqual([[kind === 'price' ? 500 : 5]]);
  });

  for (const way of ['scrim', 'confirm', 'escape']) {
    for (const opened of ['nothing', 'same', 'another']) {
      it.each([null, 'No'])(`G5 ${look} count via ${way}, ${opened} opened, late answer %s`, async (answer) => {
        dimensions = size;
        vi.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
        let resolve!: (value: string | null) => void;
        const pending = new Promise<string | null>((done) => { resolve = done; });
        const first = vi.fn<() => Promise<string | null> | null>(() => null).mockReturnValueOnce(pending);
        const second = vi.fn(() => null);
        const host = vi.fn();
        const otherHost = vi.fn();
        render(<>
          <QuantityKeypad name="Shirt" value={2} onCommit={first} onRefused={host} />
          <QuantityKeypad name="Mug" value={8} onCommit={second} onRefused={otherHost} />
          <PortalHost />
        </>);
        const [shirt, mug] = screen.getAllByTestId('count-popover-trigger');
        fireEvent.click(shirt);
        const panel = await screen.findByTestId('count-popover-panel');
        click('count', 'step-up');
        expect(id('count', 'qty-value').textContent).toBe('3');
        if (way === 'escape') fireEvent.keyDown(panel, { key: 'Escape' });
        else click('count', way === 'confirm' ? 'done' : 'overlay');
        await closed('count');
        if (opened !== 'nothing') {
          fireEvent.click(opened === 'same' ? shirt : mug);
          await screen.findByTestId('count-popover-panel');
        }
        expect(first.mock.calls).toEqual([[3]]);
        expect(second).not.toHaveBeenCalled();
        expect(host).not.toHaveBeenCalled();
        await act(async () => { resolve(answer); await pending; });
        expect(host.mock.calls).toEqual(answer === null ? [] : [['No']]);
        expect(screen.queryByRole('alert')).toBeNull();
        if (opened === 'nothing') {
          expect(screen.queryByTestId('count-popover')).toBeNull();
        } else {
          expect(id('count', 'qty-value').textContent).toBe(opened === 'same' ? '2' : '8');
          type('5');
          click('count', 'done');
          await closed('count');
        }
        expect(first.mock.calls).toEqual(opened === 'same' ? [[3], [5]] : [[3]]);
        expect(second.mock.calls).toEqual(opened === 'another' ? [[5]] : []);
        expect(host.mock.calls).toEqual(answer === null ? [] : [['No']]);
        expect(otherHost).not.toHaveBeenCalled();
      });
    }
  }

  it(`G6 quantity from ${look} and back keeps the typed number until Done`, async () => {
    dimensions = size;
    const { turn, write } = await open('quantity');
    type('5');
    for (const next of [size === phone ? wide : phone, size]) {
      dimensions = next;
      turn();
      await screen.findByTestId('quantity-popover-panel');
      expect(write).not.toHaveBeenCalled();
    }
    click('quantity', 'done');
    await closed('quantity');
    expect(write.mock.calls).toEqual([[5]]);
  });
}
