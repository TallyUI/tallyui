import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it } from 'vitest';
import type { ApprovalNeeded } from '@tallyui/pos';
import { I18nProvider } from '../i18n';
import { RegisterPanel, type RegisterPanelProps } from '../register/register-panel';
import { Text } from '../ui/text';
import { createRegisterDb, RegisterHarness, seedMovement, seedSession, type RegisterDb } from './register-harness';

let db: RegisterDb;
beforeEach(async () => {
  db = await createRegisterDb();
});
afterEach(async () => {
  cleanup();
  await db.remove();
});

const notice = <Text testID="host-notice">Update refused</Text>;

function panel(props: Partial<RegisterPanelProps> = {}, approvalNeeded: ApprovalNeeded | null = null) {
  return (
    <I18nProvider locale="en">
      <RegisterHarness db={db}>
        {(register) => <RegisterPanel register={{ ...register, approvalNeeded }} currency="EUR" open onOpenChange={() => {}} {...props} />}
      </RegisterHarness>
    </I18nProvider>
  );
}

it.each(['dialog', 'side'] as const)('renders the host notice in the %s panel body', async (presentation) => {
  await seedSession(db);
  render(panel({ presentation, notices: notice }));
  const body = within(await screen.findByTestId('register-panel-body'));
  expect(within(body.getByTestId('register-panel-notices')).getByTestId('host-notice').textContent).toBe('Update refused');
});

it('places notices before the reapproval card', async () => {
  const session = await seedSession(db);
  render(panel({ notices: notice }, {
    closureId: 'closure-1', sessionId: session.id, variance: { cash: -700 },
    code: 'register_approval_invalid', reason: 'expired', liveAtStore: true,
  }));
  const body = within(await screen.findByTestId('register-panel-body'));
  const position = body.getByTestId('register-panel-notices').compareDocumentPosition(body.getByTestId('register-panel-reapproval'));
  expect(position & Node.DOCUMENT_POSITION_FOLLOWING).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
});

it('places notices above the side hero', async () => {
  await seedSession(db);
  render(panel({ presentation: 'side', notices: notice }));
  const body = within(await screen.findByTestId('register-panel-body'));
  const position = body.getByTestId('register-panel-notices').compareDocumentPosition(await body.findByTestId('register-panel-hero'));
  expect(position & Node.DOCUMENT_POSITION_FOLLOWING).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
});

it('omits the notices container for notices that draw nothing', async () => {
  await seedSession(db);
  const { rerender } = render(panel());
  await screen.findByTestId('register-panel');
  expect(screen.queryByTestId('register-panel-notices')).toBeNull();
  for (const notices of [null, false, '', 0, [], <></>]) {
    rerender(panel({ notices }));
    expect(screen.getByTestId('register-panel')).toBeTruthy();
    expect(screen.queryByTestId('register-panel-notices')).toBeNull();
  }
});

it.each([[], <></>].map(notices => ({ notices })))('(RP1) hides the panel without a session or closure for $notices', async ({ notices }) => {
  const { rerender } = render(panel({ notices: notice }));
  await screen.findByTestId('register-panel');
  rerender(panel({ notices }));
  await waitFor(() => expect(screen.queryByTestId('register-panel')).toBeNull());
});

it('(RP2) keeps the side hero when notices disappear and return', async () => {
  await seedSession(db);
  const { rerender } = render(panel({ presentation: 'side', notices: notice }));
  const hero = await screen.findByTestId('register-panel-hero');
  expect(screen.getByTestId('register-panel-notices')).toBeTruthy();
  rerender(panel({ presentation: 'side', notices: [] }));
  expect(screen.queryByTestId('register-panel-notices')).toBeNull();
  expect(screen.getByTestId('register-panel-hero')).toBe(hero);
  rerender(panel({ presentation: 'side', notices: notice }));
  expect(screen.getByTestId('register-panel-notices')).toBeTruthy();
  expect(screen.getByTestId('register-panel-hero')).toBe(hero);
});

it('shows the panel without a session or closure only when there are notices', async () => {
  const { rerender } = render(panel({ notices: notice }));
  expect(within(await screen.findByTestId('register-panel')).getByTestId('host-notice')).toBeTruthy();
  rerender(panel());
  await waitFor(() => expect(screen.queryByTestId('register-panel')).toBeNull());
});

it('hides notices in the inline movement step and restores them on Back', async () => {
  await seedSession(db);
  render(panel({ movementInline: true, notices: notice }));
  const paidIn = await screen.findByTestId('register-panel-paid-in') as HTMLButtonElement;
  await waitFor(() => expect(paidIn.disabled).toBe(false));
  expect(screen.getByTestId('register-panel-notices')).toBeTruthy();
  fireEvent.click(paidIn);
  expect(screen.queryByTestId('register-panel-notices')).toBeNull();
  fireEvent.click(screen.getByTestId('movement-back'));
  expect(within(screen.getByTestId('register-panel-notices')).getByTestId('host-notice')).toBeTruthy();
});

it('marks only the refused movement and keeps its Undo button', async () => {
  const session = await seedSession(db);
  const first = await seedMovement(db, session.id, 'paid_out', 700, 'Milk');
  const second = await seedMovement(db, session.id, 'paid_in', 500);
  render(panel({ refusedMovementIds: new Set([first.id]) }));
  fireEvent.click(await screen.findByTestId('register-panel-movements'));
  const text = await screen.findByTestId(`movement-row-${first.id}`);
  const mark = screen.getByTestId(`movement-refused-${first.id}`);
  expect(mark.parentElement).toBe(text.parentElement);
  expect(mark.textContent).toBe('Refused');
  expect(screen.getByTestId(`movement-void-${first.id}`).parentElement).toBe(text.parentElement);
  expect(screen.getByTestId(`movement-row-${second.id}`)).toBeTruthy();
  expect(screen.queryByTestId(`movement-refused-${second.id}`)).toBeNull();
});

it('marks no movement when refusedMovementIds is omitted', async () => {
  const session = await seedSession(db);
  const movement = await seedMovement(db, session.id, 'paid_out', 700, 'Milk');
  render(panel());
  fireEvent.click(await screen.findByTestId('register-panel-movements'));
  await screen.findByTestId(`movement-row-${movement.id}`);
  expect(screen.queryAllByTestId(/^movement-refused-/)).toHaveLength(0);
});
