import * as React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { PortalHost } from '@tallyui/primitives';
import { Dialog, DialogClose, DialogContent, DialogTitle } from '../ui/dialog';
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogTitle } from '../ui/alert-dialog';

afterEach(() => cleanup());

it.each(['centred dialog', 'left sheet', 'alert dialog'])('%s keeps its scrim out of the tab order and accessibility tree', (variant) => {
  const onOpenChange = vi.fn();
  render(<>
    {variant === 'alert dialog' ? (
      <AlertDialog open onOpenChange={onOpenChange}>
        <AlertDialogContent testID="panel">
          <AlertDialogTitle>Confirm</AlertDialogTitle>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
        </AlertDialogContent>
      </AlertDialog>
    ) : (
      <Dialog open onOpenChange={onOpenChange}>
        <DialogContent testID="panel" side={variant === 'left sheet' ? 'left' : undefined}>
          <DialogTitle>Content</DialogTitle>
          <DialogClose>Close</DialogClose>
        </DialogContent>
      </Dialog>
    )}
    <PortalHost />
  </>);
  const panel = screen.getByTestId('panel');
  expect(panel.getAttribute('aria-modal')).toBe('true');
  expect(Array.from(document.body.querySelectorAll('[aria-modal]')).every(el => panel.contains(el))).toBe(true);
  expect(Array.from(document.body.querySelectorAll('[tabindex]:not([tabindex="-1"])')).every(el => panel.contains(el))).toBe(true);
  const scrim = Array.from(document.body.querySelectorAll('[tabindex="-1"][aria-hidden="true"]')).find(el => !panel.contains(el));
  expect(scrim).toBeDefined();
  if (variant === 'centred dialog') {
    fireEvent.click(scrim!);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  }
});
