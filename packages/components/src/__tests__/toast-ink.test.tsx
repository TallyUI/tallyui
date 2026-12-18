import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { AddedToCartToast } from '../shell/added-to-cart-toast';
import { Toast, ToastClose, ToastDescription, ToastTitle } from '../ui/toast';

// react-native-web atomizes className into hashed classes, so copy it to a data attribute.
vi.mock('react-native', async (importOriginal) => {
  const rn = await importOriginal<typeof import('react-native')>();
  const withClass = (Base: React.ElementType) =>
    React.forwardRef((props: { className?: string }, ref) => <Base ref={ref} {...props} dataSet={{ class: props.className }} />);
  return { ...rn, View: withClass(rn.View), Text: withClass(rn.Text) };
});

const classes = (el: Element) => (el.getAttribute('data-class') ?? '').split(' ');

afterEach(cleanup);

describe('toast ink', () => {
  it.each([
    ['(TI1) default', {}, 'text-foreground'],
    ['(TI2) destructive', { variant: 'destructive' }, 'text-destructive-foreground'],
    ['(TI3) success', { variant: 'success' }, 'text-success-foreground'],
  ] as const)('%s sets the ink of the title, description and ✕', (_, props, ink) => {
    render(
      <Toast {...props}>
        <ToastTitle>Title</ToastTitle>
        <ToastDescription>Description</ToastDescription>
        <ToastClose />
      </Toast>,
    );
    for (const el of [screen.getByText('Title'), screen.getByText('Description'), screen.getByText('✕')]) {
      expect(classes(el)).toContain(ink);
      if (ink !== 'text-foreground') expect(classes(el)).not.toContain('text-foreground');
    }
  });

  it('(TI4) uses foreground for ✕ outside a Toast', () => {
    render(<ToastClose />);
    expect(classes(screen.getByText('✕'))).toContain('text-foreground');
  });

  it('(TI5) lets callers replace foreground on the title and ✕', () => {
    render(
      <Toast>
        <ToastTitle className="text-warning-text">Warning</ToastTitle>
        <ToastClose iconClassName="text-warning-text" />
      </Toast>,
    );
    for (const el of [screen.getByText('Warning'), screen.getByText('✕')]) {
      expect(classes(el)).toContain('text-warning-text');
      expect(classes(el)).not.toContain('text-foreground');
    }
  });

  it('(TI6) uses foreground for the first add title and ✕', () => {
    const { rerender } = render(<AddedToCartToast added={null} />);
    rerender(<AddedToCartToast added={{ key: 1, name: 'Shirt' }} />);
    expect(classes(screen.getByText('Shirt added to cart'))).toContain('text-foreground');
    expect(classes(screen.getByText('✕'))).toContain('text-foreground');
  });

  it.each([
    ['default', {}],
    ['destructive', { variant: 'destructive' }],
    ['success', { variant: 'success' }],
  ] as const)('(TI7) %s root, title and description carry no opacity class', (_, props) => {
    render(
      <Toast {...props} testID="toast-root">
        <ToastTitle>Title</ToastTitle>
        <ToastDescription>Description</ToastDescription>
      </Toast>,
    );
    for (const el of [screen.getByTestId('toast-root'), screen.getByText('Title'), screen.getByText('Description')]) {
      expect(classes(el)).not.toContainEqual(expect.stringMatching(/(^|:)opacity-/));
    }
  });
});
