import { act, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { Dimensions, Platform } from 'react-native';
import { describe, it, expect, vi } from 'vitest';
import * as Select from '../select';
import * as Dialog from '../dialog';
import { PortalHost } from '../portal';

describe('Select', () => {
  const renderSelect = (props = {}, contentProps = {}) =>
    render(
      <div>
        <PortalHost />
        <Select.Root {...props}>
          <Select.Trigger testID="trigger">
            <Select.Value testID="value" placeholder="Pick a fruit" />
          </Select.Trigger>
          <Select.Portal>
            <Select.Content testID="content" {...contentProps}>
              <Select.Item value="apple" label="Apple" testID="item-apple">
                <Select.ItemText />
              </Select.Item>
              <Select.Item value="banana" label="Banana" testID="item-banana">
                <Select.ItemText />
              </Select.Item>
            </Select.Content>
          </Select.Portal>
        </Select.Root>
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

    renderSelect();
    const trigger = screen.getByTestId('trigger');
    const measureInWindow = vi.fn();
    Object.assign(trigger, { measureInWindow });
    fireEvent.click(trigger);
    expect(screen.getByTestId('content')).toBeTruthy();
    const before = measureInWindow.mock.calls.length;

    measureInWindow.mockImplementationOnce((cb) => cb(10, 20, 240, 40));
    act(change);
    expect(measureInWindow.mock.calls.length).toBeGreaterThan(before);
    expect(getComputedStyle(screen.getByTestId('content')).minWidth).toBe('240px');

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(remove).toHaveBeenCalled();
  });

  describe('clearing the selection', () => {
    const apple = { value: 'apple', label: 'Apple' };
    const banana = { value: 'banana', label: 'Banana' };

    function Host({ open, onValueChange }: Select.RootProps) {
      const [value, setValue] = useState<Select.Option>();
      return (
        <div>
          <PortalHost />
          <button onClick={() => setValue(undefined)}>Clear</button>
          <Select.Root value={value} defaultOpen open={open} onValueChange={(next) => {
            setValue(next);
            onValueChange?.(next);
          }}>
            <Select.Trigger testID="trigger">
              <Select.Value testID="value" placeholder="Pick a fruit" />
            </Select.Trigger>
            <Select.Portal>
              <Select.Content>
                <Select.Item {...apple} testID="item-apple"><Select.ItemText /></Select.Item>
                <Select.Item {...banana} testID="item-banana"><Select.ItemText /></Select.Item>
              </Select.Content>
            </Select.Portal>
          </Select.Root>
        </div>
      );
    }

    it('V1: clears Banana while the menu stays open', () => {
      render(<Host open />);
      fireEvent.click(screen.getByTestId('item-banana'));
      expect(screen.getByTestId('item-banana').getAttribute('aria-selected')).toBe('true');
      expect(screen.getByTestId('value').textContent).toBe('Banana');
      fireEvent.click(screen.getByText('Clear'));
      expect(screen.getByTestId('item-banana').getAttribute('aria-selected')).toBe('false');
      expect(screen.queryByRole('option', { selected: true })).toBeNull();
      expect(screen.getByTestId('value').textContent).toBe('Pick a fruit');
    });

    it('V2: reopens empty after the host clears the pick', () => {
      const onValueChange = vi.fn();
      render(<Host onValueChange={onValueChange} />);
      fireEvent.click(screen.getByTestId('item-banana'));
      expect(screen.getByTestId('value').textContent).toBe('Banana');
      fireEvent.click(screen.getByText('Clear'));
      fireEvent.click(screen.getByTestId('trigger'));
      expect(screen.getByTestId('item-banana').getAttribute('aria-selected')).toBe('false');
      expect(screen.queryByRole('option', { selected: true })).toBeNull();
      expect(screen.getByTestId('value').textContent).toBe('Pick a fruit');
      expect(onValueChange).toHaveBeenCalledExactlyOnceWith(banana);
    });

    it('V3: picks Banana again after clearing', () => {
      const onValueChange = vi.fn();
      render(<Host onValueChange={onValueChange} />);
      fireEvent.click(screen.getByTestId('item-banana'));
      fireEvent.click(screen.getByText('Clear'));
      fireEvent.click(screen.getByTestId('trigger'));
      expect(screen.getByTestId('value').textContent).toBe('Pick a fruit');
      fireEvent.click(screen.getByTestId('item-banana'));
      fireEvent.click(screen.getByTestId('trigger'));
      expect(onValueChange.mock.calls).toEqual([[banana], [banana]]);
      expect(screen.getByTestId('item-banana').getAttribute('aria-selected')).toBe('true');
      expect(screen.getByTestId('value').textContent).toBe('Banana');
    });

    it('V4: stays empty when the host does not store the pick', () => {
      const onValueChange = vi.fn();
      renderSelect({ value: undefined, defaultOpen: true, onValueChange });
      fireEvent.click(screen.getByTestId('item-banana'));
      fireEvent.click(screen.getByTestId('trigger'));
      expect(screen.getByTestId('item-banana').getAttribute('aria-selected')).toBe('false');
      expect(screen.queryByRole('option', { selected: true })).toBeNull();
      expect(screen.getByTestId('value').textContent).toBe('Pick a fruit');
      expect(onValueChange).toHaveBeenCalledExactlyOnceWith(banana);
    });

    it('V5: keeps the pick without a value prop, with or without a default', () => {
      for (const props of [{}, { defaultValue: apple }]) {
        const onValueChange = vi.fn();
        const { unmount } = renderSelect({ ...props, defaultOpen: true, onValueChange });
        fireEvent.click(screen.getByTestId('item-banana'));
        fireEvent.click(screen.getByTestId('trigger'));
        expect(screen.getByTestId('item-banana').getAttribute('aria-selected')).toBe('true');
        expect(screen.getByTestId('value').textContent).toBe('Banana');
        expect(onValueChange).toHaveBeenCalledExactlyOnceWith(banana);
        unmount();
      }
    });

    it('V6: starts with the default and keeps the pick when value is undefined', () => {
      renderSelect({ value: undefined, defaultValue: apple, defaultOpen: true });
      expect(screen.getByTestId('item-apple').getAttribute('aria-selected')).toBe('true');
      expect(screen.getByTestId('value').textContent).toBe('Apple');
      fireEvent.click(screen.getByTestId('item-banana'));
      fireEvent.click(screen.getByTestId('trigger'));
      expect(screen.getByTestId('item-banana').getAttribute('aria-selected')).toBe('true');
      expect(screen.getByTestId('value').textContent).toBe('Banana');
    });
  });

  it('shows placeholder when no value selected', () => {
    renderSelect();
    expect(screen.getByText('Pick a fruit')).toBeTruthy();
  });

  it('trigger has combobox role', () => {
    renderSelect();
    expect(screen.getByTestId('trigger').getAttribute('role')).toBe('combobox');
  });

  it('opens on trigger click', () => {
    renderSelect();
    fireEvent.click(screen.getByTestId('trigger'));
    expect(screen.getByTestId('content')).toBeTruthy();
  });

  it('selects an item on click', () => {
    const onValueChange = vi.fn();
    renderSelect({ onValueChange });
    fireEvent.click(screen.getByTestId('trigger'));
    fireEvent.click(screen.getByTestId('item-apple'));
    expect(onValueChange).toHaveBeenCalledWith(
      expect.objectContaining({ value: 'apple', label: 'Apple' })
    );
  });

  it('items have option role', () => {
    renderSelect({ defaultOpen: true });
    expect(screen.getByTestId('item-apple').getAttribute('role')).toBe('option');
  });

  it('content has listbox role', () => {
    renderSelect({ defaultOpen: true });
    expect(screen.getByTestId('content').getAttribute('role')).toBe('listbox');
  });

  it('SLR-1 exposes the open content as a listbox', () => {
    renderSelect({ defaultOpen: true, defaultValue: { value: 'banana', label: 'Banana' } });
    expect(screen.getByRole('listbox')).toBe(screen.getByTestId('content'));
    expect(screen.queryByRole('list')).toBeNull();
  });

  it('SLR-2 reports aria-selected and omits aria-checked on both options', () => {
    renderSelect({ defaultOpen: true, defaultValue: { value: 'banana', label: 'Banana' } });
    const banana = screen.getByTestId('item-banana');
    const apple = screen.getByTestId('item-apple');
    expect(banana.getAttribute('aria-selected')).toBe('true');
    expect(apple.getAttribute('aria-selected')).toBe('false');
    expect(banana.hasAttribute('aria-checked')).toBe(false);
    expect(apple.hasAttribute('aria-checked')).toBe(false);
  });

  it('SLR-3 exposes Banana as the selected option', () => {
    renderSelect({ defaultOpen: true, defaultValue: { value: 'banana', label: 'Banana' } });
    expect(screen.getByRole('option', { selected: true })).toBe(screen.getByTestId('item-banana'));
  });

  describe('SLR-N: native keeps list and aria-checked', () => {
    it('SLR-N1 the open content keeps role list on native', () => {
      const platform = Platform as { OS: string };
      const os = platform.OS;
      platform.OS = 'ios';
      try {
        renderSelect({ defaultOpen: true, defaultValue: { value: 'banana', label: 'Banana' } });
        expect(screen.getByTestId('content').getAttribute('role')).toBe('list');
      } finally {
        platform.OS = os;
      }
    });

    it('SLR-N2 options report aria-checked and omit aria-selected on native', () => {
      const platform = Platform as { OS: string };
      const os = platform.OS;
      platform.OS = 'ios';
      try {
        renderSelect({ defaultOpen: true, defaultValue: { value: 'banana', label: 'Banana' } });
        const banana = screen.getByTestId('item-banana');
        const apple = screen.getByTestId('item-apple');
        expect(banana.getAttribute('role')).toBe('option');
        expect(apple.getAttribute('role')).toBe('option');
        expect(banana.getAttribute('aria-checked')).toBe('true');
        expect(apple.getAttribute('aria-checked')).toBe('false');
        expect(banana.hasAttribute('aria-selected')).toBe(false);
        expect(apple.hasAttribute('aria-selected')).toBe(false);
      } finally {
        platform.OS = os;
      }
    });
  });

  it('closes after item selection', () => {
    renderSelect();
    fireEvent.click(screen.getByTestId('trigger'));
    fireEvent.click(screen.getByTestId('item-apple'));
    expect(screen.queryByTestId('content')).toBeNull();
  });

  it('shows selected value label', () => {
    renderSelect({ value: { value: 'apple', label: 'Apple' } });
    expect(screen.getByText('Apple')).toBeTruthy();
  });

  it('on web measures the trigger with measureInWindow, not measure', () => {
    renderSelect();
    const trigger = screen.getByTestId('trigger');
    const measure = vi.fn();
    const measureInWindow = vi.fn();
    Object.assign(trigger, { measure, measureInWindow });
    fireEvent.click(trigger);
    expect(measureInWindow).toHaveBeenCalled();
    expect(measure).not.toHaveBeenCalled();
  });

  describe('S-W1: content width', () => {
    it("content is at least the trigger's width", async () => {
      renderSelect();
      const trigger = screen.getByTestId('trigger');
      Object.assign(trigger, {
        measureInWindow: (cb: (x: number, y: number, width: number, height: number) => void) =>
          cb(10, 20, 192, 40),
      });

      fireEvent.click(trigger);

      await waitFor(() => {
        expect(getComputedStyle(screen.getByTestId('content')).minWidth).toBe('192px');
      });
    });

    it('sets no minWidth before the trigger is measured', () => {
      renderSelect({ defaultOpen: true });
      // RN-web's View class sets min-width 0; the inline style carries none.
      expect(screen.getByTestId('content').style.minWidth).toBe('');
    });
  });

  describe('presentation="sheet"', () => {
    const sheet = { presentation: 'sheet', forceMount: true };

    it('takes no position and no trigger width, also after the window changes size', ({ onTestFinished }) => {
      let change!: () => void;
      const listener = vi.spyOn(Dimensions, 'addEventListener').mockImplementation((_type, handler) => {
        change = () => handler({ window: Dimensions.get('window'), screen: Dimensions.get('screen') });
        return { remove: vi.fn() } as unknown as ReturnType<typeof Dimensions.addEventListener>;
      });
      onTestFinished(() => listener.mockRestore());
      renderSelect({}, sheet);
      const trigger = screen.getByTestId('trigger');
      const measureInWindow = vi.fn((cb: (...box: number[]) => void) => cb(10, 20, 240, 40));
      Object.assign(trigger, { measureInWindow });
      fireEvent.click(trigger);
      act(change);
      expect(measureInWindow.mock.calls.length).toBeGreaterThan(1);
      expect(screen.getByTestId('content').getAttribute('style')).toBeNull();
    });

    it('force-mounted, it closes on Escape while open; an inline list leaves Escape alone', () => {
      const onOpenChange = vi.fn();
      const { unmount } = renderSelect({ open: true, onOpenChange }, sheet);
      fireEvent.keyDown(document, { key: 'Escape' });
      expect(onOpenChange).toHaveBeenCalledExactlyOnceWith(false);
      unmount();
      onOpenChange.mockClear();
      renderSelect({ open: true, onOpenChange }, { forceMount: true, disablePositioningStyle: true });
      fireEvent.keyDown(document, { key: 'Escape' });
      expect(onOpenChange).not.toHaveBeenCalled();
    });

    it('closed but still mounted, it does not take Escape from an open Dialog', () => {
      const [onDialog, onSelect] = [vi.fn(), vi.fn()];
      render(
        <>
          <PortalHost />
          <Dialog.Root open onOpenChange={onDialog}>
            <Dialog.Portal><Dialog.Content testID="dialog" /></Dialog.Portal>
          </Dialog.Root>
          <Select.Root open={false} onOpenChange={onSelect}>
            <Select.Portal forceMount><Select.Content testID="content" presentation="sheet" forceMount /></Select.Portal>
          </Select.Root>
        </>
      );
      expect(screen.getByTestId('content')).toBeTruthy();
      fireEvent.keyDown(document.body, { key: 'Escape' });
      expect(onSelect).not.toHaveBeenCalled();
      expect(onDialog).toHaveBeenCalledExactlyOnceWith(false);
    });
  });

  describe('Escape', () => {
    it('S1: Escape closes an open Select', () => {
      const onOpenChange = vi.fn();
      renderSelect({ defaultOpen: true, onOpenChange });
      expect(screen.getByTestId('content')).toBeTruthy();
      fireEvent.keyDown(document, { key: 'Escape' });
      expect(onOpenChange).toHaveBeenCalledWith(false);
      expect(screen.queryByTestId('content')).toBeNull();
    });

    it('S2: onEscapeKeyDown can keep it open', () => {
      const onEscapeKeyDown = vi.fn((event: KeyboardEvent) => event.preventDefault());
      renderSelect({ defaultOpen: true }, { onEscapeKeyDown });
      fireEvent.keyDown(document, { key: 'Escape' });
      expect(screen.getByTestId('content')).toBeTruthy();
      expect(onEscapeKeyDown).toHaveBeenCalledTimes(1);
    });

    it('S3: Escape on a closed Select does nothing', () => {
      const onOpenChange = vi.fn();
      renderSelect({ onOpenChange });
      fireEvent.keyDown(document, { key: 'Escape' });
      expect(onOpenChange).not.toHaveBeenCalled();
    });

    it('S4: a Select inside a Dialog closes first, then the Dialog', () => {
      render(
        <div>
          <PortalHost />
          <Dialog.Root defaultOpen>
            <Dialog.Portal>
              <Dialog.Content testID="dialog-content">
                <Select.Root>
                  <Select.Trigger testID="trigger">
                    <Select.Value placeholder="Pick a fruit" />
                  </Select.Trigger>
                  <Select.Portal>
                    <Select.Content testID="content">
                      <Select.Item value="apple" label="Apple">
                        <Select.ItemText />
                      </Select.Item>
                    </Select.Content>
                  </Select.Portal>
                </Select.Root>
              </Dialog.Content>
            </Dialog.Portal>
          </Dialog.Root>
        </div>
      );
      fireEvent.click(screen.getByTestId('trigger'));
      expect(screen.getByTestId('content')).toBeTruthy();
      fireEvent.keyDown(document, { key: 'Escape' });
      expect(screen.queryByTestId('content')).toBeNull();
      expect(screen.getByTestId('dialog-content')).toBeTruthy();
      fireEvent.keyDown(document, { key: 'Escape' });
      expect(screen.queryByTestId('dialog-content')).toBeNull();
    });

    it('S5: Escape fired inside the Select content closes only the Select', () => {
      render(
        <div>
          <PortalHost />
          <Dialog.Root defaultOpen>
            <Dialog.Portal>
              <Dialog.Content testID="dialog-content">
                <Select.Root defaultOpen>
                  <Select.Trigger testID="trigger">
                    <Select.Value placeholder="Pick a fruit" />
                  </Select.Trigger>
                  <Select.Portal>
                    <Select.Content testID="content">
                      <Select.Item value="apple" label="Apple" testID="item-apple">
                        <Select.ItemText />
                      </Select.Item>
                    </Select.Content>
                  </Select.Portal>
                </Select.Root>
              </Dialog.Content>
            </Dialog.Portal>
          </Dialog.Root>
        </div>
      );
      expect(screen.getByTestId('content')).toBeTruthy();
      fireEvent.keyDown(screen.getByTestId('item-apple'), { key: 'Escape' });
      expect(screen.queryByTestId('content')).toBeNull();
      expect(screen.getByTestId('dialog-content')).toBeTruthy();
    });

    it('S6: a closed force-mounted Select after an open Dialog does not take its Escape', () => {
      render(
        <div>
          <PortalHost />
          <Dialog.Root defaultOpen>
            <Dialog.Portal>
              <Dialog.Content testID="dialog-content" />
            </Dialog.Portal>
          </Dialog.Root>
          <Select.Root>
            <Select.Trigger testID="trigger">
              <Select.Value placeholder="Pick a fruit" />
            </Select.Trigger>
            <Select.Portal forceMount>
              <Select.Content testID="content" forceMount>
                <Select.Item value="apple" label="Apple">
                  <Select.ItemText />
                </Select.Item>
              </Select.Content>
            </Select.Portal>
          </Select.Root>
        </div>
      );
      expect(screen.getByTestId('content')).toBeTruthy();
      expect(screen.getByTestId('dialog-content')).toBeTruthy();
      fireEvent.keyDown(document.body, { key: 'Escape' });
      expect(screen.queryByTestId('dialog-content')).toBeNull();
    });
  });
});
