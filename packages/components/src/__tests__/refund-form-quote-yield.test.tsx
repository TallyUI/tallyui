import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ConnectorProvider, formatMoney, type TallyConnector } from '@tallyui/core';
import type { RefundQuote, RefundSelection } from '@tallyui/pos';
import { PortalHost } from '@tallyui/primitives';
import { RefundForm, type RefundFormProps } from '../order/refund-form';

// The Confirm press guard (refund-form-confirm-guard.test.tsx) reads this clock; here it moves 1 s per read so every Confirm press lands after the guard.
vi.mock('../lib/clock', () => { let now = 0; return { monotonicNow: () => (now += 1000) }; });

afterEach(() => cleanup());

const eur = (minor: number) => formatMoney({ amount: minor, currency: 'EUR' });
const base = { refunds: [], refundedMinor: 0, currency: 'EUR', orderReference: '1042' };
const invalidBasis = "The store's refund figures for this order do not match its totals.";
const refusedBasis = {
  ...base, orderTotalMinor: 1178,
  lines: [{
    id: 'a', name: 'Shirt', quantity: 10, totalMinor: 990, taxMinor: 188,
    taxLines: [{ code: 'VAT', ratePpm: 190000, amountMinor: 188 }],
  }],
  unroundedBasis: { currency: 'EUR', lines: [{ orderLineId: 'a', grossMajor: '1178.1' }] },
};
const storeTax = { taxMinor: 18, rates: [{ code: 'VAT', ratePpm: 190000, netMinor: 99, taxMinor: 18 }] };
const shirtQuote = {
  status: 'ready' as const, totalMinor: 117,
  lines: [{ orderLineId: 'a', quantity: 1, netMinor: 99, taxMinor: 18, stockOnly: false }],
  tax: storeTax,
};
const onlyAvailable = { title: 'Card', available: true, only: true };
const pair = {
  ...base, orderTotalMinor: 236, refundVersion: 2 as const, originalMethod: onlyAvailable,
  lines: [{ id: 'a', name: 'Mug', quantity: 2, totalMinor: 236, taxMinor: 0 }],
};
const pairQuote = {
  status: 'ready' as const, totalMinor: 235,
  lines: [{ orderLineId: 'a', quantity: 2, netMinor: 235, taxMinor: 0, stockOnly: false }],
  tax: { taxMinor: 0 },
};
const pairCalls = [[{
  lines: [{ orderLineId: 'a', quantity: 2, restock: true }],
  shippingMinor: 0, adjustmentMinor: 0, totalMinor: 235, destination: 'original_method', reason: 'Damaged',
}, { tax: { taxMinor: 0 } }]];
const soap = { id: 'l', name: 'Soap', quantity: 10, totalMinor: 990, taxMinor: 188 };
const withShipping = { ...base, lines: [soap], orderTotalMinor: 1678, refundableShippingMinor: 500 };

interface Row {
  id: string;
  props: Omit<RefundFormProps, 'onConfirm' | 'onCancel'>;
  connector?: TallyConnector;
  select: string[];
  shipping?: string;
  quote: Omit<RefundQuote, 'selectionKey'>;
  refusal: string;
  ready: string | unknown[][];
}

const r1: Row = {
  id: 'R1', props: refusedBasis, select: ['a'], quote: shirtQuote, refusal: invalidBasis,
  ready: [[{
    lines: [{ orderLineId: 'a', quantity: 1, restock: true }],
    shippingMinor: 0, adjustmentMinor: 0, totalMinor: 117, destination: 'cash', reason: 'Damaged',
  }, { tax: storeTax }]],
};
const cashRounding = 'This order has cash rounding, so it cannot be refunded to its own payment only.';
const shippingMax = `Shipping can be at most ${eur(500)}.`;
const nothing = 'Choose something to refund.';
// #2806 review: R2 and R3 quotes differ from local totals (235 and 400) so ready tests prove the payload carries the quote's total.
const rows: Row[] = [
  r1,
  {
    id: 'R2', select: ['a', 'a'], refusal: invalidBasis,
    props: {
      ...pair, remainderShareMinor: -1,
      unroundedBasis: { currency: 'EUR', lines: [{ orderLineId: 'a', grossMajor: '2.36' }] },
    },
    quote: {
      status: 'ready', totalMinor: 234,
      lines: [{ orderLineId: 'a', quantity: 2, netMinor: 234, taxMinor: 0, stockOnly: false }],
      tax: { taxMinor: 0 },
    },
    ready: [[{
      lines: [{ orderLineId: 'a', quantity: 2, restock: true }],
      shippingMinor: 0, adjustmentMinor: 0, totalMinor: 234, destination: 'original_method', reason: 'Damaged',
    }, { tax: { taxMinor: 0 } }]],
  },
  {
    id: 'R3', select: ['line-a'], connector: { lineTotalsShrinkOnReturn: true } as unknown as TallyConnector,
    props: {
      ...base, orderTotalMinor: 1200,
      lines: [{ id: 'line-a', name: 'Shirt', quantity: 3, totalMinor: 1000, taxMinor: 200 }],
    },
    quote: {
      status: 'ready', totalMinor: 399,
      lines: [{ orderLineId: 'line-a', quantity: 1, netMinor: 333, taxMinor: 66, stockOnly: false }],
      tax: { taxMinor: 66 },
    },
    refusal: "Update the store's plugin to refund part of Shirt.",
    ready: [[{
      lines: [{ orderLineId: 'line-a', quantity: 1, restock: true }],
      shippingMinor: 0, adjustmentMinor: 0, totalMinor: 399, destination: 'cash', reason: 'Damaged',
    }, { tax: { taxMinor: 66 } }]],
  },
  {
    id: 'R4', select: ['a'], refusal: cashRounding, ready: cashRounding,
    props: {
      ...base, orderTotalMinor: 100, cashRoundingMinor: -2, refundVersion: 2, originalMethod: onlyAvailable,
      lines: [{ id: 'a', name: 'Mug', quantity: 1, totalMinor: 102, taxMinor: 0 }],
    },
    quote: {
      status: 'ready', totalMinor: 100,
      lines: [{ orderLineId: 'a', quantity: 1, netMinor: 100, taxMinor: 0, stockOnly: false }],
      tax: { taxMinor: 0 },
    },
  },
  {
    id: 'R5', props: { ...pair, remainderShareMinor: 0.5 }, select: ['a', 'a'], quote: pairQuote,
    refusal: 'The remainder share must be a whole number of minor units.', ready: pairCalls,
  },
  {
    id: 'R6', props: withShipping, select: ['l'], shipping: '6', refusal: shippingMax, ready: shippingMax,
    quote: {
      status: 'ready', totalMinor: 718,
      lines: [{ orderLineId: 'l', quantity: 1, netMinor: 99, taxMinor: 19, stockOnly: false }],
    },
  },
  {
    id: 'R7', props: withShipping, select: [], refusal: nothing, ready: nothing,
    quote: { status: 'ready', totalMinor: 100, lines: [] },
  },
  {
    id: 'R8', select: ['l'], refusal: `You can refund at most ${eur(78)}.`,
    props: {
      ...base, lines: [soap], orderTotalMinor: 1178, refundedMinor: 1100,
      refunds: [{ lines: [{ orderLineId: 'l', quantity: 4 }] }],
    },
    quote: {
      status: 'ready', totalMinor: 117,
      lines: [{ orderLineId: 'l', quantity: 1, netMinor: 99, taxMinor: 18, stockOnly: false }],
      tax: { taxMinor: 18 },
    },
    ready: [[{
      lines: [{ orderLineId: 'l', quantity: 1, restock: true }],
      shippingMinor: 0, adjustmentMinor: 0, totalMinor: 117, destination: 'cash', reason: 'Damaged',
    }, { tax: { taxMinor: 18 } }]],
  },
  { ...r1, id: 'R9', ready: 'Enter a reason.' },
];

function setup(row: Row, state: 'ready' | 'stale' | 'absent' | 'loading') {
  const onConfirm = vi.fn();
  const onSelectionChange = vi.fn<(selection: RefundSelection) => void>();
  const props = { ...row.props, onConfirm, onCancel: vi.fn(), onSelectionChange };
  const tree = (quote?: RefundQuote) => {
    const form = <RefundForm {...props} {...(quote ? { quote } : {})} />;
    return row.connector ? <ConnectorProvider connector={row.connector}>{form}</ConnectorProvider> : form;
  };
  render(<PortalHost />);
  const { rerender } = render(tree());
  for (const id of row.select) fireEvent.click(within(screen.getByTestId(`refund-qty-${id}`)).getByText('+'));
  if (row.shipping) fireEvent.change(screen.getByTestId('refund-shipping'), { target: { value: row.shipping } });
  if (row.id !== 'R9') fireEvent.change(screen.getByTestId('refund-reason'), { target: { value: 'Damaged' } });
  const key = () => onSelectionChange.mock.lastCall![0].selectionKey;
  if (state === 'ready') rerender(tree({ selectionKey: key(), ...row.quote }));
  if (state === 'stale') rerender(tree({ selectionKey: 'stale', ...row.quote }));
  if (state === 'loading') rerender(tree({ selectionKey: key(), status: 'loading' }));
  return onConfirm;
}

for (const row of rows) {
  it(`Y-${row.id}-ready`, async () => {
    const onConfirm = setup(row, 'ready');
    const submit = screen.getByTestId('refund-submit') as HTMLButtonElement;
    if (typeof row.ready === 'string') {
      expect(screen.getByTestId('refund-invalid').textContent).toBe(row.ready);
      expect(submit.disabled).toBe(true);
      fireEvent.click(submit);
      expect(screen.queryByTestId('refund-confirm')).toBeNull();
      expect(onConfirm.mock.calls).toStrictEqual([]);
      return;
    }
    expect(screen.queryByTestId('refund-invalid')).toBeNull();
    if (row.id === 'R1' || row.id === 'R2' || row.id === 'R3') {
      expect(screen.getByTestId('refund-total').textContent).toBe(eur(row.quote.totalMinor as number));
    }
    fireEvent.click(submit);
    await act(async () => { fireEvent.click(screen.getByTestId('refund-confirm')); });
    expect(onConfirm.mock.calls).toStrictEqual(row.ready);
  });

  for (const state of ['stale', 'absent'] as const) {
    it(`Y-${row.id}-${state}`, () => {
      setup(row, state);
      if (row.id === 'R8' && state === 'stale') {
        expect(screen.queryByTestId('refund-invalid')).toBeNull();
        expect(screen.getByTestId('refund-estimate-label').textContent).toBe('Estimate');
      } else {
        expect(screen.getByTestId('refund-invalid').textContent).toBe(row.refusal);
      }
      expect((screen.getByTestId('refund-submit') as HTMLButtonElement).disabled).toBe(true);
    });
  }
}

it('L1 keeps the basis refusal with a matching loading quote', () => {
  setup(r1, 'loading');
  expect(screen.getByTestId('refund-invalid').textContent).toBe(invalidBasis);
  expect((screen.getByTestId('refund-submit') as HTMLButtonElement).disabled).toBe(true);
});
