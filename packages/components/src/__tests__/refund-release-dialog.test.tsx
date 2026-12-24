import { StrictMode, type ReactNode } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ScrollView } from 'react-native';
import { afterEach, expect, expectTypeOf, it, vi } from 'vitest';
import type { releaseRefund, RefundReleaseRefusal } from '@tallyui/pos';
import { PortalHost } from '@tallyui/primitives';
import { RefundNeedsAdminNotice, type RefundNeedsAdminNoticeProps } from '../order/refund-needs-admin-notice';
import { findFiber } from './fiber';

type Release = NonNullable<RefundNeedsAdminNoticeProps['release']>;
type Approve = NonNullable<Release['approve']>;
type Approval = Awaited<ReturnType<Approve>>;

const dialog = 'refund-release-dialog';
const manager = { approvedBy: '7', approvedByName: 'Mia' };

afterEach(() => {
  expect(document.body.textContent).not.toMatch(/fail/i);
  cleanup();
});

/** An answer the test gives when it wants to. */
function later<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

function show(over: Partial<Release> = {}, wrap: (notice: ReactNode) => ReactNode = (notice) => notice) {
  const approve = vi.fn<Approve>().mockResolvedValue(manager);
  const onRelease = vi.fn<Release['onRelease']>().mockResolvedValue({ released: true });
  const props: Release = { refundId: 'refund-1', amount: '€10.00', orderReference: '1042', onRelease, approve, ...over };
  const tree = (changed: Partial<Release> = {}) => wrap(<>
    <RefundNeedsAdminNotice reason="session_closed" release={{ ...props, ...changed }} />
    <PortalHost />
  </>);
  const view = render(tree());
  return { approve, onRelease, unmount: view.unmount, change: (changed: Partial<Release>) => view.rerender(tree(changed)) };
}

const press = async (id: string) => { await act(async () => { fireEvent.click(screen.getByTestId(id)); }); };
const open = () => press('refund-needs-admin-release');
const type = (text: string) => { fireEvent.change(screen.getByTestId(`${dialog}-reason`), { target: { value: text } }); };
const confirm = () => press(`${dialog}-confirm`);
const isOpen = () => screen.queryByTestId(dialog) !== null;
const isDisabled = (id: string) => screen.getByTestId(id).getAttribute('aria-disabled') === 'true' || (screen.getByTestId(id) as HTMLButtonElement).disabled === true;
const alertText = () => screen.getByRole('alert').textContent;

it('shows the refund, the warning, the labelled reason and the two buttons', async () => {
  show();
  expect(isOpen()).toBe(false);
  await open();
  const text = screen.getByTestId(dialog).textContent;
  expect(text).toContain('Release this refund?');
  expect(text).toContain('The till could not check the refund of €10.00 for order 1042. Look it up with the payment provider and in the store admin. If it is still open in the store admin, close it there first.');
  expect(text).toContain("If the provider paid it, don't release it: the customer could be paid twice.");
  expect(screen.getByLabelText('What did you find?')).toBe(screen.getByTestId(`${dialog}-reason`));
  expect(screen.getByTestId(`${dialog}-cancel`).textContent).toBe('Cancel');
  expect(screen.getByTestId(`${dialog}-confirm`).textContent).toBe('Release this refund');
  expect(screen.queryByTestId(`${dialog}-error`)).toBeNull();
});

it('scrolls the text and the field, and keeps the alert and the buttons outside the scroll', async () => {
  show({ approve: async () => null });
  await open();
  type('Not paid.');
  await confirm();
  const body = screen.getByTestId(`${dialog}-body`);
  expect(findFiber(body, (fiber) => fiber.type === ScrollView)).toBeDefined();
  expect(body.contains(screen.getByTestId(`${dialog}-reason`))).toBe(true);
  for (const part of ['error', 'cancel', 'confirm']) expect(body.contains(screen.getByTestId(`${dialog}-${part}`))).toBe(false);
});

it.each(['', '   ', '\n\t '])('D4: an empty reason %j can not be confirmed', async (reason) => {
  const { approve, onRelease } = show();
  await open();
  type(reason);
  expect(isDisabled(`${dialog}-confirm`)).toBe(true);
  await confirm();
  expect(approve).not.toHaveBeenCalled();
  expect(onRelease).not.toHaveBeenCalled();
  expect(isOpen()).toBe(true);
});

it('D5: an approved release passes on the trimmed reason and the manager once, and closes the dialog', async () => {
  const { approve, onRelease } = show();
  await open();
  type('  Not paid at the provider. \n');
  expect(isDisabled(`${dialog}-confirm`)).toBe(false);
  await confirm();
  expect(approve).toHaveBeenCalledTimes(1);
  expect(onRelease.mock.calls).toStrictEqual([[{ reason: 'Not paid at the provider.', approvedBy: '7', approvedByName: 'Mia' }]]);
  expect(isOpen()).toBe(false);
  // Opened again, it starts empty.
  await open();
  expect((screen.getByTestId(`${dialog}-reason`) as HTMLTextAreaElement).value).toBe('');
});

it('D5: a manager without a name is passed on without that key, also in StrictMode', async () => {
  const { onRelease } = show({ approve: async () => ({ approvedBy: '7' }) }, (notice) => <StrictMode>{notice}</StrictMode>);
  await open();
  type('Not paid.');
  await confirm();
  expect(onRelease.mock.calls).toStrictEqual([[{ reason: 'Not paid.', approvedBy: '7' }]]);
  expect(isOpen()).toBe(false);
});

it('D6: nobody approved: a sentence, no release, and confirm works again', async () => {
  const { approve, onRelease } = show();
  approve.mockResolvedValueOnce(null);
  await open();
  type('Not paid.');
  await confirm();
  expect(alertText()).toBe('A manager did not approve this. The refund was not released.');
  expect(onRelease).not.toHaveBeenCalled();
  expect(isOpen()).toBe(true);
  await confirm();
  expect(approve).toHaveBeenCalledTimes(2);
  expect(onRelease).toHaveBeenCalledTimes(1);
  expect(isOpen()).toBe(false);
});

it.each([
  ['rejects', () => Promise.reject(new Error('No connection.')), 'No connection.'],
  ['throws at once', () => { throw new Error('No PIN pad.'); }, 'No PIN pad.'],
  ['throws without a text', () => Promise.reject(new Error('')), 'Something went wrong'],
] as [string, Approve, string][])('D7: an approval that %s shows its text and releases nothing', async (_, approve, text) => {
  const { onRelease } = show({ approve });
  await open();
  type('Not paid.');
  await confirm();
  expect(alertText()).toContain(text);
  expect(onRelease).not.toHaveBeenCalled();
  expect(isOpen()).toBe(true);
  expect(isDisabled(`${dialog}-confirm`)).toBe(false);
});

const REFUSALS: Record<RefundReleaseRefusal, string> = {
  empty_reason: 'Type what you found first.',
  sending: 'This refund is being checked right now. Try again in a moment.',
  not_pending: 'This refund is no longer waiting for an answer. Nothing was released.',
  not_recorded: 'The release could not be recorded, so the refund was not released.',
  not_saved: 'The release could not be saved. The refund is still held. Try again.',
};
it.each(Object.entries(REFUSALS) as [RefundReleaseRefusal, string][])('D8: the refusal %s has its own sentence and keeps the dialog open', async (reason, sentence) => {
  const { onRelease } = show();
  onRelease.mockResolvedValueOnce({ released: false, reason });
  await open();
  type('Not paid.');
  await confirm();
  expect(alertText()).toBe(sentence);
  expect(isOpen()).toBe(true);
  // The next attempt clears it, and may succeed.
  await confirm();
  expect(onRelease).toHaveBeenCalledTimes(2);
  expect(isOpen()).toBe(false);
});

it('D8: a release that throws shows its text and keeps the dialog open', async () => {
  const { onRelease } = show();
  onRelease.mockRejectedValueOnce(new Error('The database is closed.'));
  await open();
  type('Not paid.');
  await confirm();
  expect(alertText()).toBe('The database is closed.');
  expect(isOpen()).toBe(true);
  expect(isDisabled(`${dialog}-confirm`)).toBe(false);
});

it('D9: pressed twice while busy asks once and releases once', async () => {
  const asked = later<Approval>();
  const answered = later<{ released: true }>();
  const { approve, onRelease } = show();
  approve.mockReturnValue(asked.promise);
  onRelease.mockReturnValue(answered.promise);
  await open();
  type('Not paid.');
  // Both presses land before the dialog draws itself busy.
  await act(async () => {
    const button = screen.getByTestId(`${dialog}-confirm`);
    fireEvent.click(button);
    fireEvent.click(button);
  });
  expect(isDisabled(`${dialog}-confirm`)).toBe(true);
  await confirm();
  expect(approve).toHaveBeenCalledTimes(1);
  await act(async () => { asked.resolve(manager); });
  await confirm();
  expect(approve).toHaveBeenCalledTimes(1);
  expect(onRelease).toHaveBeenCalledTimes(1);
  await act(async () => { answered.resolve({ released: true }); });
  expect(isOpen()).toBe(false);
});

it('D10: cancelled while the manager is asked, it releases nothing', async () => {
  const asked = later<Approval>();
  const { approve, onRelease } = show();
  approve.mockReturnValue(asked.promise);
  await open();
  type('Not paid.');
  await confirm();
  await press(`${dialog}-cancel`);
  expect(isOpen()).toBe(false);
  await act(async () => { asked.resolve(manager); });
  expect(onRelease).not.toHaveBeenCalled();
});

it('D10: cancelled and opened again, the old approval releases nothing and the new one releases once', async () => {
  const first = later<Approval>();
  const second = later<Approval>();
  const { approve, onRelease } = show();
  approve.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
  await open();
  type('First.');
  await confirm();
  await press(`${dialog}-cancel`);
  await open();
  type('Second.');
  await confirm();
  await act(async () => { first.resolve({ approvedBy: '1' }); });
  expect(onRelease).not.toHaveBeenCalled();
  expect(isOpen()).toBe(true);
  await act(async () => { second.resolve({ approvedBy: '2' }); });
  expect(onRelease.mock.calls).toStrictEqual([[{ reason: 'Second.', approvedBy: '2' }]]);
});

it('D10: unmounted while the manager is asked, it releases nothing', async () => {
  const asked = later<Approval>();
  const { approve, onRelease, unmount } = show();
  approve.mockReturnValue(asked.promise);
  await open();
  type('Not paid.');
  await confirm();
  unmount();
  await act(async () => { asked.resolve(manager); });
  expect(onRelease).not.toHaveBeenCalled();
});

const CHANGES: [string, Partial<Release>][] = [
  ['refundId', { refundId: 'refund-2' }], ['amount', { amount: '€9.00' }], ['orderReference', { orderReference: '1043' }],
];
it.each(CHANGES)('D10: a changed %s while the manager is asked releases nothing, also when the dialog is opened again', async (_, changed) => {
  const asked = later<Approval>();
  const { approve, onRelease, change } = show();
  approve.mockReturnValueOnce(asked.promise);
  await open();
  type('Not paid.');
  await confirm();
  change(changed);
  await open();
  await act(async () => { asked.resolve(manager); });
  expect(onRelease).not.toHaveBeenCalled();
  expect(isOpen()).toBe(true);
});

it('D11: the reason can not be edited while busy, and can be afterwards', async () => {
  const asked = later<Approval>();
  const { approve } = show();
  approve.mockReturnValue(asked.promise);
  await open();
  type('Not paid.');
  const field = () => screen.getByTestId(`${dialog}-reason`) as HTMLTextAreaElement;
  expect(field().readOnly).toBe(false);
  await confirm();
  expect(field().readOnly).toBe(true);
  await act(async () => { asked.resolve(null); });
  expect(field().readOnly).toBe(false);
  expect(field().value).toBe('Not paid.');
});

it.each(CHANGES)('D12: a changed %s closes the open dialog, and it stays closed when the old one comes back', async (_, changed) => {
  const { change } = show();
  await open();
  type('Not paid.');
  change({});
  expect(isOpen()).toBe(true);
  change(changed);
  expect(isOpen()).toBe(false);
  change({});
  expect(isOpen()).toBe(false);
});

it("takes releaseRefund's answer as onRelease's", () => {
  expectTypeOf<Awaited<ReturnType<typeof releaseRefund>>>().toExtend<Awaited<ReturnType<Release['onRelease']>>>();
});
