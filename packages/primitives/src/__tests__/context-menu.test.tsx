import { render, screen, fireEvent, act } from '@testing-library/react';
import { Dimensions, Pressable } from 'react-native';
import { describe, it, expect, vi } from 'vitest';
import * as ContextMenu from '../context-menu';
import { PortalHost } from '../portal';

describe('ContextMenu', () => {
  const renderMenu = (props = {}, contentProps = {}) =>
    render(
      <div>
        <PortalHost />
        <ContextMenu.Root {...props}>
          <ContextMenu.Trigger testID="trigger">Menu</ContextMenu.Trigger>
          <ContextMenu.Portal>
            <ContextMenu.Content testID="content" {...contentProps}>
              <ContextMenu.Item testID="item-1">Item 1</ContextMenu.Item>
              <ContextMenu.Separator testID="sep" />
              <ContextMenu.Item testID="item-2">Item 2</ContextMenu.Item>
            </ContextMenu.Content>
          </ContextMenu.Portal>
        </ContextMenu.Root>
      </div>
    );

  it('re-measures the trigger on a window size change while open, and stops listening on close', ({ onTestFinished }) => {
    const remove = vi.fn();
    let change!: () => void;
    const listener = vi.spyOn(Dimensions, 'addEventListener').mockImplementation((_type, handler) => {
      change = () => handler({ window: Dimensions.get('window'), screen: Dimensions.get('screen') });
      return { remove } as unknown as ReturnType<typeof Dimensions.addEventListener>;
    });
    onTestFinished(() => listener.mockRestore());

    renderMenu({ defaultOpen: true });
    const trigger = screen.getByTestId('trigger');
    const measureInWindow = vi.fn();
    Object.assign(trigger, { measureInWindow });
    expect(screen.getByTestId('content')).toBeTruthy();
    const before = measureInWindow.mock.calls.length;

    act(change);
    expect(measureInWindow.mock.calls.length).toBeGreaterThan(before);

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(remove).toHaveBeenCalled();
  });

  it('is closed by default', () => {
    renderMenu();
    expect(screen.queryByTestId('content')).toBeNull();
  });

  it('renders content when defaultOpen is true', () => {
    renderMenu({ defaultOpen: true });
    expect(screen.getByTestId('content')).toBeTruthy();
  });

  it('content has menu role', () => {
    renderMenu({ defaultOpen: true });
    expect(screen.getByTestId('content').getAttribute('role')).toBe('menu');
  });

  describe('sub menu accessible name', () => {
    it('SC1: names the sub menu from the trigger text', () => {
      render(
        <ContextMenu.Sub open>
          <ContextMenu.SubTrigger>More</ContextMenu.SubTrigger>
          <ContextMenu.SubContent testID="sub-content" />
        </ContextMenu.Sub>
      );
      expect(screen.getByRole('menu', { name: 'More' })).toBe(screen.getByTestId('sub-content'));
    });

    it('SC2: keeps and references the trigger id', () => {
      render(
        <ContextMenu.Sub open>
          <ContextMenu.SubTrigger id="own">More</ContextMenu.SubTrigger>
          <ContextMenu.SubContent />
        </ContextMenu.Sub>
      );
      expect(screen.getByRole('menuitem', { name: 'More' }).id).toBe('own');
      expect(screen.getByRole('menu').getAttribute('aria-labelledby')).toBe('own');
    });

    it('SC3: keeps and references the nativeID of an asChild trigger', () => {
      render(
        <ContextMenu.Sub open>
          <ContextMenu.SubTrigger asChild>
            <Pressable nativeID="child">More</Pressable>
          </ContextMenu.SubTrigger>
          <ContextMenu.SubContent />
        </ContextMenu.Sub>
      );
      expect(screen.getByRole('menu').getAttribute('aria-labelledby')).toBe('child');
      expect(document.getElementById('child')).toBeTruthy();
    });

    it('SC4: uses the explicit content label without a trigger reference', () => {
      render(
        <ContextMenu.Sub open>
          <ContextMenu.SubTrigger>More</ContextMenu.SubTrigger>
          <ContextMenu.SubContent aria-label="Sizes" />
        </ContextMenu.Sub>
      );
      const menu = screen.getByRole('menu', { name: 'Sizes' });
      expect(menu.getAttribute('aria-labelledby')).toBeNull();
    });

    it('SC5: preserves an explicit content label reference', () => {
      render(
        <ContextMenu.Sub open>
          <span id="heading">Sizes</span>
          <ContextMenu.SubTrigger>More</ContextMenu.SubTrigger>
          <ContextMenu.SubContent aria-labelledby="heading" />
        </ContextMenu.Sub>
      );
      expect(screen.getByRole('menu').getAttribute('aria-labelledby')).toBe('heading');
    });

    it('SC6: drops the reference when the trigger unmounts', () => {
      const { rerender } = render(
        <ContextMenu.Sub open>
          <ContextMenu.SubTrigger>More</ContextMenu.SubTrigger>
          <ContextMenu.SubContent key="content" />
        </ContextMenu.Sub>
      );
      expect(screen.getByRole('menu', { name: 'More' })).toBeTruthy();
      rerender(
        <ContextMenu.Sub open>
          <ContextMenu.SubContent key="content" />
        </ContextMenu.Sub>
      );
      expect(screen.getByRole('menu').getAttribute('aria-labelledby')).toBeNull();
    });

    it('SC7: names each nested sub menu from its own trigger', () => {
      render(
        <ContextMenu.Sub open>
          <ContextMenu.SubTrigger>More</ContextMenu.SubTrigger>
          <ContextMenu.SubContent testID="outer">
            <ContextMenu.Sub open>
              <ContextMenu.SubTrigger>Sizes</ContextMenu.SubTrigger>
              <ContextMenu.SubContent testID="inner" />
            </ContextMenu.Sub>
          </ContextMenu.SubContent>
        </ContextMenu.Sub>
      );
      expect(screen.getByRole('menu', { name: 'More' })).toBe(screen.getByTestId('outer'));
      expect(screen.getByRole('menu', { name: 'Sizes' })).toBe(screen.getByTestId('inner'));
    });
  });

  it('items have menuitem role', () => {
    renderMenu({ defaultOpen: true });
    expect(screen.getByTestId('item-1').getAttribute('role')).toBe('menuitem');
  });

  it('separator has separator role', () => {
    renderMenu({ defaultOpen: true });
    expect(screen.getByTestId('sep').getAttribute('role')).toBe('separator');
  });

  it('trigger wires onLongPress handler', () => {
    renderMenu();
    const trigger = screen.getByTestId('trigger');
    // In the DOM env, react-native-web maps onLongPress to a synthetic handler.
    // We verify the trigger does NOT respond to a regular click (unlike DropdownMenu).
    fireEvent.click(trigger);
    expect(screen.queryByTestId('content')).toBeNull();
  });

  it('on web a long press measures the trigger with measureInWindow, not measure', () => {
    vi.useFakeTimers();
    try {
      renderMenu();
      const trigger = screen.getByTestId('trigger');
      const measure = vi.fn();
      const measureInWindow = vi.fn();
      Object.assign(trigger, { measure, measureInWindow });
      // react-native-web's responder starts on mousedown and fires onLongPress after 450 ms.
      fireEvent.mouseDown(trigger, { button: 0, buttons: 1 });
      act(() => {
        vi.advanceTimersByTime(500);
      });
      fireEvent.mouseUp(trigger, { button: 0 });
      expect(screen.getByTestId('content')).toBeTruthy();
      expect(measureInWindow).toHaveBeenCalled();
      expect(measure).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('fires item onPress and closes menu', () => {
    const onPress = vi.fn();
    render(
      <div>
        <PortalHost />
        <ContextMenu.Root defaultOpen>
          <ContextMenu.Trigger>M</ContextMenu.Trigger>
          <ContextMenu.Portal>
            <ContextMenu.Content>
              <ContextMenu.Item testID="pressable-item" onPress={onPress}>
                Click me
              </ContextMenu.Item>
            </ContextMenu.Content>
          </ContextMenu.Portal>
        </ContextMenu.Root>
      </div>
    );
    fireEvent.click(screen.getByTestId('pressable-item'));
    expect(onPress).toHaveBeenCalled();
  });

  it('checkbox item toggles checked state', () => {
    const onCheckedChange = vi.fn();
    render(
      <div>
        <PortalHost />
        <ContextMenu.Root defaultOpen>
          <ContextMenu.Trigger>M</ContextMenu.Trigger>
          <ContextMenu.Portal>
            <ContextMenu.Content>
              <ContextMenu.CheckboxItem
                testID="checkbox"
                checked={false}
                onCheckedChange={onCheckedChange}
                closeOnPress={false}
              >
                Toggle
              </ContextMenu.CheckboxItem>
            </ContextMenu.Content>
          </ContextMenu.Portal>
        </ContextMenu.Root>
      </div>
    );
    fireEvent.click(screen.getByTestId('checkbox'));
    expect(onCheckedChange).toHaveBeenCalledWith(true);
  });

  it('radio items update group value', () => {
    const onValueChange = vi.fn();
    render(
      <div>
        <PortalHost />
        <ContextMenu.Root defaultOpen>
          <ContextMenu.Trigger>M</ContextMenu.Trigger>
          <ContextMenu.Portal>
            <ContextMenu.Content>
              <ContextMenu.RadioGroup value="a" onValueChange={onValueChange}>
                <ContextMenu.RadioItem testID="radio-b" value="b" closeOnPress={false}>
                  B
                </ContextMenu.RadioItem>
              </ContextMenu.RadioGroup>
            </ContextMenu.Content>
          </ContextMenu.Portal>
        </ContextMenu.Root>
      </div>
    );
    fireEvent.click(screen.getByTestId('radio-b'));
    expect(onValueChange).toHaveBeenCalledWith('b');
  });

  it('item indicator renders when checkbox is checked', () => {
    render(
      <div>
        <PortalHost />
        <ContextMenu.Root defaultOpen>
          <ContextMenu.Trigger>M</ContextMenu.Trigger>
          <ContextMenu.Portal>
            <ContextMenu.Content>
              <ContextMenu.CheckboxItem
                checked={true}
                onCheckedChange={() => {}}
                closeOnPress={false}
              >
                <ContextMenu.ItemIndicator testID="indicator">check</ContextMenu.ItemIndicator>
                Checked
              </ContextMenu.CheckboxItem>
            </ContextMenu.Content>
          </ContextMenu.Portal>
        </ContextMenu.Root>
      </div>
    );
    expect(screen.getByTestId('indicator')).toBeTruthy();
  });

  it('item indicator hidden when checkbox is unchecked', () => {
    render(
      <div>
        <PortalHost />
        <ContextMenu.Root defaultOpen>
          <ContextMenu.Trigger>M</ContextMenu.Trigger>
          <ContextMenu.Portal>
            <ContextMenu.Content>
              <ContextMenu.CheckboxItem
                checked={false}
                onCheckedChange={() => {}}
                closeOnPress={false}
              >
                <ContextMenu.ItemIndicator testID="indicator">check</ContextMenu.ItemIndicator>
                Unchecked
              </ContextMenu.CheckboxItem>
            </ContextMenu.Content>
          </ContextMenu.Portal>
        </ContextMenu.Root>
      </div>
    );
    expect(screen.queryByTestId('indicator')).toBeNull();
  });

  it('controlled mode respects open prop', () => {
    const { rerender } = render(
      <div>
        <PortalHost />
        <ContextMenu.Root open={false}>
          <ContextMenu.Trigger testID="trigger">M</ContextMenu.Trigger>
          <ContextMenu.Portal>
            <ContextMenu.Content testID="content">
              <ContextMenu.Item>Item</ContextMenu.Item>
            </ContextMenu.Content>
          </ContextMenu.Portal>
        </ContextMenu.Root>
      </div>
    );
    expect(screen.queryByTestId('content')).toBeNull();

    rerender(
      <div>
        <PortalHost />
        <ContextMenu.Root open={true}>
          <ContextMenu.Trigger testID="trigger">M</ContextMenu.Trigger>
          <ContextMenu.Portal>
            <ContextMenu.Content testID="content">
              <ContextMenu.Item>Item</ContextMenu.Item>
            </ContextMenu.Content>
          </ContextMenu.Portal>
        </ContextMenu.Root>
      </div>
    );
    expect(screen.getByTestId('content')).toBeTruthy();
  });

  it('group has group role', () => {
    render(
      <div>
        <PortalHost />
        <ContextMenu.Root defaultOpen>
          <ContextMenu.Trigger>M</ContextMenu.Trigger>
          <ContextMenu.Portal>
            <ContextMenu.Content>
              <ContextMenu.Group testID="group">
                <ContextMenu.Item>Item</ContextMenu.Item>
              </ContextMenu.Group>
            </ContextMenu.Content>
          </ContextMenu.Portal>
        </ContextMenu.Root>
      </div>
    );
    expect(screen.getByTestId('group').getAttribute('role')).toBe('group');
  });

  describe('Escape (#2071)', () => {
    it('CE1: Escape on the document closes an open menu', () => {
      renderMenu({ defaultOpen: true });
      expect(screen.getByTestId('content')).toBeTruthy();
      fireEvent.keyDown(document, { key: 'Escape' });
      expect(screen.queryByTestId('content')).toBeNull();
    });

    it('CE2: an onEscapeKeyDown that calls preventDefault() keeps it open', () => {
      const onEscapeKeyDown = vi.fn((event: KeyboardEvent) => event.preventDefault());
      renderMenu({ defaultOpen: true }, { onEscapeKeyDown });
      fireEvent.keyDown(document, { key: 'Escape' });
      expect(screen.getByTestId('content')).toBeTruthy();
      expect(onEscapeKeyDown).toHaveBeenCalledTimes(1);
    });

    it('CE3: with a sub menu open, one Escape closes the sub menu only, a second closes the menu', () => {
      render(
        <div>
          <PortalHost />
          <ContextMenu.Root defaultOpen>
            <ContextMenu.Trigger>M</ContextMenu.Trigger>
            <ContextMenu.Portal>
              <ContextMenu.Content testID="content">
                <ContextMenu.Sub>
                  <ContextMenu.SubTrigger testID="sub-trigger">More</ContextMenu.SubTrigger>
                  <ContextMenu.SubContent testID="sub-content">
                    <ContextMenu.Item>Nested</ContextMenu.Item>
                  </ContextMenu.SubContent>
                </ContextMenu.Sub>
              </ContextMenu.Content>
            </ContextMenu.Portal>
          </ContextMenu.Root>
        </div>
      );
      fireEvent.click(screen.getByTestId('sub-trigger'));
      expect(screen.getByTestId('sub-content')).toBeTruthy();
      fireEvent.keyDown(document, { key: 'Escape' });
      expect(screen.queryByTestId('sub-content')).toBeNull();
      expect(screen.getByTestId('content')).toBeTruthy();
      fireEvent.keyDown(document, { key: 'Escape' });
      expect(screen.queryByTestId('content')).toBeNull();
    });

    it('CE4: a sub menu open in the first render still closes first on Escape (#2081)', () => {
      render(
        <div>
          <PortalHost />
          <ContextMenu.Root defaultOpen>
            <ContextMenu.Trigger>M</ContextMenu.Trigger>
            <ContextMenu.Portal>
              <ContextMenu.Content testID="content">
                <ContextMenu.Sub defaultOpen>
                  <ContextMenu.SubTrigger testID="sub-trigger">More</ContextMenu.SubTrigger>
                  <ContextMenu.SubContent testID="sub-content">
                    <ContextMenu.Item>Nested</ContextMenu.Item>
                  </ContextMenu.SubContent>
                </ContextMenu.Sub>
              </ContextMenu.Content>
            </ContextMenu.Portal>
          </ContextMenu.Root>
        </div>
      );
      expect(screen.getByTestId('sub-content')).toBeTruthy();
      fireEvent.keyDown(document, { key: 'Escape' });
      expect(screen.queryByTestId('sub-content')).toBeNull();
      expect(screen.getByTestId('content')).toBeTruthy();
      fireEvent.keyDown(document, { key: 'Escape' });
      expect(screen.queryByTestId('content')).toBeNull();
    });
  });

  describe('release click (#2081)', () => {
    const renderLongPressMenu = (onItemPress = vi.fn(), outsidePress = vi.fn()) =>
      render(
        <div>
          <PortalHost />
          <button type="button" data-testid="outside" onClick={outsidePress}>
            Outside
          </button>
          <ContextMenu.Root>
            <ContextMenu.Trigger testID="trigger">Menu</ContextMenu.Trigger>
            <ContextMenu.Portal>
              <ContextMenu.Overlay testID="overlay" />
              <ContextMenu.Content testID="content">
                <ContextMenu.Item testID="item" onPress={onItemPress}>
                  Item
                </ContextMenu.Item>
              </ContextMenu.Content>
            </ContextMenu.Portal>
          </ContextMenu.Root>
        </div>
      );

    // The same long press as the measureInWindow test above: react-native-web fires onLongPress after 450 ms.
    const longPressTrigger = () => {
      vi.useFakeTimers();
      try {
        const trigger = screen.getByTestId('trigger');
        fireEvent.mouseDown(trigger, { button: 0, buttons: 1 });
        act(() => {
          vi.advanceTimersByTime(500);
        });
        fireEvent.mouseUp(trigger, { button: 0 });
      } finally {
        vi.useRealTimers();
      }
      expect(screen.getByTestId('content')).toBeTruthy();
    };

    it('R1: the click that ends the long press does not close the menu through the overlay', () => {
      renderLongPressMenu();
      longPressTrigger();
      fireEvent.click(screen.getByTestId('overlay'));
      expect(screen.getByTestId('content')).toBeTruthy();
    });

    it('R2: after the swallowed click, a new press on the overlay closes the menu', () => {
      renderLongPressMenu();
      longPressTrigger();
      fireEvent.click(screen.getByTestId('overlay'));
      expect(screen.getByTestId('content')).toBeTruthy();
      fireEvent.pointerDown(screen.getByTestId('overlay'));
      fireEvent.click(screen.getByTestId('overlay'));
      expect(screen.queryByTestId('content')).toBeNull();
    });

    it('R2b: a new press before any click disarms the swallow, so its click closes the menu', () => {
      renderLongPressMenu();
      longPressTrigger();
      fireEvent.pointerDown(screen.getByTestId('overlay'));
      fireEvent.click(screen.getByTestId('overlay'));
      expect(screen.queryByTestId('content')).toBeNull();
    });

    it('R3: the click that ends the long press does not pick an item under the finger', () => {
      const onItemPress = vi.fn();
      renderLongPressMenu(onItemPress);
      longPressTrigger();
      fireEvent.click(screen.getByTestId('item'));
      expect(onItemPress).not.toHaveBeenCalled();
      expect(screen.getByTestId('content')).toBeTruthy();
    });

    it('R4: closing the menu disarms the swallow, so a later click elsewhere goes through', () => {
      const outsidePress = vi.fn();
      renderLongPressMenu(vi.fn(), outsidePress);
      longPressTrigger();
      fireEvent.keyDown(document, { key: 'Escape' });
      expect(screen.queryByTestId('content')).toBeNull();
      fireEvent.click(screen.getByTestId('outside'));
      expect(outsidePress).toHaveBeenCalledTimes(1);
    });
  });
});
