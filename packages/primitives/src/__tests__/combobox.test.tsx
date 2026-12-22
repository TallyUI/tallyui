import { act, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { Dimensions, Pressable, View } from 'react-native';
import { describe, it, expect, vi } from 'vitest';
import * as Combobox from '../combobox';
import { PortalHost } from '../portal';
import * as Tooltip from '../tooltip';

const FRUITS = [
  { value: 'apple', label: 'Apple' },
  { value: 'banana', label: 'Banana' },
  { value: 'cherry', label: 'Cherry' },
];

describe('Combobox', () => {
  const renderCombobox = (props: Record<string, any> = {}, items = FRUITS, contentProps = {}) =>
    render(
      <div>
        <PortalHost />
        <Combobox.Root {...props}>
          <Combobox.Input testID="input" placeholder="Search fruits..." />
          <Combobox.Trigger testID="trigger" />
          <Combobox.Portal>
            <Combobox.Content testID="content" {...contentProps}>
              {items.map((fruit) => (
                <Combobox.Item
                  key={fruit.value}
                  value={fruit.value}
                  label={fruit.label}
                  testID={`item-${fruit.value}`}
                >
                  <Combobox.ItemText />
                </Combobox.Item>
              ))}
              {items.length === 0 && (
                <Combobox.Empty testID="empty">
                  <span>No results</span>
                </Combobox.Empty>
              )}
            </Combobox.Content>
          </Combobox.Portal>
        </Combobox.Root>
      </div>
    );

  // -------------------------------------------------------------------------
  // ARIA roles
  // -------------------------------------------------------------------------

  it('input has role="combobox"', () => {
    renderCombobox({ defaultOpen: true });
    expect(screen.getByTestId('input').getAttribute('role')).toBe('combobox');
  });

  it('content has role="listbox"', () => {
    renderCombobox({ defaultOpen: true });
    expect(screen.getByTestId('content').getAttribute('role')).toBe('listbox');
  });

  it('items have role="option"', () => {
    renderCombobox({ defaultOpen: true });
    expect(screen.getByTestId('item-apple').getAttribute('role')).toBe('option');
    expect(screen.getByTestId('item-banana').getAttribute('role')).toBe('option');
  });

  it('trigger has role="button"', () => {
    renderCombobox();
    expect(screen.getByTestId('trigger').getAttribute('role')).toBe('button');
  });

  // -------------------------------------------------------------------------
  // aria-expanded
  // -------------------------------------------------------------------------

  it('aria-expanded on input reflects open state', () => {
    renderCombobox();
    const input = screen.getByTestId('input');
    expect(input.getAttribute('aria-expanded')).toBe('false');

    fireEvent.click(screen.getByTestId('trigger'));
    expect(input.getAttribute('aria-expanded')).toBe('true');
  });

  // -------------------------------------------------------------------------
  // aria-selected
  // -------------------------------------------------------------------------

  it('aria-selected is true on the selected item', () => {
    renderCombobox({
      defaultOpen: true,
      value: { value: 'apple', label: 'Apple' },
    });
    expect(screen.getByTestId('item-apple').getAttribute('aria-selected')).toBe('true');
    expect(screen.getByTestId('item-banana').getAttribute('aria-selected')).toBe('false');
  });

  // -------------------------------------------------------------------------
  // Selection
  // -------------------------------------------------------------------------

  it('selecting an item updates value and closes dropdown', () => {
    const onValueChange = vi.fn();
    renderCombobox({ onValueChange, defaultOpen: true });

    fireEvent.click(screen.getByTestId('item-apple'));

    expect(onValueChange).toHaveBeenCalledWith(
      expect.objectContaining({ value: 'apple', label: 'Apple' })
    );
    // Dropdown should be closed after selection
    expect(screen.queryByTestId('content')).toBeNull();
  });

  // -------------------------------------------------------------------------
  // Controlled value
  // -------------------------------------------------------------------------

  it('controlled value mode', () => {
    const onValueChange = vi.fn();
    const { rerender } = render(
      <div>
        <PortalHost />
        <Combobox.Root
          value={{ value: 'banana', label: 'Banana' }}
          onValueChange={onValueChange}
          defaultOpen
        >
          <Combobox.Input testID="input" placeholder="Search..." />
          <Combobox.Portal>
            <Combobox.Content testID="content">
              <Combobox.Item value="apple" label="Apple" testID="item-apple">
                <Combobox.ItemText />
              </Combobox.Item>
              <Combobox.Item value="banana" label="Banana" testID="item-banana">
                <Combobox.ItemText />
              </Combobox.Item>
            </Combobox.Content>
          </Combobox.Portal>
        </Combobox.Root>
      </div>
    );

    expect(screen.getByTestId('item-banana').getAttribute('aria-selected')).toBe('true');

    fireEvent.click(screen.getByTestId('item-apple'));
    expect(onValueChange).toHaveBeenCalledWith(
      expect.objectContaining({ value: 'apple', label: 'Apple' })
    );

    // Re-render with new controlled value
    rerender(
      <div>
        <PortalHost />
        <Combobox.Root
          value={{ value: 'apple', label: 'Apple' }}
          onValueChange={onValueChange}
          open
        >
          <Combobox.Input testID="input" placeholder="Search..." />
          <Combobox.Portal>
            <Combobox.Content testID="content">
              <Combobox.Item value="apple" label="Apple" testID="item-apple">
                <Combobox.ItemText />
              </Combobox.Item>
              <Combobox.Item value="banana" label="Banana" testID="item-banana">
                <Combobox.ItemText />
              </Combobox.Item>
            </Combobox.Content>
          </Combobox.Portal>
        </Combobox.Root>
      </div>
    );

    expect(screen.getByTestId('item-apple').getAttribute('aria-selected')).toBe('true');
    expect(screen.getByTestId('item-banana').getAttribute('aria-selected')).toBe('false');
  });

  describe('clearing the selection', () => {
    const [apple, banana] = FRUITS;

    function Host({ open, onValueChange }: Combobox.RootProps) {
      const [value, setValue] = useState<Combobox.Option>();
      return (
        <div>
          <PortalHost />
          <button onClick={() => setValue(undefined)}>Clear</button>
          <Combobox.Root value={value} defaultOpen open={open} onValueChange={(next) => {
            setValue(next);
            onValueChange?.(next);
          }}>
            <Combobox.Trigger testID="trigger" />
            <Combobox.Portal>
              <Combobox.Content>
                <Combobox.Item {...apple} testID="item-apple"><Combobox.ItemText /></Combobox.Item>
                <Combobox.Item {...banana} testID="item-banana"><Combobox.ItemText /></Combobox.Item>
              </Combobox.Content>
            </Combobox.Portal>
          </Combobox.Root>
        </div>
      );
    }

    it('C1: clears Banana while the menu stays open', () => {
      render(<Host open />);
      fireEvent.click(screen.getByTestId('item-banana'));
      expect(screen.getByTestId('item-banana').getAttribute('aria-selected')).toBe('true');
      fireEvent.click(screen.getByText('Clear'));
      expect(screen.getByTestId('item-banana').getAttribute('aria-selected')).toBe('false');
      expect(screen.queryByRole('option', { selected: true })).toBeNull();
    });

    it('C2: reopens empty after the host clears the pick', () => {
      const onValueChange = vi.fn();
      render(<Host onValueChange={onValueChange} />);
      fireEvent.click(screen.getByTestId('item-banana'));
      fireEvent.click(screen.getByText('Clear'));
      fireEvent.click(screen.getByTestId('trigger'));
      expect(screen.getByTestId('item-banana').getAttribute('aria-selected')).toBe('false');
      expect(screen.queryByRole('option', { selected: true })).toBeNull();
      expect(onValueChange).toHaveBeenCalledExactlyOnceWith(banana);
    });

    it('C3: picks Banana again after clearing', () => {
      const onValueChange = vi.fn();
      render(<Host onValueChange={onValueChange} />);
      fireEvent.click(screen.getByTestId('item-banana'));
      fireEvent.click(screen.getByText('Clear'));
      fireEvent.click(screen.getByTestId('trigger'));
      fireEvent.click(screen.getByTestId('item-banana'));
      fireEvent.click(screen.getByTestId('trigger'));
      expect(onValueChange.mock.calls).toEqual([[banana], [banana]]);
      expect(screen.getByTestId('item-banana').getAttribute('aria-selected')).toBe('true');
    });

    it('C4: stays empty when the host does not store the pick', () => {
      const onValueChange = vi.fn();
      renderCombobox({ value: undefined, defaultOpen: true, onValueChange });
      fireEvent.click(screen.getByTestId('item-banana'));
      fireEvent.click(screen.getByTestId('trigger'));
      expect(screen.getByTestId('item-banana').getAttribute('aria-selected')).toBe('false');
      expect(screen.queryByRole('option', { selected: true })).toBeNull();
      expect(onValueChange).toHaveBeenCalledExactlyOnceWith(banana);
    });

    it('C5: keeps the pick without a value prop, with or without a default', () => {
      for (const props of [{}, { defaultValue: apple }]) {
        const onValueChange = vi.fn();
        const { unmount } = renderCombobox({ ...props, defaultOpen: true, onValueChange });
        fireEvent.click(screen.getByTestId('item-banana'));
        fireEvent.click(screen.getByTestId('trigger'));
        expect(screen.getByTestId('item-banana').getAttribute('aria-selected')).toBe('true');
        expect(onValueChange).toHaveBeenCalledExactlyOnceWith(banana);
        unmount();
      }
    });

    it('C6: starts with the default and keeps the pick when value is undefined', () => {
      renderCombobox({ value: undefined, defaultValue: apple, defaultOpen: true });
      expect(screen.getByTestId('item-apple').getAttribute('aria-selected')).toBe('true');
      fireEvent.click(screen.getByTestId('item-banana'));
      fireEvent.click(screen.getByTestId('trigger'));
      expect(screen.getByTestId('item-banana').getAttribute('aria-selected')).toBe('true');
    });
  });

  // -------------------------------------------------------------------------
  // Controlled open
  // -------------------------------------------------------------------------

  it('controlled open mode', () => {
    const onOpenChange = vi.fn();
    renderCombobox({ open: true, onOpenChange });

    expect(screen.getByTestId('content')).toBeTruthy();

    fireEvent.click(screen.getByTestId('trigger'));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  // -------------------------------------------------------------------------
  // Search value
  // -------------------------------------------------------------------------

  it('search value updates on input change', () => {
    const onSearchValueChange = vi.fn();
    renderCombobox({ onSearchValueChange });

    const input = screen.getByTestId('input');
    fireEvent.change(input, { target: { value: 'app' } });

    expect(onSearchValueChange).toHaveBeenCalledWith('app');
  });

  // -------------------------------------------------------------------------
  // Trigger toggles dropdown
  // -------------------------------------------------------------------------

  it('trigger toggles dropdown open and closed', () => {
    renderCombobox();

    // Initially closed
    expect(screen.queryByTestId('content')).toBeNull();

    // Open
    fireEvent.click(screen.getByTestId('trigger'));
    expect(screen.getByTestId('content')).toBeTruthy();

    // Close
    fireEvent.click(screen.getByTestId('trigger'));
    expect(screen.queryByTestId('content')).toBeNull();
  });

  // -------------------------------------------------------------------------
  // Input opens dropdown on focus
  // -------------------------------------------------------------------------

  it('opens dropdown on input focus', () => {
    renderCombobox();

    expect(screen.queryByTestId('content')).toBeNull();

    fireEvent.focus(screen.getByTestId('input'));
    expect(screen.getByTestId('content')).toBeTruthy();
  });

  it('an Input onFocus prop runs and the input still opens the list', () => {
    const spy = vi.fn();
    render(
      <div>
        <PortalHost />
        <Combobox.Root>
          <Combobox.Input testID="input" placeholder="Search fruits..." onFocus={spy} />
          <Combobox.Trigger testID="trigger" />
          <Combobox.Portal>
            <Combobox.Content testID="content">
              <Combobox.Item value="apple" label="Apple" testID="item-apple">
                <Combobox.ItemText />
              </Combobox.Item>
            </Combobox.Content>
          </Combobox.Portal>
        </Combobox.Root>
      </div>
    );

    expect(screen.queryByTestId('content')).toBeNull();
    fireEvent.focus(screen.getByTestId('input'));
    expect(spy).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('content')).toBeTruthy();
  });

  // -------------------------------------------------------------------------
  // Input opens dropdown on typing
  // -------------------------------------------------------------------------

  it('opens dropdown when user types in input', () => {
    renderCombobox();

    expect(screen.queryByTestId('content')).toBeNull();

    fireEvent.change(screen.getByTestId('input'), { target: { value: 'b' } });
    expect(screen.getByTestId('content')).toBeTruthy();
  });

  // -------------------------------------------------------------------------
  // Empty component renders
  // -------------------------------------------------------------------------

  it('renders empty component when no items', () => {
    renderCombobox({ defaultOpen: true }, []);
    expect(screen.getByTestId('empty')).toBeTruthy();
    expect(screen.getByText('No results')).toBeTruthy();
  });

  // -------------------------------------------------------------------------
  // asChild
  // -------------------------------------------------------------------------

  it('asChild works on trigger', () => {
    render(
      <div>
        <PortalHost />
        <Combobox.Root>
          <Combobox.Input testID="input" placeholder="Search..." />
          <Combobox.Trigger asChild>
            <Pressable testID="custom-trigger">
              <View />
            </Pressable>
          </Combobox.Trigger>
          <Combobox.Portal>
            <Combobox.Content testID="content">
              <Combobox.Item value="apple" label="Apple" testID="item-apple">
                <Combobox.ItemText />
              </Combobox.Item>
            </Combobox.Content>
          </Combobox.Portal>
        </Combobox.Root>
      </div>
    );

    const trigger = screen.getByTestId('custom-trigger');
    // Slot merges role onto the child element
    expect(trigger.getAttribute('role')).toBe('button');

    fireEvent.click(trigger);
    expect(screen.getByTestId('content')).toBeTruthy();
  });

  // -------------------------------------------------------------------------
  // Input inside Trigger
  // -------------------------------------------------------------------------

  describe('Input inside Trigger', () => {
    const renderNested = () =>
      render(
        <div>
          <PortalHost />
          <Combobox.Root>
            <Combobox.Trigger testID="trigger">
              <Combobox.Input testID="input" />
            </Combobox.Trigger>
            <Combobox.Portal>
              <Combobox.Content testID="content">
                <Combobox.Item value="apple" label="Apple">
                  <Combobox.ItemText />
                </Combobox.Item>
              </Combobox.Content>
            </Combobox.Portal>
          </Combobox.Root>
        </div>
      );

    it('a click on the input opens the list and leaves it open', () => {
      renderNested();
      const input = screen.getByTestId('input');

      fireEvent.focus(input);
      fireEvent.click(input);
      expect(screen.getByTestId('content')).toBeTruthy();

      fireEvent.click(input);
      expect(screen.getByTestId('content')).toBeTruthy();
    });

    it('a click on a focused input reopens a closed list', () => {
      renderNested();
      expect(screen.queryByTestId('content')).toBeNull();

      fireEvent.click(screen.getByTestId('input'));
      expect(screen.getByTestId('content')).toBeTruthy();
    });

    it('a press on the Trigger outside the input toggles the list', () => {
      renderNested();
      const trigger = screen.getByTestId('trigger');

      fireEvent.click(trigger);
      expect(screen.getByTestId('content')).toBeTruthy();

      fireEvent.click(trigger);
      expect(screen.queryByTestId('content')).toBeNull();
    });
  });

  // -------------------------------------------------------------------------
  // positioning
  // -------------------------------------------------------------------------

  describe('positioning', () => {
    it('re-measures the trigger on a window size change while open, and stops listening on close', async ({ onTestFinished }) => {
      const remove = vi.fn();
      let change!: () => void;
      const listener = vi.spyOn(Dimensions, 'addEventListener').mockImplementation((_type, handler) => {
        change = () => handler({ window: Dimensions.get('window'), screen: Dimensions.get('screen') });
        return { remove } as unknown as ReturnType<typeof Dimensions.addEventListener>;
      });
      onTestFinished(() => listener.mockRestore());

      renderCombobox();
      const trigger = screen.getByTestId('trigger');
      let width = 200;
      const measureInWindow = vi.fn((cb: (x: number, y: number, width: number, height: number) => void) =>
        cb(10, 20, width, 40)
      );
      Object.assign(trigger, { measureInWindow });
      fireEvent.click(trigger);
      await waitFor(() => {
        expect(getComputedStyle(screen.getByTestId('content')).minWidth).toBe('200px');
      });
      width = 260;
      const before = measureInWindow.mock.calls.length;

      act(change);
      expect(measureInWindow.mock.calls.length).toBeGreaterThan(before);
      await waitFor(() => {
        expect(getComputedStyle(screen.getByTestId('content')).minWidth).toBe('260px');
      });

      fireEvent.keyDown(document, { key: 'Escape' });
      expect(remove).toHaveBeenCalled();
    });

    it('on web measures the Trigger, not the Input, when it opens', () => {
      renderCombobox();
      const trigger = screen.getByTestId('trigger');
      const input = screen.getByTestId('input');
      const triggerStub = { measure: vi.fn(), measureInWindow: vi.fn() };
      const inputStub = { measure: vi.fn(), measureInWindow: vi.fn() };
      Object.assign(trigger, triggerStub);
      Object.assign(input, inputStub);

      fireEvent.click(trigger);

      expect(triggerStub.measureInWindow).toHaveBeenCalled();
      expect(inputStub.measureInWindow).not.toHaveBeenCalled();
      expect(triggerStub.measure).not.toHaveBeenCalled();
      expect(inputStub.measure).not.toHaveBeenCalled();
    });

    it('without a Trigger measures the Input', () => {
      render(
        <div>
          <PortalHost />
          <Combobox.Root>
            <Combobox.Input testID="input" placeholder="Search..." />
            <Combobox.Portal>
              <Combobox.Content testID="content">
                <Combobox.Item value="apple" label="Apple">
                  <Combobox.ItemText />
                </Combobox.Item>
              </Combobox.Content>
            </Combobox.Portal>
          </Combobox.Root>
        </div>
      );
      const input = screen.getByTestId('input');
      const measureInWindow = vi.fn();
      Object.assign(input, { measureInWindow });

      fireEvent.focus(input);

      expect(measureInWindow).toHaveBeenCalled();
    });

    it("content is at least the anchor's width", async () => {
      renderCombobox();
      const trigger = screen.getByTestId('trigger');
      Object.assign(trigger, {
        measureInWindow: (cb: (x: number, y: number, width: number, height: number) => void) =>
          cb(10, 20, 200, 40),
      });

      fireEvent.click(trigger);

      await waitFor(() => {
        expect(getComputedStyle(screen.getByTestId('content')).minWidth).toBe('200px');
      });
    });
  });

  describe('Escape', () => {
    it('C1: Escape closes the open list', () => {
      renderCombobox({ defaultOpen: true });
      expect(screen.getByTestId('content')).toBeTruthy();
      fireEvent.keyDown(document, { key: 'Escape' });
      expect(screen.queryByTestId('content')).toBeNull();
    });

    it('C2: onEscapeKeyDown can keep it open', () => {
      const onEscapeKeyDown = vi.fn((event: KeyboardEvent) => event.preventDefault());
      renderCombobox({ defaultOpen: true }, FRUITS, { onEscapeKeyDown });
      fireEvent.keyDown(document, { key: 'Escape' });
      expect(screen.getByTestId('content')).toBeTruthy();
      expect(onEscapeKeyDown).toHaveBeenCalledTimes(1);
    });

    it('C3: Escape leaves the typed search in the input', () => {
      renderCombobox();
      const input = screen.getByTestId('input') as HTMLInputElement;
      fireEvent.change(input, { target: { value: 'ban' } });
      expect(screen.getByTestId('content')).toBeTruthy();
      fireEvent.keyDown(document, { key: 'Escape' });
      expect(screen.queryByTestId('content')).toBeNull();
      expect(input.value).toBe('ban');
    });

    it('C4: Escape fired on the focused input itself closes the list', () => {
      renderCombobox({ defaultOpen: true });
      fireEvent.keyDown(screen.getByTestId('input'), { key: 'Escape' });
      expect(screen.queryByTestId('content')).toBeNull();
    });
  });

  describe('outside press', () => {
    it('P1: a pointerdown on the body closes the open list', () => {
      renderCombobox({ defaultOpen: true });
      fireEvent.pointerDown(document.body);
      expect(screen.queryByTestId('content')).toBeNull();
    });

    it('CT1: a touch pointerdown on the body leaves it open (it may be a scroll); the click then closes it', () => {
      renderCombobox({ defaultOpen: true });
      fireEvent.pointerDown(document.body, { pointerType: 'touch' });
      expect(screen.getByTestId('content')).toBeTruthy();
      fireEvent.click(document.body, { detail: 1 });
      expect(screen.queryByTestId('content')).toBeNull();
    });

    it('P2: a pointerdown inside the content keeps it open', () => {
      renderCombobox({ defaultOpen: true });
      fireEvent.pointerDown(screen.getByTestId('item-apple'));
      expect(screen.getByTestId('content')).toBeTruthy();
    });

    it('P3: a pointerdown on the Trigger keeps it open', () => {
      const onOpenChange = vi.fn();
      renderCombobox({ open: true, onOpenChange });
      fireEvent.pointerDown(screen.getByTestId('trigger'));
      expect(onOpenChange).not.toHaveBeenCalled();
    });

    // renderCombobox's Input sits outside both the Content and the Trigger, so only inputRef covers it.
    it('P4: a pointerdown on the Input keeps it open', () => {
      renderCombobox({ defaultOpen: true });
      fireEvent.pointerDown(screen.getByTestId('input'));
      expect(screen.getByTestId('content')).toBeTruthy();
    });

    it('P5: an outside pointerdown leaves the typed search in the input', () => {
      renderCombobox();
      const input = screen.getByTestId('input') as HTMLInputElement;
      fireEvent.change(input, { target: { value: 'ban' } });
      expect(screen.getByTestId('content')).toBeTruthy();
      fireEvent.pointerDown(document.body);
      expect(screen.queryByTestId('content')).toBeNull();
      expect(input.value).toBe('ban');
    });

    it('P6: with two open lists, an outside pointerdown closes only the top one', () => {
      const one = (key: string) => (
        <Combobox.Root defaultOpen>
          <Combobox.Trigger testID={`trigger-${key}`} />
          <Combobox.Portal>
            <Combobox.Content testID={`content-${key}`}>
              <Combobox.Item value="apple" label="Apple"><Combobox.ItemText /></Combobox.Item>
            </Combobox.Content>
          </Combobox.Portal>
        </Combobox.Root>
      );
      render(<div><PortalHost />{one('a')}{one('b')}</div>);
      fireEvent.pointerDown(document.body);
      expect(screen.queryByTestId('content-b')).toBeNull();
      expect(screen.getByTestId('content-a')).toBeTruthy();
    });

    it('P7: an open Tooltip above the list does not block its outside press', () => {
      render(
        <div>
          <PortalHost />
          <Combobox.Root defaultOpen>
            <Combobox.Input testID="input" placeholder="Search fruits..." />
            <Combobox.Trigger testID="trigger" />
            <Combobox.Portal>
              <Combobox.Content testID="content">
                <Combobox.Item value="apple" label="Apple" testID="item-apple">
                  <Combobox.ItemText />
                </Combobox.Item>
              </Combobox.Content>
            </Combobox.Portal>
          </Combobox.Root>
          <Tooltip.Root delayDuration={0}>
            <Tooltip.Trigger testID="tip-trigger" />
            <Tooltip.Portal>
              <Tooltip.Content testID="tooltip">tip</Tooltip.Content>
            </Tooltip.Portal>
          </Tooltip.Root>
        </div>
      );
      expect(screen.getByTestId('content')).toBeTruthy();
      fireEvent.pointerEnter(screen.getByTestId('tip-trigger'));
      expect(screen.getByTestId('tooltip')).toBeTruthy();
      fireEvent.pointerDown(document.body);
      expect(screen.queryByTestId('content')).toBeNull();
    });
  });
});
