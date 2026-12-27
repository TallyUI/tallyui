// RecountSheet (PLAN unit 32, ADR-093; v2 `reports/closures/recount-sheet.tsx`). A money path, so
// each row of the spec's combination table is one `it`, named with its id (RS1..RS23).
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Cashier, Correction, StoreClosure } from '@tallyui/core';
import { MoneyFormatProvider } from '@tallyui/core';
import type { RecountResult } from '@tallyui/pos';
import { PortalHost } from '@tallyui/primitives';
import { RecountSheet, type RecountSheetProps } from '../register/recount-sheet';
import { renderedClasses } from './fiber';

afterEach(cleanup);

const MANAGER: Cashier = { id: '1', name: 'Mo', permissions: ['manageClosures'] };
const CLERK: Cashier = { id: '2', name: 'Sam', permissions: ['refund'] };
const OPTIONAL = 'Manager approval (optional)';
const REQUIRED = 'Manager approval';

function closureOf(over: Partial<StoreClosure> = {}): StoreClosure {
  return {
    id: 'z-1', number: 1, registerId: 'r-1', sessionId: 's-1', reason: 'close',
    openedAt: '2026-12-01T08:00:00.000Z', closedAt: '2026-12-01T17:00:00.000Z', printCount: 0, unsyncedCount: 0,
    expected: { cash: 20000 }, counted: { cash: 19500 }, variance: { cash: -500 }, corrections: [], ...over,
  };
}

const lateSale: Correction = {
  id: 1, type: 'late_sale', created_at: '2026-12-01T18:00:00.000Z', actor: { id: '1', name: 'Mo' }, approver: null,
  reason: 'Late card sale', figures: { expected_delta: { stripe: 1200 } },
};

function show(props: Partial<RecountSheetProps> = {}) {
  const handlers = {
    onRecount: vi.fn<RecountSheetProps['onRecount']>(async () => ({ closure: closureOf({ id: 'z-1-after' }) })),
    onSaved: vi.fn<RecountSheetProps['onSaved']>(),
    onOpenChange: vi.fn<RecountSheetProps['onOpenChange']>(),
  };
  const view = render(
    <>
      <RecountSheet closure={closureOf()} currency="EUR" online cashier={MANAGER} {...handlers} {...props} />
      <PortalHost />
    </>,
  );
  // The default mocks; a test that passes its own handler keeps its own reference to it.
  return { ...handlers, view };
}

const field = (id: string) => screen.getByTestId(id) as HTMLInputElement;
const fill = (id: string, value: string) => fireEvent.change(field(id), { target: { value } });
const save = () => screen.getByTestId('recount-save');
const disabled = () => save().getAttribute('aria-disabled') === 'true' || (save() as HTMLButtonElement).disabled === true;
const heading = () => screen.queryByTestId('recount-approval-heading')?.textContent;
/** Every field valid for the default closure (cash only) and a reason. */
const fillValid = () => {
  fill('recount-tender-cash', '195');
  fill('recount-reason', 'Miscount');
};

describe('RecountSheet', () => {
  it('NK2: the recount reason label uses regular text at the base size', () => {
    show();
    const classes = renderedClasses(screen.getByTestId('recount-reason-label'));
    expect(classes).toEqual(expect.arrayContaining(['text-base', 'font-normal']));
    expect(classes).not.toContain('text-sm');
    expect(classes).not.toContain('font-medium');
  });

  it('RS1: a tender only a correction added gets a field; every field starts empty', () => {
    show({ closure: closureOf({ corrections: [lateSale] }) });
    expect(screen.getByTestId('recount-sheet')).toBeTruthy();
    expect(field('recount-tender-cash').value).toBe('');
    expect(field('recount-tender-stripe').value).toBe('');
    expect(screen.getByTestId('recount-tender-stripe-label').textContent).toBe('Stripe counted (€)');
    expect(disabled()).toBe(true);
  });

  it('RS2: JPY sends whole yen, the trimmed reason, and no approval for a manager', async () => {
    const { onRecount } = show({ currency: 'JPY' });
    fill('recount-tender-cash', '1000');
    fill('recount-reason', 'Miscount');
    expect(heading()).toBeUndefined();
    fireEvent.click(save());
    await waitFor(() => expect(onRecount).toHaveBeenCalledTimes(1));
    const [input] = onRecount.mock.calls[0];
    expect(input).toEqual({ counted: { cash: 1000 }, reason: 'Miscount' });
    expect('approval' in input).toBe(false);
  });

  it('RS3: EUR amounts go in minor units, a zero tender included, with the reason trimmed', async () => {
    const { onRecount } = show({ closure: closureOf({ expected: { cash: 10000, stripe: 500 } }) });
    fill('recount-tender-cash', '95.50');
    fill('recount-tender-stripe', '0');
    fill('recount-reason', '  Recount  ');
    fireEvent.click(save());
    await waitFor(() => expect(onRecount).toHaveBeenCalledTimes(1));
    expect(onRecount.mock.calls[0][0]).toEqual({ counted: { cash: 9550, stripe: 0 }, reason: 'Recount' });
  });

  it('RS4: an empty or unreadable tender keeps Record count disabled', () => {
    show({ closure: closureOf({ expected: { cash: 10000, stripe: 500 } }) });
    fill('recount-reason', 'Miscount');
    fill('recount-tender-cash', '95');
    expect(disabled()).toBe(true);
    fill('recount-tender-stripe', 'abc');
    expect(disabled()).toBe(true);
    fill('recount-tender-stripe', '5');
    expect(disabled()).toBe(false);
    fill('recount-tender-cash', '');
    expect(disabled()).toBe(true);
  });

  it('RS5: a blank, spaces-only or over-long reason keeps Record count disabled', () => {
    show();
    expect(field('recount-reason').getAttribute('maxlength')).toBeNull();
    fill('recount-tender-cash', '195');
    expect(disabled()).toBe(true);
    fill('recount-reason', '   ');
    expect(disabled()).toBe(true);
    expect(screen.queryByTestId('recount-reason-error')).toBeNull();
    const reason = '😀'.repeat(501);
    expect(reason.length).toBeGreaterThan(1000);
    fill('recount-reason', reason);
    expect(disabled()).toBe(true);
    expect(screen.getByTestId('recount-reason-error').textContent).toBe('Keep the reason to 500 characters');
    fill('recount-reason', '😀'.repeat(500));
    expect(screen.queryByTestId('recount-reason-error')).toBeNull();
    expect(disabled()).toBe(false);
  });

  it('RS6: notes and coins fill the cash field and are sent; typing cash clears the tiles', async () => {
    const { onRecount } = show();
    const toggle = screen.getByTestId('recount-denominations');
    expect(toggle.textContent).toBe('Count by notes and coins');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByTestId('recount-denomination-tiles')).toBeTruthy();
    fireEvent.click(screen.getByTestId('den-tile-1000'));
    fireEvent.click(screen.getByTestId('den-tile-1000'));
    fireEvent.click(screen.getByTestId('den-tile-50'));
    expect(field('recount-tender-cash').value).toBe('20.50');
    fill('recount-reason', 'Miscount');
    fireEvent.click(save());
    await waitFor(() => expect(onRecount).toHaveBeenCalledTimes(1));
    expect(onRecount.mock.calls[0][0].counted).toEqual({ cash: 2050 });
    fill('recount-tender-cash', '7');
    expect(field('recount-tender-cash').value).toBe('7');
    expect(screen.getByTestId('den-count-1000').textContent).toBe('0');
    expect(screen.getByTestId('den-count-50').textContent).toBe('0');
  });

  it('RS7: without a cashier, approval is optional, all or nothing, and the username is trimmed', async () => {
    const { onRecount } = show({ cashier: undefined });
    expect(heading()).toBe(OPTIONAL);
    expect(screen.getByTestId('recount-username').getAttribute('aria-label')).toBe('Username');
    fillValid();
    expect(disabled()).toBe(false);
    fireEvent.click(save());
    await waitFor(() => expect(onRecount).toHaveBeenCalledTimes(1));
    expect('approval' in onRecount.mock.calls[0][0]).toBe(false);
    cleanup();

    const second = show({ cashier: undefined });
    fillValid();
    fill('recount-username', '  mo  ');
    expect(disabled()).toBe(true);
    fill('recount-password', 'pw');
    expect(disabled()).toBe(false);
    fireEvent.click(save());
    await waitFor(() => expect(second.onRecount).toHaveBeenCalledTimes(1));
    expect(second.onRecount.mock.calls[0][0].approval).toEqual({ username: 'mo', password: 'pw' });
  });

  it('RS8: a cashier who may manage closures sees no approval fields and sends none', async () => {
    const { onRecount } = show({ cashier: MANAGER });
    expect(heading()).toBeUndefined();
    expect(screen.queryByTestId('recount-username')).toBeNull();
    expect(screen.queryByTestId('recount-password')).toBeNull();
    fillValid();
    fireEvent.click(save());
    await waitFor(() => expect(onRecount).toHaveBeenCalledTimes(1));
    expect('approval' in onRecount.mock.calls[0][0]).toBe(false);
  });

  it('RS9: a cashier who may not manage closures needs both credentials', () => {
    show({ cashier: CLERK });
    expect(heading()).toBe(REQUIRED);
    fillValid();
    expect(disabled()).toBe(true);
    fill('recount-username', 'mo');
    expect(disabled()).toBe(true);
    fill('recount-password', 'pw');
    expect(disabled()).toBe(false);
    fill('recount-username', '   ');
    expect(disabled()).toBe(true);
  });

  it('RS10: approval_required makes the fields required and keeps every typed value', async () => {
    const onRecount = vi.fn(async (): Promise<RecountResult> => ({ refused: 'approval_required' }));
    const { onOpenChange } = show({ cashier: MANAGER, onRecount });
    fillValid();
    fireEvent.click(save());
    await waitFor(() => expect(screen.getByTestId('recount-error').textContent)
      .toBe("This recount needs a manager's approval. Enter a manager's username and password."));
    expect(heading()).toBe(REQUIRED);
    expect(field('recount-tender-cash').value).toBe('195');
    expect(field('recount-reason').value).toBe('Miscount');
    expect(disabled()).toBe(true);
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it.each([
    ['approval_invalid', 'That username or password is not right.'],
    ['approval_forbidden', "That account can't approve recounts."],
    ['approval_locked', 'Too many wrong passwords. Approval for this account is locked for now; try again later.'],
    ['invalid', 'The store refused these amounts. Check each one and try again.'],
    ['not_found', 'This closure is no longer on the store.'],
  ] as const)('RS11: %s shows its own text and the sheet stays open', async (refused, text) => {
    const onRecount = vi.fn(async (): Promise<RecountResult> => ({ refused }));
    const { onOpenChange, onSaved } = show({ onRecount });
    fillValid();
    fireEvent.click(save());
    await waitFor(() => expect(screen.getByTestId('recount-error').textContent).toBe(text));
    expect(screen.getByTestId('recount-sheet')).toBeTruthy();
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(onSaved).not.toHaveBeenCalled();
    expect(field('recount-tender-cash').value).toBe('195');
  });

  it('RS12: a thrown send shows "Recount failed" and a second press sends again', async () => {
    const onRecount = vi.fn<RecountSheetProps['onRecount']>()
      .mockRejectedValueOnce(new Error('network'))
      .mockResolvedValueOnce({ closure: closureOf() });
    const { onOpenChange } = show({ onRecount });
    fillValid();
    fireEvent.click(save());
    await waitFor(() => expect(screen.getByTestId('recount-error').textContent).toBe('Recount failed. Try again.'));
    expect(field('recount-reason').value).toBe('Miscount');
    expect(disabled()).toBe(false);
    fireEvent.click(save());
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(onRecount).toHaveBeenCalledTimes(2);
    expect(screen.queryByTestId('recount-error')).toBeNull();
  });

  it('RS13: the sheet stays busy and undismissable until onSaved settles, then closes once', async () => {
    let finish!: () => void;
    const onSaved = vi.fn(() => new Promise<void>((resolve) => { finish = resolve; }));
    const returned = closureOf({ id: 'z-1-recounted' });
    const { onOpenChange } = show({ onSaved, onRecount: vi.fn(async () => ({ closure: returned })) });
    fillValid();
    fireEvent.click(save());
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(returned));
    expect(save().textContent).toBe('Recording…');
    expect(disabled()).toBe(true);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onOpenChange).not.toHaveBeenCalled();
    await act(async () => finish());
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledTimes(1));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('RS14: a failed refresh after a recorded recount keeps Record count disabled for good', async () => {
    const onSaved = vi.fn(async () => { throw new Error('refresh'); });
    const { onRecount, onOpenChange } = show({ onSaved });
    fillValid();
    fireEvent.click(save());
    await waitFor(() => expect(screen.getByTestId('recount-error').textContent)
      .toBe('Recount recorded. Refreshing the closure failed.'));
    expect(disabled()).toBe(true);
    fill('recount-reason', 'Miscount again');
    expect(disabled()).toBe(true);
    fireEvent.click(save());
    expect(onRecount).toHaveBeenCalledTimes(1);
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it('RS15: offline shows "Connect to recount" and disables a valid recount', () => {
    const { onRecount } = show({ online: false });
    fillValid();
    expect(screen.getByTestId('recount-offline').textContent).toBe('Connect to recount');
    expect(disabled()).toBe(true);
    fireEvent.click(save());
    expect(onRecount).not.toHaveBeenCalled();
  });

  it('RS16: a double tap sends one recount', async () => {
    const { onRecount, onOpenChange } = show();
    fillValid();
    act(() => {
      fireEvent.click(save());
      fireEvent.click(save());
    });
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(onRecount).toHaveBeenCalledTimes(1);
  });

  it('RS17: the password is never rendered as text', () => {
    const { view } = show({ cashier: CLERK });
    fill('recount-password', 'hunter2-secret');
    const password = screen.getByTestId('recount-password');
    expect(password.getAttribute('type')).toBe('password');
    expect(view.container.textContent).not.toContain('hunter2-secret');
    expect(document.body.textContent).not.toContain('hunter2-secret');
  });

  it('RS18: recording clears the password even if refreshing the closure fails', async () => {
    const onSaved = vi.fn(async () => { throw new Error('refresh'); });
    show({ cashier: undefined, onSaved });
    fillValid();
    fill('recount-username', 'mo');
    fill('recount-password', 'pw');
    await act(async () => { fireEvent.click(save()); });
    await waitFor(() => expect(screen.getByTestId('recount-error').textContent)
      .toBe('Recount recorded. Refreshing the closure failed.'));
    expect(field('recount-password').value).toBe('');
  });

  it.each(['something_new', 'toString'])('RS19: an unknown refusal %s shows the fallback sentence', async (refused) => {
    show({ onRecount: vi.fn(async () => ({ refused }) as unknown as RecountResult) });
    fillValid();
    await act(async () => { fireEvent.click(save()); });
    await waitFor(() => expect(screen.getByTestId('recount-error').textContent)
      .toBe('The store refused this recount. Try again.'));
  });

  it('RS20: a clerk sends the recount once with the trimmed approval username', async () => {
    const { onRecount } = show({ cashier: CLERK });
    fillValid();
    fill('recount-username', '  mo  ');
    fill('recount-password', 'pw');
    await act(async () => { fireEvent.click(save()); });
    await waitFor(() => expect(onRecount).toHaveBeenCalledTimes(1));
    expect(onRecount.mock.calls[0][0]).toEqual({
      counted: { cash: 19500 }, reason: 'Miscount', approval: { username: 'mo', password: 'pw' },
    });
  });

  it('RS21: KWD sends all three decimal places in minor units', async () => {
    const { onRecount } = show({ currency: 'KWD' });
    fill('recount-tender-cash', '1.234');
    fill('recount-reason', 'Miscount');
    await act(async () => { fireEvent.click(save()); });
    await waitFor(() => expect(onRecount).toHaveBeenCalledWith({ counted: { cash: 1234 }, reason: 'Miscount' }));
  });

  it('RS22: a comma-decimal store sends the amount in minor units', async () => {
    const onRecount = vi.fn<RecountSheetProps['onRecount']>(async () => ({ closure: closureOf() }));
    render(
      <MoneyFormatProvider format={{ decimalSeparator: ',', thousandSeparator: '.' }}>
        <RecountSheet closure={closureOf()} currency="EUR" online cashier={MANAGER}
          onRecount={onRecount} onSaved={vi.fn()} onOpenChange={vi.fn()} />
        <PortalHost />
      </MoneyFormatProvider>,
    );
    fill('recount-tender-cash', '195,5');
    fill('recount-reason', 'Miscount');
    await act(async () => { fireEvent.click(save()); });
    await waitFor(() => expect(onRecount).toHaveBeenCalledWith({ counted: { cash: 19550 }, reason: 'Miscount' }));
  });

  it('RS23: the reason field has an explicit accessibility label', () => {
    show();
    expect(field('recount-reason').getAttribute('aria-label')).toBe('Reason for recount');
  });
});

it.each([
  ['other', "This report is in another store's currency, so it cannot be recounted here."],
  ['unknown', "This report's currency is not known, so it cannot be recounted here."],
] as const)('R7 a report with currency mismatch %s: the reason is shown and nothing is sent', (currencyMismatch, reason) => {
  const { onRecount } = show({ closure: closureOf({ currencyMismatch, expected: undefined, counted: undefined, variance: undefined }) });
  expect(screen.getByTestId('recount-currency').textContent).toBe(reason);
  fillValid();
  expect(disabled()).toBe(true);
  fireEvent.click(save());
  expect(onRecount).not.toHaveBeenCalled();
});

it('R7 a report without a mismatch shows no currency reason and records', async () => {
  const { onRecount } = show();
  expect(screen.queryByTestId('recount-currency')).toBeNull();
  fillValid();
  fireEvent.click(save());
  await waitFor(() => expect(onRecount).toHaveBeenCalledTimes(1));
});
