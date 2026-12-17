import * as React from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PortalHost } from '@tallyui/primitives';
import { Cart } from '../sale/cart';
import { OrderNoteSheet } from '../sale/order-note-sheet';
import { Button } from '../ui/button';
import { Text } from '../ui/text';
import { SaleHarness, sale } from './sale-harness';

const sides: Array<string | undefined> = [];
const buttons: Array<Pick<React.ComponentProps<typeof Button>, 'testID' | 'variant'>> = [];
vi.mock('../ui/dialog', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../ui/dialog')>();
  const DialogContent = React.forwardRef((props: React.ComponentProps<typeof actual.DialogContent>, ref: React.Ref<never>) => {
    sides.push(props.side);
    return <actual.DialogContent ref={ref} {...props} />;
  });
  return { ...actual, DialogContent };
});
vi.mock('../ui/button', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../ui/button')>();
  const Button = React.forwardRef((props: React.ComponentProps<typeof actual.Button>, ref: React.Ref<never>) => {
    buttons.push({ testID: props.testID, variant: props.variant });
    return <actual.Button {...props} ref={ref} />;
  });
  return { ...actual, Button };
});
vi.mock('react-native', async (importOriginal) => {
  const rn = await importOriginal<typeof import('react-native')>();
  const withClass = (Base: React.ElementType) => React.forwardRef((props: { className?: string; dataSet?: object }, ref) =>
    <Base ref={ref} {...props} dataSet={{ ...props.dataSet, class: props.className }} />);
  return { ...rn, View: withClass(rn.View),
    // The wide sheet: RN Web reads the window as 0 x 0 under jsdom, which is a phone.
    useWindowDimensions: () => ({ width: 1280, height: 800, scale: 1, fontScale: 1 }) };
});

beforeEach(() => { sides.length = 0; buttons.length = 0; });
afterEach(cleanup);

function variantOf(testID: string) {
  return buttons.filter((button) => button.testID === testID).at(-1)?.variant;
}

function seed(noteSheet: NonNullable<React.ComponentProps<typeof Cart>['noteSheet']>, tenderLedger = false) {
  render(<><SaleHarness capabilities={{ orderCreate: 12 }}>
    {(sale) => <Cart sale={sale} checkout={{ onCheckout: vi.fn() }} noteSheet={noteSheet} tenderLedger={tenderLedger ? {} : undefined} />}
  </SaleHarness><PortalHost /></>);
  act(() => { sale.addCustomLine({ name: 'Item', priceMinor: 1000 }); });
}

function openDetails() {
  fireEvent.click(screen.getByTestId('cart-foot-more'));
  return within(screen.getByTestId('order-note-sheet'));
}

it('SD1 defaults to the left edge', () => {
  render(<><OrderNoteSheet value="" onChangeText={vi.fn()} onOpenChange={vi.fn()} /><PortalHost /></>);
  expect(sides.length).toBeGreaterThan(0);
  expect(sides.every((side) => side === 'left')).toBe(true);
});

it('SD2 passes the right edge to DialogContent', () => {
  render(<><OrderNoteSheet value="" onChangeText={vi.fn()} onOpenChange={vi.fn()} side="right" /><PortalHost /></>);
  expect(sides.length).toBeGreaterThan(0);
  expect(sides.every((side) => side === 'right')).toBe(true);
});

it('SD3 refuses a centred sheet at the type level', () => {
  // @ts-expect-error OrderNoteSheet is an edge sheet only
  const props: React.ComponentProps<typeof OrderNoteSheet> = { value: '', onChangeText: vi.fn(), onOpenChange: vi.fn(), side: 'center' };
  expect(props.side).toBe('center');
});

it('AC1 keeps the lone Close without actions or Print', () => {
  render(<><OrderNoteSheet value="" onChangeText={vi.fn()} onOpenChange={vi.fn()} /><PortalHost /></>);
  expect(screen.queryByTestId('order-note-footer')).toBeNull();
  expect(screen.queryByTestId('order-note-actions')).toBeNull();
  expect(screen.getByTestId('order-note-close')).toBeTruthy();
  expect(variantOf('order-note-close')).toBeUndefined();
});

it('AC2 leaves the host action in control of closing', () => {
  const onVoid = vi.fn();
  const onOpenChange = vi.fn();
  render(<><OrderNoteSheet value="" onChangeText={vi.fn()} onOpenChange={onOpenChange}
    actions={<Button testID="host-void" onPress={onVoid}><Text>Void</Text></Button>} /><PortalHost /></>);
  const actions = within(screen.getByTestId('order-note-footer')).getByTestId('order-note-actions');
  expect(actions.getAttribute('data-class')?.split(/\s+/)).toContain('mr-auto');
  expect(variantOf('order-note-close')).toBe('outline');
  expect(screen.queryByTestId('order-note-print')).toBeNull();
  fireEvent.click(within(actions).getByTestId('host-void'));
  expect(onVoid).toHaveBeenCalledTimes(1);
  expect(onOpenChange).not.toHaveBeenCalled();
});

it('AC3 orders the footer as Void, Close, Print', () => {
  render(<><OrderNoteSheet value="" onChangeText={vi.fn()} onOpenChange={vi.fn()} onPrint={vi.fn()}
    actions={<Button testID="host-void"><Text>Void</Text></Button>} /><PortalHost /></>);
  const footer = screen.getByTestId('order-note-footer');
  const ids = Array.from(footer.querySelectorAll('[data-testid]')).map((node) => node.getAttribute('data-testid'))
    .filter((id) => id === 'host-void' || id === 'order-note-close' || id === 'order-note-print');
  expect(ids).toEqual(['host-void', 'order-note-close', 'order-note-print']);
  expect(variantOf('order-note-close')).toBe('outline');
  expect(variantOf('order-note-print')).toBe('outline');
});

it('CS1 forwards the side and host actions from Cart', { timeout: 20_000 }, () => {
  seed({ side: 'right', actions: <Button testID="host-void"><Text>Void</Text></Button> });
  const actions = openDetails().getByTestId('order-note-actions');
  expect(within(actions).getByTestId('host-void')).toBeTruthy();
  expect(sides.at(-1)).toBe('right');
});

it('CS2 keeps the default side and lone Close through Cart', { timeout: 20_000 }, () => {
  seed({});
  expect(openDetails().queryByTestId('order-note-footer')).toBeNull();
  expect(sides.at(-1)).toBe('left');
});
