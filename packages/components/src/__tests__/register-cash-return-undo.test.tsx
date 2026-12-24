import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { cashReturnId, recordMovement } from '@tallyui/pos';
import { RegisterPanel } from '../register/register-panel';
import { createRegisterDb, RegisterHarness, seedMovement, seedSession, type RegisterDb } from './register-harness';

let db: RegisterDb;
afterEach(async () => {
  cleanup();
  await db.remove();
});

it.each(['dialog', 'side'] as const)('E2 %s only offers Undo for the ordinary paid-out', async (presentation) => {
  db = await createRegisterDb();
  const { id: sessionId } = await seedSession(db);
  const ordinary = await seedMovement(db, sessionId, 'paid_out', 400, 'Milk');
  const linked = await recordMovement(db.register_sessions, db.cash_movements, db.closures, {
    sessionId, id: cashReturnId('leg-1', 1), type: 'paid_out', amountMinor: 400, reason: 'Cancelled', actor: '7',
  });
  render(
    <RegisterHarness db={db}>
      {(register) => (
        <RegisterPanel register={register} currency="EUR" registerName="Front" open onOpenChange={() => {}} presentation={presentation} />
      )}
    </RegisterHarness>,
  );
  fireEvent.click(await screen.findByTestId(presentation === 'side' ? 'register-panel-expected' : 'register-panel-movements'));
  expect(await screen.findByTestId(`movement-row-${linked.id}`)).toBeTruthy();
  expect(screen.queryByTestId(`movement-void-${linked.id}`)).toBeNull();
  expect(screen.getByTestId(`movement-void-${ordinary.id}`)).toBeTruthy();
});
