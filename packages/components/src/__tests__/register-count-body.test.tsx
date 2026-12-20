import * as React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { PosOrderPayment } from '@tallyui/pos';
import { RegisterCount, type RegisterCountProps } from '../register/register-count';
import { Input } from '../ui/input';
import { findFiber, renderedProp } from './fiber';
import { createRegisterDb, RegisterHarness, seedSession, type RegisterDb } from './register-harness';

// react-native-web atomizes className into hashed classes, so copy it to a data attribute.
vi.mock('react-native', async (importOriginal) => {
  const rn = await importOriginal<typeof import('react-native')>();
  const withClass = (Base: React.ElementType) =>
    React.forwardRef((props: { className?: string }, ref) => <Base ref={ref} {...props} dataSet={{ class: props.className }} />);
  return { ...rn, View: withClass(rn.View) };
});

let db: RegisterDb;
beforeEach(async () => {
  db = await createRegisterDb();
});
afterEach(async () => {
  vi.useRealTimers();
  cleanup();
  await db.remove();
});

/** A hand-built captured sale, stamped to `sessionId`: only what `deriveExpected` reads. */
function sale(id: string, sessionId: string, payments: Omit<PosOrderPayment, 'id'>[]) {
  const total = payments.reduce((sum, payment) => sum + payment.amountMinor, 0);
  return db.pos_orders.insert({
    id, commandId: `command-${id}`, createdAt: '2026-09-20T10:00:00.000Z', updatedAt: '2026-09-20T10:00:00.000Z',
    currency: 'EUR', pricesIncludeTax: false, lines: [], subtotalMinor: total, discountMinor: 0, taxMinor: 0,
    totalMinor: total, customer: null, syncStatus: 'pending', sessionId, cashierRef: '7',
    taxRounding: { granularity: 'per_order', mode: 'half_away_from_zero' },
    payments: payments.map((payment, i) => ({ ...payment, id: `${id}-payment-${i}` })),
  });
}

async function renderCounting(
  overrides?: Parameters<typeof RegisterHarness>[0]['overrides'],
  approve?: Parameters<typeof RegisterCount>[0]['approve'],
  extra?: Partial<RegisterCountProps>,
) {
  const session = await seedSession(db, 10000);
  const row = await db.register_sessions.findOne(session.id).exec();
  await row?.incrementalPatch({ status: 'counting' });
  render(
    <RegisterHarness db={db} overrides={overrides}>
      {(register) => <RegisterCount register={register} currency="EUR" approve={approve} {...extra} />}
    </RegisterHarness>,
  );
  await waitFor(() => expect(screen.getByTestId('register-count')).toBeTruthy());
  return session;
}

it('the count body is spaced as v2: gap-4 px-4 py-5', async () => {
  await renderCounting();
  const classes = (renderedProp(screen.getByTestId('count-scroll'), 'contentContainerClassName') as string).split(' ');
  expect(classes).toEqual(expect.arrayContaining(['gap-4', 'px-4', 'py-5']));
  expect(classes).not.toContain('gap-3');
  expect(classes).not.toContain('p-4');
});

it('the entry region is gap-4', async () => {
  await renderCounting();
  const classes = screen.getByTestId('count-entry').getAttribute('data-class')!.split(' ');
  expect(classes).toContain('gap-4');
  expect(classes).not.toContain('gap-3');
});

it('the note field is 64 px (h-16) under its label, grouped gap-2', async () => {
  await renderCounting();
  const note = screen.getByTestId('count-note');
  const className = findFiber(note, (fiber) => fiber.type === Input)?.memoizedProps?.className;
  expect((className as string).split(' ')).toContain('h-16');
  const field = screen.getByTestId('count-note-field');
  expect(field.getAttribute('data-class')!.split(' ')).toContain('gap-2');
  expect(field.contains(screen.getByTestId('count-note-label'))).toBe(true);
  expect(field.contains(note)).toBe(true);
});

it('a hairline sits above Count by notes and coins', async () => {
  await renderCounting();
  const fold = screen.getByTestId('count-denominations-fold');
  expect(fold.getAttribute('data-class')!.split(' ')).toEqual(expect.arrayContaining(['border-t', 'border-border']));
  expect(fold.contains(screen.getByTestId('count-denominations'))).toBe(true);
});

it('a hairline sits above Other tenders', async () => {
  const session = await renderCounting();
  await sale('order-1', session.id, [{ method: 'external', amountMinor: 2200 }]);
  const fold = await screen.findByTestId('count-other-tenders-fold');
  expect(fold.getAttribute('data-class')!.split(' ')).toEqual(expect.arrayContaining(['border-t', 'border-border']));
  expect(fold.contains(screen.getByTestId('count-other-tenders'))).toBe(true);
});

it('no Other tenders, no fold hairline', async () => {
  const session = await renderCounting();
  await sale('order-1', session.id, [{ method: 'cash', amountMinor: 500 }]);
  fireEvent.change(screen.getByTestId('count-amount'), { target: { value: '1.00' } });
  await waitFor(() => expect(screen.getByTestId('count-expected').textContent).toBe('€105.00'));
  expect(screen.queryByTestId('count-other-tenders-fold')).toBeNull();
});
