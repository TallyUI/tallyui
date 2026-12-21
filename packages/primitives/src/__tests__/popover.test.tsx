import * as React from 'react';
import { Dimensions, TextInput } from 'react-native';
import { act, render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import * as Dialog from '../dialog';
import * as Popover from '../popover';
import { PortalHost } from '../portal';
import * as Tooltip from '../tooltip';

describe('Popover', () => {
  const renderPopover = (props = {}) =>
    render(
      <div>
        <PortalHost />
        <Popover.Root {...props}>
          <Popover.Trigger testID="trigger">Open</Popover.Trigger>
          <Popover.Portal>
            <Popover.Overlay testID="overlay" />
            <Popover.Content testID="content">
              Popover body
              <Popover.Close testID="close">Close</Popover.Close>
            </Popover.Content>
          </Popover.Portal>
        </Popover.Root>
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

    renderPopover();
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
    renderPopover();
    expect(screen.queryByTestId('content')).toBeNull();
  });

  it('opens on trigger click', () => {
    renderPopover();
    fireEvent.click(screen.getByTestId('trigger'));
    expect(screen.getByTestId('content')).toBeTruthy();
  });

  it('closes on close click', () => {
    renderPopover({ defaultOpen: true });
    fireEvent.click(screen.getByTestId('close'));
    expect(screen.queryByTestId('content')).toBeNull();
  });

  it('supports controlled state', () => {
    const onOpenChange = vi.fn();
    renderPopover({ open: false, onOpenChange });
    fireEvent.click(screen.getByTestId('trigger'));
    expect(onOpenChange).toHaveBeenCalledWith(true);
  });

  it('content has dialog role', () => {
    renderPopover({ defaultOpen: true });
    expect(screen.getByTestId('content').getAttribute('role')).toBe('dialog');
  });

  it('trigger has button role', () => {
    renderPopover();
    expect(screen.getByTestId('trigger').getAttribute('role')).toBe('button');
  });

  it('overlay closes on click when closeOnPress is true', () => {
    renderPopover({ defaultOpen: true });
    fireEvent.click(screen.getByTestId('overlay'));
    expect(screen.queryByTestId('content')).toBeNull();
  });
});

describe('dismiss on web', () => {
  type RootProps = Partial<React.ComponentProps<typeof Popover.Root>>;
  type ContentProps = Partial<React.ComponentProps<typeof Popover.Content>>;

  const renderDismissable = ({
    withOverlay = false,
    rootProps = {},
    contentProps = {},
  }: { withOverlay?: boolean; rootProps?: RootProps; contentProps?: ContentProps } = {}) =>
    render(
      <div>
        <PortalHost />
        <button data-testid="outside">Outside</button>
        <Popover.Root {...rootProps}>
          <Popover.Trigger testID="trigger">Open</Popover.Trigger>
          <Popover.Portal>
            {withOverlay ? <Popover.Overlay testID="overlay" /> : null}
            <Popover.Content testID="content" {...contentProps}>
              <span data-testid="inside">Popover body</span>
            </Popover.Content>
          </Popover.Portal>
        </Popover.Root>
      </div>
    );

  it('Escape closes an open popover', () => {
    const onOpenChange = vi.fn();
    function Controlled() {
      const [open, setOpen] = React.useState(true);
      const change = (next: boolean) => {
        onOpenChange(next);
        setOpen(next);
      };
      return (
        <div>
          <PortalHost />
          <Popover.Root open={open} onOpenChange={change}>
            <Popover.Trigger testID="trigger">Open</Popover.Trigger>
            <Popover.Portal>
              <Popover.Content testID="content">Popover body</Popover.Content>
            </Popover.Portal>
          </Popover.Root>
        </div>
      );
    }
    render(<Controlled />);
    expect(screen.getByTestId('content')).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByTestId('content')).toBeNull();
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('onEscapeKeyDown can keep it open', () => {
    const onEscapeKeyDown = vi.fn((event: KeyboardEvent) => event.preventDefault());
    renderDismissable({ rootProps: { defaultOpen: true }, contentProps: { onEscapeKeyDown } });
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.getByTestId('content')).toBeTruthy();
    expect(onEscapeKeyDown).toHaveBeenCalledTimes(1);
  });

  it('Escape on a closed popover does nothing', () => {
    const onOpenChange = vi.fn();
    renderDismissable({ rootProps: { open: false, onOpenChange } });
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it('a pointerdown outside closes it', () => {
    renderDismissable({ rootProps: { defaultOpen: true } });
    fireEvent.pointerDown(screen.getByTestId('outside'));
    expect(screen.queryByTestId('content')).toBeNull();
  });

  it('PT1: a touch pointerdown outside leaves it open (it may be a scroll); the click then closes it', () => {
    renderDismissable({ rootProps: { defaultOpen: true } });
    fireEvent.pointerDown(screen.getByTestId('outside'), { pointerType: 'touch' });
    expect(screen.getByTestId('content')).toBeTruthy();
    fireEvent.click(screen.getByTestId('outside'), { detail: 1 });
    expect(screen.queryByTestId('content')).toBeNull();
  });

  it('a pointerdown inside the content keeps it open', () => {
    renderDismissable({ rootProps: { defaultOpen: true } });
    fireEvent.pointerDown(screen.getByTestId('inside'));
    fireEvent.pointerDown(screen.getByTestId('content'));
    expect(screen.getByTestId('content')).toBeTruthy();
  });

  it("a pointerdown on the trigger keeps it open, and the trigger's click then closes it once", () => {
    const onOpenChange = vi.fn();
    renderDismissable({ rootProps: { open: true, onOpenChange } });
    fireEvent.pointerDown(screen.getByTestId('trigger'));
    expect(onOpenChange).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('trigger'));
    expect(onOpenChange.mock.calls).toEqual([[false]]);
  });

  it('with an Overlay mounted, an outside pointerdown leaves closing to the Overlay', () => {
    renderDismissable({ withOverlay: true, rootProps: { defaultOpen: true } });
    fireEvent.pointerDown(screen.getByTestId('outside'));
    expect(screen.getByTestId('content')).toBeTruthy();
  });

  it('onPointerDownOutside can keep it open and receives the original event', () => {
    const onPointerDownOutside = vi.fn((event: CustomEvent<{ originalEvent: PointerEvent }>) =>
      event.preventDefault()
    );
    renderDismissable({ rootProps: { defaultOpen: true }, contentProps: { onPointerDownOutside } });
    fireEvent.pointerDown(screen.getByTestId('outside'));
    expect(screen.getByTestId('content')).toBeTruthy();
    expect(onPointerDownOutside).toHaveBeenCalledTimes(1);
    const outside = onPointerDownOutside.mock.calls[0][0];
    expect(outside).toBeInstanceOf(CustomEvent);
    expect(outside.detail.originalEvent.type).toBe('pointerdown');
  });

  it('only the topmost of two open popovers reacts', () => {
    const renderTwo = () =>
      render(
        <div>
          <PortalHost />
          <button data-testid="outside">Outside</button>
          <Popover.Root defaultOpen>
            <Popover.Trigger testID="trigger-a">A</Popover.Trigger>
            <Popover.Portal>
              <Popover.Content testID="content-a">A body</Popover.Content>
            </Popover.Portal>
          </Popover.Root>
          <Popover.Root defaultOpen>
            <Popover.Trigger testID="trigger-b">B</Popover.Trigger>
            <Popover.Portal>
              <Popover.Content testID="content-b">B body</Popover.Content>
            </Popover.Portal>
          </Popover.Root>
        </div>
      );
    const dismissals = [
      () => fireEvent.keyDown(document, { key: 'Escape' }),
      () => fireEvent.pointerDown(screen.getByTestId('outside')),
    ];
    for (const dismiss of dismissals) {
      const { unmount } = renderTwo();
      dismiss();
      expect(screen.getByTestId('content-a')).toBeTruthy();
      expect(screen.queryByTestId('content-b')).toBeNull();
      dismiss();
      expect(screen.queryByTestId('content-a')).toBeNull();
      unmount();
    }
  });

  it('a popover above a Dialog takes Escape first', () => {
    render(
      <div>
        <PortalHost />
        <Dialog.Root defaultOpen>
          <Dialog.Portal>
            <Dialog.Content testID="dialog-content">
              <Popover.Root defaultOpen>
                <Popover.Trigger testID="trigger">Open</Popover.Trigger>
                <Popover.Portal>
                  <Popover.Content testID="content">Popover body</Popover.Content>
                </Popover.Portal>
              </Popover.Root>
            </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>
      </div>
    );
    expect(screen.getByTestId('content')).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByTestId('content')).toBeNull();
    expect(screen.getByTestId('dialog-content')).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByTestId('dialog-content')).toBeNull();
  });

  it('PE1: Escape typed in a focused TextInput inside an open popover closes it', () => {
    render(
      <>
        <PortalHost />
        <Popover.Root defaultOpen>
          <Popover.Portal>
            <Popover.Content testID="content">
              <TextInput testID="field" />
            </Popover.Content>
          </Popover.Portal>
        </Popover.Root>
      </>
    );
    const field = screen.getByTestId('field');
    field.focus();
    fireEvent.keyDown(field, { key: 'Escape' });
    expect(screen.queryByTestId('content')).toBeNull();
  });

  it('PE2: Escape in a field inside a popover above a Dialog closes only the popover, then the Dialog', () => {
    render(
      <>
        <PortalHost />
        <Dialog.Root defaultOpen>
          <Dialog.Portal>
            <Dialog.Content testID="dialog-content">
              <Popover.Root defaultOpen>
                <Popover.Portal>
                  <Popover.Content testID="content">
                    <TextInput testID="field" />
                  </Popover.Content>
                </Popover.Portal>
              </Popover.Root>
            </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>
      </>
    );
    const field = screen.getByTestId('field');
    field.focus();
    fireEvent.keyDown(field, { key: 'Escape' });
    expect(screen.queryByTestId('content')).toBeNull();
    expect(screen.getByTestId('dialog-content')).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByTestId('dialog-content')).toBeNull();
  });

  it('PE3: Escape that closes the popover does not reach a field inside it', () => {
    const onKeyPress = vi.fn();
    render(
      <>
        <PortalHost />
        <Popover.Root defaultOpen>
          <Popover.Portal>
            <Popover.Content testID="content">
              <TextInput testID="field" onKeyPress={onKeyPress} />
            </Popover.Content>
          </Popover.Portal>
        </Popover.Root>
      </>
    );
    fireEvent.keyDown(screen.getByTestId('field'), { key: 'Escape' });
    expect(screen.queryByTestId('content')).toBeNull();
    expect(onKeyPress).not.toHaveBeenCalledWith(
      expect.objectContaining({ nativeEvent: expect.objectContaining({ key: 'Escape' }) })
    );
  });

  it('PE4: onEscapeKeyDown preventDefault keeps it open and lets the key reach the field', () => {
    const onKeyPress = vi.fn();
    const onEscapeKeyDown = vi.fn((event: KeyboardEvent) => event.preventDefault());
    render(
      <>
        <PortalHost />
        <Popover.Root defaultOpen>
          <Popover.Portal>
            <Popover.Content testID="content" onEscapeKeyDown={onEscapeKeyDown}>
              <TextInput testID="field" onKeyPress={onKeyPress} />
            </Popover.Content>
          </Popover.Portal>
        </Popover.Root>
      </>
    );
    fireEvent.keyDown(screen.getByTestId('field'), { key: 'Escape' });
    expect(onEscapeKeyDown).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('content')).toBeTruthy();
    expect(onKeyPress).toHaveBeenCalledWith(
      expect.objectContaining({ nativeEvent: expect.objectContaining({ key: 'Escape' }) })
    );
  });

  it("PE5: an open Tooltip above an open Popover does not block the Popover's outside press", () => {
    render(
      <>
        <PortalHost />
        <Popover.Root defaultOpen>
          <Popover.Portal>
            <Popover.Content testID="content">
              <Tooltip.Root defaultOpen>
                <Tooltip.Portal>
                  <Tooltip.Content testID="tooltip">Tooltip text</Tooltip.Content>
                </Tooltip.Portal>
              </Tooltip.Root>
            </Popover.Content>
          </Popover.Portal>
        </Popover.Root>
      </>
    );
    expect(screen.getByTestId('tooltip')).toBeTruthy();
    fireEvent.pointerDown(document.body, { pointerType: 'mouse' });
    expect(screen.queryByTestId('content')).toBeNull();
  });

  it('the dismiss props are not passed to the host', () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      renderDismissable({
        rootProps: { defaultOpen: true },
        contentProps: { onEscapeKeyDown: () => {}, onPointerDownOutside: () => {} },
      });
      const content = screen.getByTestId('content');
      expect(content.hasAttribute('onescapekeydown')).toBe(false);
      expect(content.hasAttribute('onpointerdownoutside')).toBe(false);
      const unknownHandler = consoleError.mock.calls.some((args) =>
        args.some((arg) => typeof arg === 'string' && /unknown event handler/i.test(arg))
      );
      expect(unknownHandler).toBe(false);
    } finally {
      consoleError.mockRestore();
    }
  });
});

it('R1: a closed force-mounted popover does not take Escape or outside presses from an open one', () => {
  const dismissals = [
    () => fireEvent.keyDown(document, { key: 'Escape' }),
    () => fireEvent.pointerDown(screen.getByTestId('outside')),
  ];
  for (const dismiss of dismissals) {
    const onA = vi.fn();
    const { unmount } = render(
      <>
        <PortalHost />
        <button data-testid="outside">Outside</button>
        <Popover.Root open onOpenChange={onA}>
          <Popover.Portal>
            <Popover.Content testID="a" />
          </Popover.Portal>
        </Popover.Root>
        <Popover.Root open={false} onOpenChange={() => {}}>
          <Popover.Portal forceMount>
            <Popover.Content forceMount testID="b" />
          </Popover.Portal>
        </Popover.Root>
      </>,
    );
    dismiss();
    expect(onA).toHaveBeenCalledWith(false);
    unmount();
  }
});
