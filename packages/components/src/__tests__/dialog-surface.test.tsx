import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { PortalHost } from '@tallyui/primitives';
import { Dialog, DialogContent, DialogTitle } from '../ui/dialog';
import { AlertDialog, AlertDialogContent, AlertDialogTitle } from '../ui/alert-dialog';

// Preserve the panel classes before react-native-web turns them into hashed classes.
vi.mock('react-native', async (importOriginal) => {
  const rn = await importOriginal<typeof import('react-native')>();
  const withClass = (Base: React.ElementType) =>
    React.forwardRef((props: { className?: string }, ref) => <Base ref={ref} {...props} dataSet={{ class: props.className }} />);
  return { ...rn, View: withClass(rn.View), Animated: { ...rn.Animated, View: withClass(rn.Animated.View) } };
});

afterEach(() => cleanup());

function classesOf(props: { side?: 'left' | 'right'; className?: string } = {}): string[] {
  render(
    <>
      <Dialog open onOpenChange={() => {}}>
        <DialogContent {...props} testID="content"><DialogTitle>Content</DialogTitle></DialogContent>
      </Dialog>
      <PortalHost />
    </>,
  );
  return (screen.getByTestId('content').getAttribute('data-class') ?? '').split(/\s+/);
}

describe('DialogContent surface', () => {
  it('D1: the centred dialog uses the card surface', () => {
    const classes = classesOf();
    expect(classes).toContain('bg-card');
    expect(classes).not.toContain('bg-background');
  });

  it('D2: the left sheet uses the card surface', () => {
    const classes = classesOf({ side: 'left' });
    expect(classes).toContain('bg-card');
    expect(classes).not.toContain('bg-background');
  });

  it('D3: the right sheet uses the card surface', () => {
    const classes = classesOf({ side: 'right' });
    expect(classes).toContain('bg-card');
    expect(classes).not.toContain('bg-background');
  });

  it('D4: the caller can override the right sheet surface', () => {
    const classes = classesOf({ side: 'right', className: 'bg-muted' });
    expect(classes).toContain('bg-muted');
    expect(classes).not.toContain('bg-card');
  });
});

it('A1: AlertDialogContent uses the card surface', () => {
  render(
    <>
      <AlertDialog open onOpenChange={() => {}}>
        <AlertDialogContent testID="content"><AlertDialogTitle>Content</AlertDialogTitle></AlertDialogContent>
      </AlertDialog>
      <PortalHost />
    </>,
  );
  const classes = (screen.getByTestId('content').getAttribute('data-class') ?? '').split(/\s+/);
  expect(classes).toContain('bg-card');
  expect(classes).not.toContain('bg-background');
});
