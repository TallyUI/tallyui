import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { PortalHost } from '@tallyui/primitives';
import { ReceiptSheet } from '../sale';
import { renderedClasses } from './fiber';

// react-native-web atomizes className into hashed classes, so copy it to a data attribute.
vi.mock('react-native', async (importOriginal) => {
  const rn = await importOriginal<typeof import('react-native')>();
  const withClass = (Base: React.ElementType) =>
    React.forwardRef((props: { className?: string }, ref) => <Base ref={ref} {...props} dataSet={{ class: props.className }} />);
  return { ...rn, View: withClass(rn.View), Animated: { ...rn.Animated, View: withClass(rn.Animated.View) } };
});

afterEach(() => cleanup());

function renderSheet() {
  render(
    <>
      <ReceiptSheet open onOpenChange={vi.fn()} templates={[]} onPrint={vi.fn()}>{null}</ReceiptSheet>
      <PortalHost />
    </>,
  );
}

describe('ReceiptSheet chrome', () => {
  it('draws exactly one close X', () => {
    renderSheet();
    expect(screen.getAllByTestId('receipt-dialog-close')).toHaveLength(1);
  });

  it("the footer has v2's top divider", () => {
    renderSheet();
    const classes = (screen.getByTestId('receipt-footer').getAttribute('data-class') ?? '').split(/\s+/);
    expect(classes).toEqual(expect.arrayContaining(['border-t', 'border-border', 'pt-4']));
  });

  it('E1: the sheet sets its own 16 px inset', () => {
    renderSheet();
    const classes = renderedClasses(screen.getByTestId('receipt-dialog'));
    expect(classes).toContain('p-4');
    expect(classes).not.toContain('p-6');
  });

  it('E2: the footer rule spans the sheet', () => {
    renderSheet();
    expect(renderedClasses(screen.getByTestId('receipt-footer'))).toEqual(expect.arrayContaining(['-mx-4', 'px-4', 'border-t']));
  });

  it('E3: the footer buttons are 44 px', () => {
    render(
      <>
        <ReceiptSheet open onOpenChange={vi.fn()} templates={[]} onPrint={vi.fn()} onEmail={vi.fn()} onDownloadPdf={vi.fn()}>{null}</ReceiptSheet>
        <PortalHost />
      </>,
    );
    for (const id of ['receipt-close-button', 'receipt-email-button', 'receipt-download-pdf-button', 'receipt-print-button']) {
      expect(renderedClasses(screen.getByTestId(id))).toContain('h-11');
    }
  });

  it('E4: the Template and Printer rows sit 8 px apart', () => {
    render(
      <>
        <ReceiptSheet open onOpenChange={vi.fn()} templates={[{ id: 'a', title: 'Default' }]} onPrint={vi.fn()}>{null}</ReceiptSheet>
        <PortalHost />
      </>,
    );
    expect(renderedClasses(screen.getByTestId('print-sheet-template').parentElement!)).toContain('gap-2');
  });
});
