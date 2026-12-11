import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import * as AlertDialog from '../alert-dialog';
import * as Dialog from '../dialog';
import * as Select from '../select';
import { PortalHost } from '../portal';

describe('AlertDialog', () => {
  const renderAlertDialog = (props = {}, contentProps = {}) =>
    render(
      <div>
        <PortalHost />
        <AlertDialog.Root {...props}>
          <AlertDialog.Trigger testID="trigger">Open</AlertDialog.Trigger>
          <AlertDialog.Portal>
            <AlertDialog.Overlay testID="overlay" />
            <AlertDialog.Content testID="content" {...contentProps}>
              <AlertDialog.Title testID="title">Are you sure?</AlertDialog.Title>
              <AlertDialog.Description testID="description">
                This action cannot be undone.
              </AlertDialog.Description>
              <AlertDialog.Cancel testID="cancel">Cancel</AlertDialog.Cancel>
              <AlertDialog.Action testID="action">Confirm</AlertDialog.Action>
            </AlertDialog.Content>
          </AlertDialog.Portal>
        </AlertDialog.Root>
      </div>
    );

  it('content carries aria-modal and the overlay does not', () => {
    renderAlertDialog({ defaultOpen: true });
    expect(screen.getByTestId('content').getAttribute('aria-modal')).toBe('true');
    expect(screen.getByTestId('overlay').hasAttribute('aria-modal')).toBe(false);
  });

  it('is closed by default', () => {
    renderAlertDialog();
    expect(screen.queryByTestId('content')).toBeNull();
  });

  it('opens when trigger is clicked', () => {
    renderAlertDialog();
    fireEvent.click(screen.getByTestId('trigger'));
    expect(screen.getByTestId('content')).toBeTruthy();
  });

  it('closes when action is clicked', () => {
    renderAlertDialog({ defaultOpen: true });
    expect(screen.getByTestId('content')).toBeTruthy();
    fireEvent.click(screen.getByTestId('action'));
    expect(screen.queryByTestId('content')).toBeNull();
  });

  it('closes when cancel is clicked', () => {
    renderAlertDialog({ defaultOpen: true });
    expect(screen.getByTestId('content')).toBeTruthy();
    fireEvent.click(screen.getByTestId('cancel'));
    expect(screen.queryByTestId('content')).toBeNull();
  });

  it('supports controlled open state', () => {
    const onOpenChange = vi.fn();
    renderAlertDialog({ open: false, onOpenChange });
    fireEvent.click(screen.getByTestId('trigger'));
    expect(onOpenChange).toHaveBeenCalledWith(true);
  });

  it('supports uncontrolled with defaultOpen', () => {
    renderAlertDialog({ defaultOpen: true });
    expect(screen.getByTestId('content')).toBeTruthy();
  });

  it('content has alertdialog role', () => {
    renderAlertDialog({ defaultOpen: true });
    expect(screen.getByTestId('content').getAttribute('role')).toBe('alertdialog');
  });

  it('title has heading role', () => {
    renderAlertDialog({ defaultOpen: true });
    expect(screen.getByTestId('title').getAttribute('role')).toBe('heading');
  });

  it('trigger has button role', () => {
    renderAlertDialog();
    expect(screen.getByTestId('trigger').getAttribute('role')).toBe('button');
  });

  it('links title and description via aria attributes', () => {
    renderAlertDialog({ defaultOpen: true });
    const content = screen.getByTestId('content');
    const title = screen.getByTestId('title');
    const description = screen.getByTestId('description');

    const labelledBy = content.getAttribute('aria-labelledby');
    const describedBy = content.getAttribute('aria-describedby');

    expect(labelledBy).toBeTruthy();
    expect(describedBy).toBeTruthy();
    expect(title.getAttribute('id') || title.id).toBe(labelledBy);
    expect(description.getAttribute('id') || description.id).toBe(describedBy);
  });

  it('overlay renders when open', () => {
    renderAlertDialog({ defaultOpen: true });
    expect(screen.getByTestId('overlay')).toBeTruthy();
  });

  it('overlay does not render when closed', () => {
    renderAlertDialog();
    expect(screen.queryByTestId('overlay')).toBeNull();
  });

  it('asChild works on trigger', () => {
    render(
      <div>
        <PortalHost />
        <AlertDialog.Root>
          <AlertDialog.Trigger asChild>
            <button type="button" data-testid="custom-trigger">Custom trigger</button>
          </AlertDialog.Trigger>
          <AlertDialog.Portal>
            <AlertDialog.Content testID="content">
              <AlertDialog.Action testID="action">Confirm</AlertDialog.Action>
            </AlertDialog.Content>
          </AlertDialog.Portal>
        </AlertDialog.Root>
      </div>
    );

    const trigger = screen.getByTestId('custom-trigger');
    // asChild renders the child element with the slot's role prop merged in
    expect(trigger.getAttribute('role')).toBe('button');
    expect(trigger.tagName).toBe('BUTTON');
  });

  describe('Escape', () => {
    it('A1: Escape closes an open AlertDialog', () => {
      renderAlertDialog({ defaultOpen: true });
      expect(screen.getByTestId('content')).toBeTruthy();
      fireEvent.keyDown(document, { key: 'Escape' });
      expect(screen.queryByTestId('content')).toBeNull();
    });

    it('A2: Escape calls onOpenChange(false) once when controlled', () => {
      const onOpenChange = vi.fn();
      renderAlertDialog({ open: true, onOpenChange });
      fireEvent.keyDown(document, { key: 'Escape' });
      expect(onOpenChange).toHaveBeenCalledOnce();
      expect(onOpenChange).toHaveBeenCalledWith(false);
    });

    it('A3: onEscapeKeyDown can keep it open', () => {
      const onEscapeKeyDown = vi.fn((event: KeyboardEvent) => event.preventDefault());
      renderAlertDialog({ defaultOpen: true }, { onEscapeKeyDown });
      fireEvent.keyDown(document, { key: 'Escape' });
      expect(onEscapeKeyDown).toHaveBeenCalledOnce();
      expect(screen.getByTestId('content')).toBeTruthy();
    });

    it('A4: an overlay press or an outside pointerdown leaves it open', () => {
      renderAlertDialog({ defaultOpen: true });
      fireEvent.click(screen.getByTestId('overlay'));
      expect(screen.getByTestId('content')).toBeTruthy();
      fireEvent.pointerDown(document.body);
      fireEvent.click(document.body);
      expect(screen.getByTestId('content')).toBeTruthy();
    });

    it('A5: an AlertDialog inside a Dialog closes first, then the Dialog', () => {
      render(
        <div>
          <PortalHost />
          <Dialog.Root defaultOpen>
            <Dialog.Portal>
              <Dialog.Content testID="dialog-content">
                <AlertDialog.Root defaultOpen>
                  <AlertDialog.Portal>
                    <AlertDialog.Overlay />
                    <AlertDialog.Content testID="alert-content" />
                  </AlertDialog.Portal>
                </AlertDialog.Root>
              </Dialog.Content>
            </Dialog.Portal>
          </Dialog.Root>
        </div>
      );
      expect(screen.getByTestId('alert-content')).toBeTruthy();
      fireEvent.keyDown(document, { key: 'Escape' });
      expect(screen.queryByTestId('alert-content')).toBeNull();
      expect(screen.getByTestId('dialog-content')).toBeTruthy();
      fireEvent.keyDown(document, { key: 'Escape' });
      expect(screen.queryByTestId('dialog-content')).toBeNull();
    });

    it('A6: a Select inside an AlertDialog closes first, then the AlertDialog', () => {
      render(
        <div>
          <PortalHost />
          <AlertDialog.Root defaultOpen>
            <AlertDialog.Portal>
              <AlertDialog.Content testID="alert-content">
                <Select.Root>
                  <Select.Trigger testID="select-trigger">
                    <Select.Value placeholder="Pick a fruit" />
                  </Select.Trigger>
                  <Select.Portal>
                    <Select.Content testID="select-content">
                      <Select.Item value="apple" label="Apple">
                        <Select.ItemText />
                      </Select.Item>
                    </Select.Content>
                  </Select.Portal>
                </Select.Root>
              </AlertDialog.Content>
            </AlertDialog.Portal>
          </AlertDialog.Root>
        </div>
      );
      fireEvent.click(screen.getByTestId('select-trigger'));
      expect(screen.getByTestId('select-content')).toBeTruthy();
      fireEvent.keyDown(document, { key: 'Escape' });
      expect(screen.queryByTestId('select-content')).toBeNull();
      expect(screen.getByTestId('alert-content')).toBeTruthy();
      fireEvent.keyDown(document, { key: 'Escape' });
      expect(screen.queryByTestId('alert-content')).toBeNull();
    });

    it('A7: a closed force-mounted AlertDialog does not take Escape from an open Dialog', () => {
      const onOpenChange = vi.fn();
      render(
        <div>
          <PortalHost />
          <Dialog.Root defaultOpen>
            <Dialog.Portal>
              <Dialog.Content testID="dialog-content" />
            </Dialog.Portal>
          </Dialog.Root>
          <AlertDialog.Root open={false} onOpenChange={onOpenChange}>
            <AlertDialog.Portal forceMount>
              <AlertDialog.Content testID="alert-content" forceMount />
            </AlertDialog.Portal>
          </AlertDialog.Root>
        </div>
      );
      expect(screen.getByTestId('alert-content')).toBeTruthy();
      expect(screen.getByTestId('dialog-content')).toBeTruthy();
      fireEvent.keyDown(document, { key: 'Escape' });
      expect(onOpenChange).not.toHaveBeenCalled();
      expect(screen.queryByTestId('dialog-content')).toBeNull();
    });
  });
});
