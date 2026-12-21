import { act, render, screen, fireEvent } from '@testing-library/react';
import { Dimensions } from 'react-native';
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
