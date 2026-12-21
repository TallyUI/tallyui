import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { PortalHost } from '@tallyui/primitives';
import { ReceiptSheet } from '../sale';
import { PrinterIcon } from '../ui/icon/printer-icon';
import { SelectValue } from '../ui/select';
import { Text } from '../ui/text';
import { findFiber, renderedClasses } from './fiber';

const dimensions = { width: 1280, height: 800, scale: 1, fontScale: 1 };
// react-native-web atomizes className into hashed classes, so copy it to a data attribute.
vi.mock('react-native', async (importOriginal) => {
  const rn = await importOriginal<typeof import('react-native')>();
  const withClass = (Base: React.ElementType) =>
    React.forwardRef((props: { className?: string }, ref) => <Base ref={ref} {...props} dataSet={{ class: props.className }} />);
  return { ...rn, View: withClass(rn.View), Animated: { ...rn.Animated, View: withClass(rn.Animated.View) }, useWindowDimensions: () => dimensions };
});

beforeEach(() => { Object.assign(dimensions, { width: 1280, height: 800 }); });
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

  it('RECEIPT-SWITCHER-48: both selects have 48 px triggers and items, base-size labels and an 18 px Print icon', () => {
    render(
      <>
        <ReceiptSheet open onOpenChange={vi.fn()} onPrint={vi.fn()}
          templates={[{ id: 'a', title: 'Default' }, { id: 'b', title: 'Gift' }]} templateId="a"
          printers={[{ id: 'p1', name: 'Front' }]}>{null}</ReceiptSheet>
        <PortalHost />
      </>,
    );
    for (const [triggerId, items] of [
      ['receipt-template-select', [['receipt-template-a', 'Default'], ['receipt-template-b', 'Gift']]],
      ['receipt-printer-select', [['receipt-printer-auto', 'Auto'], ['receipt-printer-p1', 'Front']]],
    ] as const) {
      const trigger = screen.getByTestId(triggerId);
      const classes = renderedClasses(trigger);
      expect(classes).toContain('min-h-12');
      expect(classes).not.toContain('h-11');
      fireEvent.click(trigger);
      for (const [id, label] of items) {
        const item = screen.getByTestId(id);
        expect(renderedClasses(item)).toContain('min-h-12');
        const text = findFiber(within(item).getByText(label), (fiber) => fiber.type === Text);
        expect(text?.memoizedProps?.className).toContain('text-base');
        expect(text?.memoizedProps?.className).not.toContain('text-sm');
      }
      fireEvent.click(screen.getByTestId(items[0][0]));
    }
    const svg = screen.getByTestId('receipt-print-button').querySelector('svg')!;
    expect(findFiber(svg, (fiber) => fiber.type === PrinterIcon)?.memoizedProps?.size).toBe(18);
  });

  it('RECEIPT-SHORT-WELL: the body scrolls between the title and the footer, and the well keeps a floor', () => {
    renderSheet();
    const body = screen.getByTestId('receipt-body');
    const scrollView = findFiber(body, (fiber) =>
      fiber.memoizedProps?.testID === 'receipt-body' && fiber.memoizedProps.contentContainerClassName !== undefined);
    expect((scrollView!.memoizedProps!.contentContainerClassName as string).split(/\s+/)).toContain('py-1');
    const well = screen.getByTestId('receipt-preview');
    const ownClasses = (well.getAttribute('data-class') ?? '').split(/\s+/);
    expect(ownClasses).toEqual(expect.arrayContaining(['min-h-32', 'flex-1', 'basis-0']));
    expect(body.contains(screen.getByTestId('print-sheet-printer'))).toBe(true);
    expect(body.contains(well)).toBe(true);
    expect(body.contains(screen.getByTestId('receipt-footer'))).toBe(false);
    const classes = renderedClasses(well);
    expect(classes).toEqual(expect.arrayContaining(['min-h-32', 'flex-1', 'basis-0']));
    expect(classes).not.toContain('min-h-0');
  });

  it('the email dialog is centred, max-w-96, with Cancel left of Send from sm up', () => {
    render(
      <>
        <ReceiptSheet open onOpenChange={vi.fn()} templates={[]} onPrint={vi.fn()} email={{ onSend: vi.fn() }}>{null}</ReceiptSheet>
        <PortalHost />
      </>,
    );
    fireEvent.click(screen.getByTestId('receipt-email-button'));
    const classes = (screen.getByTestId('receipt-email-dialog').getAttribute('data-class') ?? '').split(/\s+/);
    expect(classes).toEqual(expect.arrayContaining(['max-w-96', 'rounded-lg']));
    expect(classes).not.toContain('fixed');
    const send = screen.getByTestId('receipt-email-send');
    const footer = send.parentElement!;
    expect(footer.firstElementChild).toBe(screen.getByTestId('receipt-email-cancel'));
    expect(footer.lastElementChild).toBe(send);
  });

  it('RECEIPT-PHONE-STACKED-KEYS: Template and Printer keys stack above their fields only on a phone', () => {
    const sheet = (
      <>
        <ReceiptSheet open onOpenChange={vi.fn()} onPrint={vi.fn()}
          templates={[{ id: 'a', title: 'Default' }, { id: 'b', title: 'Gift' }]} templateId="a"
          printers={[{ id: 'p1', name: 'Front' }]}>{null}</ReceiptSheet>
        <PortalHost />
      </>
    );
    const rows = [['print-sheet-template', 'Template'], ['print-sheet-printer', 'Printer']] as const;
    Object.assign(dimensions, { width: 390, height: 844 });
    render(sheet);
    const phoneList = screen.getByTestId('print-sheet-template').parentElement?.getAttribute('data-class')?.split(/\s+/);
    expect(phoneList).toContain('gap-0');
    expect(phoneList).not.toContain('gap-2');
    for (const [id, label] of rows) {
      const classes = renderedClasses(screen.getByTestId(id));
      expect(classes).not.toContain('flex-row');
      expect(classes).toContain('gap-1');
      expect(classes).toContain('py-1');
      for (const padding of ['py-2', 'py-3', 'py-4']) expect(classes).not.toContain(padding);
      const text = screen.getByText(label);
      const column = text.parentElement?.getAttribute('data-class')?.split(/\s+/);
      expect(column).toEqual(expect.arrayContaining(['min-h-9', 'justify-center']));
      const key = findFiber(text, (fiber) => fiber.type === Text);
      expect(key!.memoizedProps!.className).not.toContain('w-32');
    }
    cleanup();
    Object.assign(dimensions, { width: 1280, height: 800 });
    render(sheet);
    expect(screen.getByTestId('print-sheet-template').parentElement?.getAttribute('data-class')?.split(/\s+/)).toContain('gap-2');
    for (const [id, label] of rows) {
      const row = screen.getByTestId(id);
      expect(renderedClasses(row)).toContain('flex-row');
      const text = screen.getByText(label);
      for (let parent = text.parentElement; parent && row.contains(parent); parent = parent.parentElement) {
        expect(parent.getAttribute('data-class')?.split(/\s+/) ?? []).not.toContain('min-h-9');
      }
      const key = findFiber(text, (fiber) => fiber.type === Text);
      expect(key!.memoizedProps!.className).toContain('w-32');
    }
  });

  it("RECEIPT-KEY-INK: keys are v2's muted 13 px property keys in a 128 px column; values are 14 px", () => {
    render(
      <>
        <ReceiptSheet open onOpenChange={vi.fn()} templates={[{ id: 'a', title: 'Default' }]} onPrint={vi.fn()}>{null}</ReceiptSheet>
        <PortalHost />
      </>,
    );
    for (const label of ['Template', 'Printer']) {
      const key = findFiber(screen.getByText(label), (fiber) => fiber.type === Text);
      const classes = (key!.memoizedProps!.className as string).split(/\s+/);
      expect(classes).toEqual(expect.arrayContaining(['w-32', 'text-sm', 'text-muted-foreground']));
      expect(classes).not.toContain('font-medium');
      expect(classes).not.toContain('text-foreground');
    }
    for (const label of ['Default', 'Browser print dialog']) {
      const value = findFiber(screen.getByText(label), (fiber) => fiber.type === Text);
      expect(value?.memoizedProps?.className).toContain('text-base');
    }
    cleanup();
    render(
      <>
        <ReceiptSheet open onOpenChange={vi.fn()} onPrint={vi.fn()}
          templates={[{ id: 'a', title: 'Default' }, { id: 'b', title: 'Gift' }]} templateId="a"
          printers={[{ id: 'p1', name: 'Front' }]}>{null}</ReceiptSheet>
        <PortalHost />
      </>,
    );
    for (const [id, label] of [['receipt-template-select', 'Default'], ['receipt-printer-select', 'Auto']] as const) {
      const node = within(screen.getByTestId(id)).getByText(label);
      const value = findFiber(node, (fiber) => fiber.type === SelectValue);
      expect(value?.memoizedProps?.className).toContain('text-base');
    }
  });
});
