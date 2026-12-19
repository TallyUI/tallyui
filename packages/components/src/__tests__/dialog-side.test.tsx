import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { PortalHost } from '@tallyui/primitives';
import { Dialog, DialogContent, DialogTitle } from '../ui/dialog';

// react-native-web atomizes className into hashed classes, so copy it to a data attribute.
// The content's className lands on an Animated.View (DialogPrimitive.Content asChild), so wrap that too.
vi.mock('react-native', async (importOriginal) => {
  const rn = await importOriginal<typeof import('react-native')>();
  const withClass = (Base: React.ElementType) =>
    React.forwardRef((props: { className?: string }, ref) => <Base ref={ref} {...props} dataSet={{ class: props.className }} />);
  return { ...rn, View: withClass(rn.View), Animated: { ...rn.Animated, View: withClass(rn.Animated.View) } };
});

afterEach(() => cleanup());

function classesOf(side?: 'center' | 'left' | 'right', showClose?: boolean, className?: string): string[] {
  render(
    <>
      <Dialog open onOpenChange={() => {}}>
        <DialogContent side={side} showClose={showClose} className={className} testID="content"><DialogTitle>Content</DialogTitle></DialogContent>
      </Dialog>
      <PortalHost />
    </>,
  );
  return (screen.getByTestId('content').getAttribute('data-class') ?? '').split(/\s+/);
}

describe('DialogContent side', () => {
  it('side="left" is a full-height sheet on the left edge', () => {
    const classes = classesOf('left');
    expect(classes).toEqual(expect.arrayContaining(['left-0', 'top-0', 'h-full', 'border-r']));
    expect(classes).not.toContain('left-1/2');
    expect(classes).not.toContain('-translate-x-1/2');
    expect(classes).not.toContain('right-0');
  });

  it('side="right" is a full-height sheet on the right edge', () => {
    const classes = classesOf('right');
    expect(classes).toEqual(expect.arrayContaining(['right-0', 'h-full', 'border-l']));
    expect(classes).not.toContain('left-0');
    expect(classes).not.toContain('left-1/2');
  });

  // v2's left sheets (Add Fee fee.jpg, Add Discount coupon.jpg) are 16 px in; the right sheet keeps 24 px.
  it('side="left" is 16 px in and side="right" keeps p-6', () => {
    const left = classesOf('left');
    expect(left).toContain('p-4');
    expect(left).not.toContain('p-6');
    cleanup();
    expect(classesOf('right')).toContain('p-6');
  });

  // The X stays level with the title: the left sheet's p-4 title is 8 px higher, so its X is top-2; the right sheet keeps top-4.
  it.each([['left', 'top-2', 'top-4'], ['right', 'top-4', 'top-2']] as const)('the %s sheet\'s close X wrapper is %s', (side, has, hasNot) => {
    classesOf(side, true);
    const wrapper = (screen.getByTestId('content-close').closest('[data-class~="right-4"]')?.getAttribute('data-class') ?? '').split(/\s+/);
    expect(wrapper).toEqual(expect.arrayContaining(['absolute', 'right-4', has]));
    expect(wrapper).not.toContain(hasNot);
  });

  // The X follows the panel's effective top padding, not its side: a 16 px top is top-2, otherwise top-4 (v2's receipt.jpg).
  it.each([
    ['right', 'max-w-160 flex-col p-4', 'top-2', 'top-4'], // ReceiptSheet
    ['right', 'max-w-160 p-4', 'top-2', 'top-4'], // OrderNoteSheet side right
    ['right', 'max-w-160 flex-col px-0 pb-0', 'top-4', 'top-2'], // ProductEditSheet keeps p-6's top
    ['right', 'pt-4', 'top-2', 'top-4'], // pt-4 refines p-6
    ['right', 'py-4', 'top-2', 'top-4'], // py-4 refines p-6
    ['left', 'p-6', 'top-4', 'top-2'], // a left sheet padded back to 24 px
    ['center', undefined, 'top-4', 'top-2'], // centre dialogs unchanged
    ['center', 'sm:p-4', 'top-4', 'top-2'], // prefixed tokens are ignored
  ] as const)('the close X follows the panel\'s top padding (%s, %s)', (side, className, has, hasNot) => {
    classesOf(side, true, className);
    const wrapper = (screen.getByTestId('content-close').closest('[data-class~="right-4"]')?.getAttribute('data-class') ?? '').split(/\s+/);
    expect(wrapper).toEqual(expect.arrayContaining(['absolute', 'right-4', has]));
    expect(wrapper).not.toContain(hasNot);
  });

  it('with side omitted it is centred', () => {
    const classes = classesOf();
    // v2 centres the panel with a flex wrapper, not with fixed + translate on the panel.
    for (const gone of ['left-1/2', 'top-1/2', '-translate-x-1/2', '-translate-y-1/2', 'fixed']) expect(classes).not.toContain(gone);
    expect(classes).toContain('max-w-lg');
    const wrapper = (screen.getByTestId('content').parentElement?.getAttribute('data-class') ?? '').split(/\s+/);
    expect(wrapper).toEqual(expect.arrayContaining(['items-center', 'justify-center', 'p-2']));
  });
});
