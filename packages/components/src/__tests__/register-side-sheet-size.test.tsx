import * as React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { RegisterSideFooter, RegisterSideLedger } from '../register/register-side-sheet';

const dimensions = vi.hoisted(() => ({ width: 1280, height: 800, scale: 1, fontScale: 1 }));
// react-native-web atomizes className into hashed classes, so copy it to a data attribute.
vi.mock('react-native', async (importOriginal) => {
  const rn = await importOriginal<typeof import('react-native')>();
  const withClass = (Base: React.ElementType) =>
    React.forwardRef((props: { className?: string }, ref) => (
      <Base ref={ref} {...props} dataSet={{ class: props.className }} />
    ));
  return {
    ...rn, View: withClass(rn.View), Pressable: withClass(rn.Pressable), Text: withClass(rn.Text),
    useWindowDimensions: () => dimensions,
  };
});

afterEach(() => {
  cleanup();
  dimensions.width = 1280;
  dimensions.height = 800;
});

const buttons = ['register-panel-cancel', 'register-panel-print', 'register-panel-close'];

it('FL1: the wide footer has large buttons and labels', () => {
  render(<RegisterSideFooter canPrint canClose onPrintXReport={vi.fn()} onCancel={vi.fn()} onClose={vi.fn()} />);
  for (const id of buttons) {
    const classes = (screen.getByTestId(id).getAttribute('data-class') ?? '').split(/\s+/);
    expect(classes).toEqual(expect.arrayContaining(['min-h-14', 'px-6']));
    expect(classes).not.toContain('min-h-11');
  }
  for (const label of ['Cancel', 'Print X-report', 'Close register']) {
    const classes = (screen.getByText(label).getAttribute('data-class') ?? '').split(/\s+/);
    expect(classes).toContain('text-lg');
    expect(classes).not.toContain('text-sm');
  }
});

it('FL2: the phone footer keeps all three large buttons full width', () => {
  dimensions.width = 390;
  dimensions.height = 844;
  render(<RegisterSideFooter canPrint canClose onPrintXReport={vi.fn()} onCancel={vi.fn()} onClose={vi.fn()} />);
  for (const id of buttons) {
    const classes = (screen.getByTestId(id).getAttribute('data-class') ?? '').split(/\s+/);
    expect(classes).toEqual(expect.arrayContaining(['min-h-14', 'w-full']));
  }
});

it('FE1: the footer spans the sheet with 16 px insets', () => {
  render(<RegisterSideFooter canPrint canClose onPrintXReport={vi.fn()} onCancel={vi.fn()} onClose={vi.fn()} />);
  const classes = (screen.getByTestId('register-panel-footer').getAttribute('data-class') ?? '').split(/\s+/);
  expect(classes).toEqual(expect.arrayContaining(['px-4', 'pt-4', 'pb-4', 'border-t']));
});

it('RI1: both ledger toggles and the Float row have a 10 px inset', () => {
  const none = { amountMinor: 0, count: 0 };
  const terms = {
    floatMinor: 10000, cashSales: none, cashRefunds: none, lateCashRefunds: none, paidIn: none, paidOut: none,
    noSales: 0, otherTenders: { external: { amountMinor: 952, count: 1 } }, sessionSalesMinor: 952, expected: { cash: 10000 },
  };
  render(<RegisterSideLedger terms={terms} blind={false} currency="EUR" />);
  const expected = screen.getByTestId('register-panel-expected');
  for (const toggle of [expected, screen.getByTestId('register-panel-other-tenders-toggle')]) {
    const classes = (toggle.getAttribute('data-class') ?? '').split(/\s+/);
    expect(classes).toContain('px-2.5');
    expect(classes).not.toContain('px-0');
  }
  fireEvent.click(expected);
  const row = screen.getByText('Float').parentElement;
  expect(row?.getAttribute('data-class')?.split(/\s+/)).toContain('px-2.5');
});
