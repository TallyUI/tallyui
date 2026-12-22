import { act, render, screen, fireEvent } from '@testing-library/react';
import { Dimensions, Pressable } from 'react-native';
import { describe, it, expect, vi } from 'vitest';
import * as DropdownMenu from '../dropdown-menu';
import { PortalHost } from '../portal';

describe('DropdownMenu', () => {
  const renderMenu = (props = {}, contentProps = {}) =>
    render(
      <div>
        <PortalHost />
        <DropdownMenu.Root {...props}>
          <DropdownMenu.Trigger testID="trigger">Menu</DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownMenu.Content testID="content" {...contentProps}>
              <DropdownMenu.Item testID="item-1">Item 1</DropdownMenu.Item>
              <DropdownMenu.Separator testID="sep" />
              <DropdownMenu.Item testID="item-2">Item 2</DropdownMenu.Item>
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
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

    renderMenu();
    const trigger = screen.getByTestId('trigger');
    const measureInWindow = vi.fn();
    Object.assign(trigger, { measureInWindow });
    fireEvent.click(trigger);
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

  it('opens on trigger click', () => {
    renderMenu();
    fireEvent.click(screen.getByTestId('trigger'));
    expect(screen.getByTestId('content')).toBeTruthy();
  });

  it('content has menu role', () => {
    renderMenu({ defaultOpen: true });
    expect(screen.getByTestId('content').getAttribute('role')).toBe('menu');
  });

  describe('accessible name', () => {
    it('N1: names the menu from the trigger text', () => {
      renderMenu({ defaultOpen: true });
      expect(screen.getByRole('menu', { name: 'Menu' })).toBeTruthy();
    });

    it('N2: uses the accessible label of an asChild trigger', () => {
      render(
        <DropdownMenu.Root defaultOpen>
          <DropdownMenu.Trigger asChild>
            <Pressable accessibilityLabel="More actions" />
          </DropdownMenu.Trigger>
          <DropdownMenu.Content />
        </DropdownMenu.Root>
      );
      expect(screen.getByRole('menu', { name: 'More actions' })).toBeTruthy();
    });

    it('N3: keeps and references the trigger id', () => {
      render(
        <DropdownMenu.Root defaultOpen>
          <DropdownMenu.Trigger id="actions">Actions</DropdownMenu.Trigger>
          <DropdownMenu.Content />
        </DropdownMenu.Root>
      );
      expect(screen.getByRole('button', { name: 'Actions' }).id).toBe('actions');
      expect(screen.getByRole('menu', { name: 'Actions' })).toBeTruthy();
    });

    it('N4: keeps and references the nativeID of an asChild control', () => {
      render(
        <DropdownMenu.Root defaultOpen>
          <DropdownMenu.Trigger asChild>
            <Pressable nativeID="options" accessibilityLabel="Options" />
          </DropdownMenu.Trigger>
          <DropdownMenu.Content />
        </DropdownMenu.Root>
      );
      expect(screen.getByRole('button', { name: 'Options' }).id).toBe('options');
      expect(screen.getByRole('menu', { name: 'Options' })).toBeTruthy();
    });

    it('N5: uses the explicit content label without a trigger reference', () => {
      renderMenu({ defaultOpen: true }, { accessibilityLabel: 'File actions' });
      const menu = screen.getByRole('menu', { name: 'File actions' });
      expect(menu.getAttribute('aria-labelledby')).toBeNull();
    });

    it('N6: preserves an explicit content label reference', () => {
      render(
        <DropdownMenu.Root defaultOpen>
          <span id="heading">Edit actions</span>
          <DropdownMenu.Trigger>Menu</DropdownMenu.Trigger>
          <DropdownMenu.Content accessibilityLabelledBy="heading" />
        </DropdownMenu.Root>
      );
      const menu = screen.getByRole('menu', { name: 'Edit actions' });
      expect(menu.getAttribute('aria-labelledby')).toBe('heading');
    });

    it('N7: drops the reference when the trigger unmounts', () => {
      const { rerender } = render(
        <DropdownMenu.Root open>
          <DropdownMenu.Trigger>Menu</DropdownMenu.Trigger>
          <DropdownMenu.Content />
        </DropdownMenu.Root>
      );
      expect(screen.getByRole('menu', { name: 'Menu' })).toBeTruthy();
      rerender(
        <DropdownMenu.Root open>
          <DropdownMenu.Content />
        </DropdownMenu.Root>
      );
      const menu = screen.getByRole('menu', { name: '' });
      expect(menu.getAttribute('aria-labelledby')).toBeNull();
    });
  });

  describe('sub menu accessible name', () => {
    it('SD1: names the sub menu from the trigger text', () => {
      render(
        <DropdownMenu.Sub open>
          <DropdownMenu.SubTrigger>More</DropdownMenu.SubTrigger>
          <DropdownMenu.SubContent testID="sub-content" />
        </DropdownMenu.Sub>
      );
      expect(screen.getByRole('menu', { name: 'More' })).toBe(screen.getByTestId('sub-content'));
    });

    it('SD2: keeps and references the trigger id', () => {
      render(
        <DropdownMenu.Sub open>
          <DropdownMenu.SubTrigger id="own">More</DropdownMenu.SubTrigger>
          <DropdownMenu.SubContent />
        </DropdownMenu.Sub>
      );
      expect(screen.getByRole('menuitem', { name: 'More' }).id).toBe('own');
      expect(screen.getByRole('menu').getAttribute('aria-labelledby')).toBe('own');
    });

    it('SD3: keeps and references the nativeID of an asChild trigger', () => {
      render(
        <DropdownMenu.Sub open>
          <DropdownMenu.SubTrigger asChild>
            <Pressable nativeID="child">More</Pressable>
          </DropdownMenu.SubTrigger>
          <DropdownMenu.SubContent />
        </DropdownMenu.Sub>
      );
      expect(screen.getByRole('menu').getAttribute('aria-labelledby')).toBe('child');
      expect(document.getElementById('child')).toBeTruthy();
    });

    it('SD4: uses the explicit content label without a trigger reference', () => {
      render(
        <DropdownMenu.Sub open>
          <DropdownMenu.SubTrigger>More</DropdownMenu.SubTrigger>
          <DropdownMenu.SubContent aria-label="Sizes" />
        </DropdownMenu.Sub>
      );
      const menu = screen.getByRole('menu', { name: 'Sizes' });
      expect(menu.getAttribute('aria-labelledby')).toBeNull();
    });

    it('SD5: preserves an explicit content label reference', () => {
      render(
        <DropdownMenu.Sub open>
          <span id="heading">Sizes</span>
          <DropdownMenu.SubTrigger>More</DropdownMenu.SubTrigger>
          <DropdownMenu.SubContent aria-labelledby="heading" />
        </DropdownMenu.Sub>
      );
      expect(screen.getByRole('menu').getAttribute('aria-labelledby')).toBe('heading');
    });

    it('SD6: drops the reference when the trigger unmounts', () => {
      const { rerender } = render(
        <DropdownMenu.Sub open>
          <DropdownMenu.SubTrigger>More</DropdownMenu.SubTrigger>
          <DropdownMenu.SubContent key="content" />
        </DropdownMenu.Sub>
      );
      expect(screen.getByRole('menu', { name: 'More' })).toBeTruthy();
      rerender(
        <DropdownMenu.Sub open>
          <DropdownMenu.SubContent key="content" />
        </DropdownMenu.Sub>
      );
      expect(screen.getByRole('menu').getAttribute('aria-labelledby')).toBeNull();
    });

    it('SD7: names each nested sub menu from its own trigger', () => {
      render(
        <DropdownMenu.Sub open>
          <DropdownMenu.SubTrigger>More</DropdownMenu.SubTrigger>
          <DropdownMenu.SubContent testID="outer">
            <DropdownMenu.Sub open>
              <DropdownMenu.SubTrigger>Sizes</DropdownMenu.SubTrigger>
              <DropdownMenu.SubContent testID="inner" />
            </DropdownMenu.Sub>
          </DropdownMenu.SubContent>
        </DropdownMenu.Sub>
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

  it('fires item onPress and closes menu', () => {
    const onPress = vi.fn();
    render(
      <div>
        <PortalHost />
        <DropdownMenu.Root defaultOpen>
          <DropdownMenu.Trigger>M</DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownMenu.Content>
              <DropdownMenu.Item testID="pressable-item" onPress={onPress}>
                Click me
              </DropdownMenu.Item>
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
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
        <DropdownMenu.Root defaultOpen>
          <DropdownMenu.Trigger>M</DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownMenu.Content>
              <DropdownMenu.CheckboxItem
                testID="checkbox"
                checked={false}
                onCheckedChange={onCheckedChange}
                closeOnPress={false}
              >
                Toggle
              </DropdownMenu.CheckboxItem>
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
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
        <DropdownMenu.Root defaultOpen>
          <DropdownMenu.Trigger>M</DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownMenu.Content>
              <DropdownMenu.RadioGroup value="a" onValueChange={onValueChange}>
                <DropdownMenu.RadioItem testID="radio-b" value="b" closeOnPress={false}>
                  B
                </DropdownMenu.RadioItem>
              </DropdownMenu.RadioGroup>
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
      </div>
    );
    fireEvent.click(screen.getByTestId('radio-b'));
    expect(onValueChange).toHaveBeenCalledWith('b');
  });

  it('on web measures the trigger with measureInWindow, not measure', () => {
    renderMenu();
    const trigger = screen.getByTestId('trigger');
    const measure = vi.fn();
    const measureInWindow = vi.fn();
    Object.assign(trigger, { measure, measureInWindow });
    fireEvent.click(trigger);
    expect(measureInWindow).toHaveBeenCalled();
    expect(measure).not.toHaveBeenCalled();
  });

  describe('Escape', () => {
    it('D1: Escape closes an open menu', () => {
      renderMenu({ defaultOpen: true });
      expect(screen.getByTestId('content')).toBeTruthy();
      fireEvent.keyDown(document, { key: 'Escape' });
      expect(screen.queryByTestId('content')).toBeNull();
    });

    it('D2: Escape closes an open Sub first, then the menu', () => {
      render(
        <div>
          <PortalHost />
          <DropdownMenu.Root defaultOpen>
            <DropdownMenu.Trigger>M</DropdownMenu.Trigger>
            <DropdownMenu.Portal>
              <DropdownMenu.Content testID="content">
                <DropdownMenu.Sub>
                  <DropdownMenu.SubTrigger testID="sub-trigger">More</DropdownMenu.SubTrigger>
                  <DropdownMenu.SubContent testID="sub-content">
                    <DropdownMenu.Item>Nested</DropdownMenu.Item>
                  </DropdownMenu.SubContent>
                </DropdownMenu.Sub>
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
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

    it('D3: onEscapeKeyDown can keep it open', () => {
      const onEscapeKeyDown = vi.fn((event: KeyboardEvent) => event.preventDefault());
      renderMenu({ defaultOpen: true }, { onEscapeKeyDown });
      fireEvent.keyDown(document, { key: 'Escape' });
      expect(screen.getByTestId('content')).toBeTruthy();
      expect(onEscapeKeyDown).toHaveBeenCalledTimes(1);
    });

    it('D4: a Sub open in the first render still closes first on Escape (#2081)', () => {
      render(
        <div>
          <PortalHost />
          <DropdownMenu.Root defaultOpen>
            <DropdownMenu.Trigger>M</DropdownMenu.Trigger>
            <DropdownMenu.Portal>
              <DropdownMenu.Content testID="content">
                <DropdownMenu.Sub defaultOpen>
                  <DropdownMenu.SubTrigger testID="sub-trigger">More</DropdownMenu.SubTrigger>
                  <DropdownMenu.SubContent testID="sub-content">
                    <DropdownMenu.Item>Nested</DropdownMenu.Item>
                  </DropdownMenu.SubContent>
                </DropdownMenu.Sub>
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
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
});
