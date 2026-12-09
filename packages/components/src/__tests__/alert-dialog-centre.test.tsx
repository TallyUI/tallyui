import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { PortalHost } from '@tallyui/primitives';
import { AlertDialog, AlertDialogContent, AlertDialogTitle } from '../ui/alert-dialog';

// react-native-web atomizes className into hashed classes, so copy it to a data attribute.
// The content's className lands on an Animated.View (AlertDialogPrimitive.Content asChild), so wrap that too.
vi.mock('react-native', async (importOriginal) => {
  const rn = await importOriginal<typeof import('react-native')>();
  const withClass = (Base: React.ElementType) =>
    React.forwardRef((props: { className?: string }, ref) => <Base ref={ref} {...props} dataSet={{ class: props.className }} />);
  return { ...rn, View: withClass(rn.View), Animated: { ...rn.Animated, View: withClass(rn.Animated.View) } };
});

afterEach(() => cleanup());

describe('AlertDialogContent', () => {
  it('is centred by a flex wrapper, not by fixed + translate on the panel', () => {
    render(
      <>
        <AlertDialog open onOpenChange={() => {}}>
          <AlertDialogContent testID="content"><AlertDialogTitle>Content</AlertDialogTitle></AlertDialogContent>
        </AlertDialog>
        <PortalHost />
      </>,
    );
    const panel = screen.getByTestId('content');
    const classes = (panel.getAttribute('data-class') ?? '').split(/\s+/);
    for (const gone of ['left-1/2', 'top-1/2', '-translate-x-1/2', '-translate-y-1/2', 'fixed']) expect(classes).not.toContain(gone);
    expect(classes).toContain('max-w-lg');
    const wrapper = (panel.parentElement?.getAttribute('data-class') ?? '').split(/\s+/);
    expect(wrapper).toEqual(expect.arrayContaining(['items-center', 'justify-center', 'p-2']));
  });
});
