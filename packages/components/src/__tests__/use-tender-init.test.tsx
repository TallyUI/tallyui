import { useEffect } from 'react';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { initialTenderState } from '@tallyui/pos';
import { useTender } from '../sale/use-tender';
import { blue, SaleHarness, sale, traits } from './sale-harness';

afterEach(() => cleanup());

let tender: ReturnType<typeof useTender>;
/** What the pane pre-types for when the stage opens; `undefined` mounts no pane. */
let paneLegs: string | undefined;

/** Stands in for the pane: its first effect runs before the one in `useTender`, which belongs to the parent. */
function PreTypes({ legsKey, dispatch }: { legsKey: string; dispatch: typeof tender.dispatch }) {
  useEffect(() => {
    dispatch({ type: 'tender-recorded', rowsSinceFrom: [], balanceMinor: 1, legsKey });
  }, [legsKey, dispatch]);
  return null;
}

function Host() {
  tender = useTender(sale);
  return sale.stage.kind === 'tender' && paneLegs !== undefined ? <PreTypes legsKey={paneLegs} dispatch={tender.dispatch} /> : null;
}

function mount() {
  render(<SaleHarness>{() => <Host />}</SaleHarness>);
  act(() => sale.add(blue, traits));
}

function open(legsKey?: string) {
  paneLegs = legsKey;
  act(() => sale.startTender('cash'));
  // The balance and method come from init, not from the pane's 1.
  expect(sale.order.balanceDueMinor).toBeGreaterThan(1);
  expect(tender.state).toMatchObject({ view: 'amount', methodId: 'cash', entryMinor: sale.order.balanceDueMinor, entryDirty: false });
}

function leave() {
  act(() => sale.cancelTender());
  expect(sale.stage.kind).toBe('cart');
}

it('I1: opening the stage keeps that the pane pre-typed for a sale without payments', () => {
  mount();
  open('');
  expect(tender.state.preTypedLegs).toBe('');
});

it('I2: opening the stage keeps the payments the pane pre-typed for', () => {
  mount();
  open('p1:captured');
  expect(tender.state.preTypedLegs).toBe('p1:captured');
});

it('I3: opening the stage without a pane adds no key, also the second time', () => {
  mount();
  open();
  expect('preTypedLegs' in tender.state).toBe(false);
  leave();
  open();
  expect('preTypedLegs' in tender.state).toBe(false);
});

it('I4: leaving the stage drops the payments the pane pre-typed for', () => {
  for (const legsKey of ['', 'p1:captured']) {
    mount();
    open(legsKey);
    leave();
    expect(tender.state).toBe(initialTenderState);
    open();
    expect('preTypedLegs' in tender.state).toBe(false);
    cleanup();
  }
});
