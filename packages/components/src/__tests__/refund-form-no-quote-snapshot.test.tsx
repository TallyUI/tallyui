import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { PortalHost } from '@tallyui/primitives';
import { RefundForm } from '../order/refund-form';
import { RefundModal } from '../order/refund-modal';
import { fiberPath, type Fiber } from './fiber';
import { plus } from './refund-quantity';

// The Confirm press guard (refund-form-confirm-guard.test.tsx) reads this clock; here it moves 1 s per read so every Confirm press lands after the guard.
vi.mock('../lib/clock', () => { let now = 0; return { monotonicNow: () => (now += 1000) }; });

// #2736: the snapshots in __snapshots__ were written from main 13028cc34, before RefundForm took a quote.
// #3006 changed two things: the open confirmation is a dialog, and each class tree gains the closed dialog's one line. Regenerate only for an intended change, and read the whole diff.
// HOST-ASKS-REFUND-FORM changed the line columns, the reason field and the modal's width.
// REFUND-QUANTITY-FIELD changed the quantity cell only: v2's quantity box instead of the stepper.
const fixture = {
  lines: [
    { id: 'line-a', name: 'Shirt', quantity: 3, totalMinor: 1000, taxMinor: 200, taxLines: [{ code: 'VAT', ratePpm: 200000, amountMinor: 200 }] },
    { id: 'line-b', name: 'Mug', quantity: 1, totalMinor: 500, taxMinor: 100 },
  ],
  refunds: [{ lines: [{ orderLineId: 'line-a', quantity: 1 }] }],
  currency: 'EUR', orderReference: '1042', orderTotalMinor: 1800, refundedMinor: 400,
};
// jsdom drops NativeWind classes from the DOM, so the class names, test ids and disabled flags are read from the fibers.
function classTree(node: Element): string {
  const path = fiberPath(node);
  const out: string[] = [];
  const visit = (fiber: Fiber, depth: number) => {
    const props = fiber.memoizedProps ?? {};
    if (typeof fiber.type !== 'string' && (props.className !== undefined || props.testID !== undefined || props.disabled !== undefined)) {
      out.push(`${' '.repeat(depth)}${String(props.testID ?? '')}|${String(props.className ?? '')}|${String(props.disabled ?? '')}`);
    }
    for (let child = fiber.child; child; child = child.sibling) visit(child, depth + 1);
  };
  visit(path[path.length - 1]!, 0);
  return out.join('\n');
}

afterEach(() => cleanup());

// Render the modal first to preserve its generated title and description IDs.
it('renders RefundModal as on main', () => {
  render(<>
    <RefundModal {...fixture} lineLayout="table" open onOpenChange={vi.fn()} onConfirm={vi.fn()} />
    <PortalHost />
  </>);
  expect(screen.getByTestId('refund-modal').outerHTML).toMatchSnapshot();
  expect(classTree(screen.getByTestId('refund-modal'))).toMatchSnapshot();
});

it('renders the untouched form as on main', () => {
  const { container } = render(<RefundForm {...fixture} lineLayout="table" onConfirm={vi.fn()} onCancel={vi.fn()} />);
  expect(container.innerHTML).toMatchSnapshot();
  expect(classTree(container.firstElementChild!)).toMatchSnapshot();
});

it('renders a filled form, its confirm step and its payload as on main', async () => {
  render(<PortalHost />);
  const onConfirm = vi.fn();
  const { container } = render(<RefundForm {...fixture} lineLayout="table" refundableShippingMinor={500} cashRoundingMinor={2} cashIncrementMinor={5}
    originalMethod={{ title: 'Card', available: true }} onConfirm={onConfirm} onCancel={vi.fn()} />);
  plus('line-a');
  plus('line-b');
  fireEvent.click(screen.getByTestId('refund-restock-line-b'));
  fireEvent.change(screen.getByTestId('refund-shipping'), { target: { value: '2,50' } });
  fireEvent.change(screen.getByTestId('refund-adjustment'), { target: { value: '-1.00' } });
  fireEvent.change(screen.getByTestId('refund-reason'), { target: { value: 'Damaged' } });
  fireEvent.click(screen.getByTestId('refund-destination-cash'));
  expect(container.innerHTML).toMatchSnapshot();
  expect(classTree(container.firstElementChild!)).toMatchSnapshot();
  fireEvent.click(screen.getByTestId('refund-submit'));
  expect(container.innerHTML).toMatchSnapshot();
  expect(classTree(container.firstElementChild!)).toMatchSnapshot();
  await act(async () => { fireEvent.click(screen.getByTestId('refund-confirm')); });
  expect(onConfirm.mock.calls).toMatchSnapshot();
  expect(container.innerHTML).toMatchSnapshot();
  expect(classTree(container.firstElementChild!)).toMatchSnapshot();
});

it('renders the emptying refund and an over-cap refusal as on main', () => {
  render(<PortalHost />);
  const { container } = render(<RefundForm {...fixture} lineLayout="table" orderTotalMinor={1500} cashRoundingMinor={-3}
    onConfirm={vi.fn()} onCancel={vi.fn()} />);
  plus('line-a');
  plus('line-a');
  plus('line-b');
  fireEvent.change(screen.getByTestId('refund-reason'), { target: { value: 'Damaged' } });
  expect(container.innerHTML).toMatchSnapshot();
  expect(classTree(container.firstElementChild!)).toMatchSnapshot();
});
