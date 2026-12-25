import * as React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { formatMoney } from '@tallyui/core';
import { PortalHost } from '@tallyui/primitives';
import { switchWarnings, type HandoverSlipData, type SwitchKind } from '@tallyui/pos';
import { HandoverSlip } from '../register/handover-slip';
import { SwitchConfirm, type SwitchConfirmProps } from '../register/switch-confirm';
import { Text } from '../ui/text';
import { ownClassName, renderedProp } from './fiber';

// react-native-web atomizes className into hashed classes, so copy it to a data attribute.
vi.mock('react-native', async (importOriginal) => {
  const rn = await importOriginal<typeof import('react-native')>();
  const withClass = (Base: React.ElementType) =>
    React.forwardRef((props: { className?: string }, ref) => <Base ref={ref} {...props} dataSet={{ class: props.className }} />);
  return { ...rn, Pressable: withClass(rn.Pressable) };
});

afterEach(cleanup);

const counts = (pending: number) => ({ pending, rejected: 0, stuck: 0 });
const warn = (kind: SwitchKind, sales = 0, extra: { tillUpdates?: number; parkedSales?: number; paidMinor?: number; open?: boolean } = {}) =>
  switchWarnings({
    kind, outbox: { sales: counts(sales), tillUpdates: counts(extra.tillUpdates ?? 0) },
    parkedSales: extra.parkedSales ?? 0, paidMinor: extra.paidMinor ?? 0, sessionStatus: extra.open ? 'open' : null,
  });
const show = (props: Partial<SwitchConfirmProps> & Pick<SwitchConfirmProps, 'kind' | 'warnings'>) => {
  const handlers = { onConfirm: vi.fn(), onCancel: vi.fn() };
  // Dialog renders through a Portal, which needs a host in the tree (register-harness.tsx).
  render(<><SwitchConfirm targetName="Sam" registerName="Till 1" {...handlers} {...props} /><PortalHost /></>);
  return handlers;
};
const text = (id: string) => screen.getByTestId(id).textContent;

it.each([
  ['cashier', 'Hand the till to Sam?', 'Hand over to Sam', 'Hand over to Sam anyway'],
  ['register', 'Switch to Sam?', 'Switch to Sam', 'Switch to Sam anyway'],
  ['signOut', 'Sign out?', 'Sign out', 'Sign out anyway'],
] as const)('%s: the title, and the confirm wording with and without unsent sales', (kind, title, confirm, withUnsent) => {
  show({ kind, warnings: warn(kind) });
  expect(text('switch-confirm-title')).toBe(title);
  expect(text('switch-confirm-confirm')).toBe(confirm);
  expect(screen.queryByTestId('switch-confirm-warnings')).toBeNull();
  cleanup();
  show({ kind, warnings: warn(kind, 2) });
  expect(text('switch-confirm-confirm')).toBe(withUnsent);
  expect(text('switch-warning-unsentSales')).toBe('2 unsent sales');
});

it('one unsent sale is enough for "anyway", and its line is singular', () => {
  show({ kind: 'cashier', warnings: warn('cashier', 1) });
  expect(text('switch-confirm-confirm')).toBe('Hand over to Sam anyway');
  expect(text('switch-warning-unsentSales')).toBe('1 unsent sale');
});

it('cashier and register descriptions name the drawer left open', () => {
  show({ kind: 'cashier', warnings: warn('cashier') });
  expect(text('switch-confirm-description')).toBe('The drawer stays open on Till 1.');
  cleanup();
  show({ kind: 'register', targetName: 'Till 2', warnings: warn('register', 0, { open: true }) });
  expect(text('switch-confirm-description')).toBe("This device moves to Till 2. Till 1's drawer stays open for whoever is there.");
  cleanup();
  show({ kind: 'register', targetName: 'Till 2', warnings: warn('register') });
  expect(text('switch-confirm-description')).toBe('This device moves to Till 2.');
});

it('sign out with an open session: close first, or sign out anyway', () => {
  const onCloseRegister = vi.fn();
  const { onConfirm } = show({ kind: 'signOut', amount: '$150.00', onCloseRegister, warnings: warn('signOut', 0, { open: true }) });
  expect(text('switch-confirm-title')).toBe('Till 1 is still open at $150.00. Close it first?');
  expect(text('switch-confirm-description')).toBe('A till left open stays open for the next cashier. The closure records who closed it.');
  expect(text('switch-confirm-confirm')).toBe('Sign out anyway');
  expect(screen.getByTestId('switch-confirm-close-register').getAttribute('data-class')).toContain('bg-primary');
  expect(screen.getByTestId('switch-confirm-confirm').getAttribute('data-class')).toContain('border-input');
  expect(screen.getByTestId('switch-confirm-confirm').getAttribute('data-class')).not.toContain('bg-primary');
  fireEvent.click(screen.getByTestId('switch-confirm-close-register'));
  expect(onCloseRegister).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByTestId('switch-confirm-confirm'));
  expect(onConfirm).toHaveBeenCalledOnce();
  cleanup();
  show({ kind: 'signOut', warnings: warn('signOut', 0, { open: true }) });
  expect(text('switch-confirm-title')).toBe('Till 1 is still open. Close it first?');
  expect(screen.queryByTestId('switch-confirm-close-register')).toBeNull();
  expect(screen.getByTestId('switch-confirm-confirm').getAttribute('data-class')).toContain('bg-primary');
});

it('names each warning but the open session, which the title already names', () => {
  show({ kind: 'signOut', warnings: warn('signOut', 1, { tillUpdates: 3, parkedSales: 1, paidMinor: 200, open: true }) });
  expect(screen.getByTestId('switch-confirm-warnings').textContent).toBe(
    '1 unsent sale3 unsent till updates1 parked saleA sale is partly paid',
  );
  expect(screen.queryByTestId('switch-warning-openSession')).toBeNull();
});

it('confirm and cancel call their handlers; the hand-over print shows only on a cashier switch given one', () => {
  const onPrintHandover = vi.fn();
  const { onConfirm, onCancel } = show({ kind: 'cashier', onPrintHandover, warnings: warn('cashier') });
  fireEvent.click(screen.getByTestId('switch-confirm-handover'));
  expect(onPrintHandover).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByTestId('switch-confirm-cancel'));
  expect(onCancel).toHaveBeenCalledOnce();
  expect(onConfirm).not.toHaveBeenCalled();
  fireEvent.click(screen.getByTestId('switch-confirm-confirm'));
  expect(onConfirm).toHaveBeenCalledOnce();
  cleanup();
  show({ kind: 'register', onPrintHandover, warnings: warn('register') });
  expect(screen.queryByTestId('switch-confirm-handover')).toBeNull();
  cleanup();
  show({ kind: 'cashier', warnings: warn('cashier') });
  expect(screen.queryByTestId('switch-confirm-handover')).toBeNull();
});

const slip: Omit<HandoverSlipData, 'document'> = {
  registerName: 'Till 1', cashierName: 'Sam', openedByName: 'Alex', openedAtTime: '08:00', salesCount: 1,
  expected: { cash: 15000 }, unsentSales: 2, unsentTillUpdates: 0,
};

it('HandoverSlip renders the slip, and no expected figures while blind', () => {
  render(<HandoverSlip slip={slip} currency="USD" />);
  expect(text('handover-slip-title')).toBe('Hand-over slip');
  expect(text('handover-slip-register')).toBe('Till 1 · open since 08:00 · Alex');
  expect(text('handover-slip-cashier')).toBe('Handed over by Sam');
  expect(text('handover-slip-sales')).toBe('1 sale');
  expect(text('handover-slip-expected-cash')).toBe(`Expected Cash ${formatMoney({ amount: 15000, currency: 'USD' })}`);
  expect(text('handover-slip-unsent-sales')).toBe('2 unsent sales');
  expect(screen.queryByTestId('handover-slip-unsent-till-updates')).toBeNull();
  cleanup();
  render(<HandoverSlip slip={{ ...slip, expected: null }} currency="USD" />);
  expect(screen.queryByTestId('handover-slip-expected-cash')).toBeNull();
});

const order = (root: Element) => Array.from(root.querySelectorAll('[data-testid]'), (el) => el.getAttribute('data-testid') ?? '')
  .flatMap((id) => /^switch-confirm-(confirm|close-register|handover|cancel)$/.exec(id)?.slice(1) ?? []);

it('F1: footer, cashier with hand-over: cancel, hand-over, confirm', () => {
  show({ kind: 'cashier', layout: 'footer', onPrintHandover: vi.fn(), warnings: warn('cashier') });
  expect(order(screen.getByTestId('switch-confirm-footer'))).toEqual(['cancel', 'handover', 'confirm']);
});

it('F2: footer, sign-out with an open session: cancel, sign out anyway, close register', () => {
  show({ kind: 'signOut', layout: 'footer', onCloseRegister: vi.fn(), warnings: warn('signOut', 0, { open: true }) });
  expect(order(screen.getByTestId('switch-confirm-footer'))).toEqual(['cancel', 'confirm', 'close-register']);
});

it('F3: footer, register switch: cancel, confirm, and both call their handlers', () => {
  const { onConfirm, onCancel } = show({ kind: 'register', layout: 'footer', warnings: warn('register') });
  expect(order(screen.getByTestId('switch-confirm-footer'))).toEqual(['cancel', 'confirm']);
  fireEvent.click(screen.getByTestId('switch-confirm-confirm'));
  expect(onConfirm).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByTestId('switch-confirm-cancel'));
  expect(onCancel).toHaveBeenCalledOnce();
});

it('F4: no layout prop stacks as before, with no footer', () => {
  show({ kind: 'cashier', onPrintHandover: vi.fn(), warnings: warn('cashier') });
  expect(screen.queryByTestId('switch-confirm-footer')).toBeNull();
  expect(order(document.body)).toEqual(['confirm', 'handover', 'cancel']);
  cleanup();
  show({ kind: 'signOut', onCloseRegister: vi.fn(), warnings: warn('signOut', 0, { open: true }) });
  expect(screen.queryByTestId('switch-confirm-footer')).toBeNull();
  expect(order(document.body)).toEqual(['confirm', 'close-register', 'cancel']);
});

it('F5: the footer is a reversed column on a phone, a right-aligned row from sm, wrapping', () => {
  show({ kind: 'register', layout: 'footer', warnings: warn('register') });
  const className = renderedProp(screen.getByTestId('switch-confirm-footer'), 'className', { skipHost: true }) as string;
  for (const name of ['flex-col-reverse', 'sm:flex-row', 'sm:flex-wrap', 'sm:items-center', 'sm:justify-end']) expect(className.split(' ')).toContain(name);
});

it('F6: Cancel is outline in the footer, ghost in the stack', () => {
  show({ kind: 'register', layout: 'footer', warnings: warn('register') });
  expect(renderedProp(screen.getByTestId('switch-confirm-cancel'), 'variant')).toBe('outline');
  cleanup();
  show({ kind: 'register', warnings: warn('register') });
  expect(renderedProp(screen.getByTestId('switch-confirm-cancel'), 'variant')).toBe('ghost');
});

it.each([
  ['F7: footer uses a compact panel and 44 px buttons', { layout: 'footer' }, 'h-11', 'min-h-14', true],
  ['F8: no layout keeps the default panel and stacked button sizes', {}, 'min-h-14', null, false],
] as const)('%s', (_, layoutProps, height, excludedHeight, compact) => {
  for (const props of [
    { kind: 'cashier', onPrintHandover: vi.fn(), warnings: warn('cashier') },
    { kind: 'signOut', onCloseRegister: vi.fn(), warnings: warn('signOut', 0, { open: true }) },
  ] as const) {
    show({ ...props, ...layoutProps });
    const panel = ownClassName(screen.getByTestId('switch-confirm')).split(/\s+/);
    expect(panel.includes('max-w-[420px]')).toBe(compact);
    expect(panel.includes('p-4')).toBe(compact);
    for (const id of ['confirm', 'cancel', props.kind === 'cashier' ? 'handover' : 'close-register']) {
      const classes = screen.getByTestId(`switch-confirm-${id}`).getAttribute('data-class')?.split(/\s+/);
      expect(classes).toContain(height);
      if (excludedHeight !== null) expect(classes).not.toContain(excludedHeight);
    }
    cleanup();
  }
});

it('E1: the cashier print alert sits outside the body, between it and the footer', () => {
  show({ kind: 'cashier', warnings: warn('cashier'), layout: 'footer', onPrintHandover: vi.fn(), handoverPrintError: 'Printer offline' });
  const body = screen.getByTestId('switch-confirm-body');
  const error = screen.getByTestId('switch-confirm-handover-error');
  const footer = screen.getByTestId('switch-confirm-footer');
  expect(error).toBe(screen.getByRole('alert'));
  expect(error.textContent).toBe('Printer offline');
  expect(body.contains(error)).toBe(false);
  expect(body.compareDocumentPosition(error) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(error.compareDocumentPosition(footer) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

it('E2: the default stack shows the cashier print alert inside the body before confirm', () => {
  show({ kind: 'cashier', warnings: warn('cashier'), onPrintHandover: vi.fn(), handoverPrintError: 'Printer offline' });
  const error = screen.getByTestId('switch-confirm-handover-error');
  const confirm = screen.getByTestId('switch-confirm-confirm');
  expect(error).toBe(screen.getByRole('alert'));
  expect(error.textContent).toBe('Printer offline');
  expect(screen.getByTestId('switch-confirm-body').contains(error)).toBe(true);
  expect(error.compareDocumentPosition(confirm) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

it('E3: an empty or absent print error shows no alert', () => {
  for (const props of [{ handoverPrintError: '' }, {}]) {
    show({ kind: 'cashier', warnings: warn('cashier'), onPrintHandover: vi.fn(), ...props });
    expect(screen.queryByRole('alert')).toBeNull();
    cleanup();
  }
});

it('E4: register switches and sign-outs ignore the print error', () => {
  for (const kind of ['register', 'signOut'] as const) {
    show({ kind, warnings: warn(kind), onPrintHandover: vi.fn(), handoverPrintError: 'Printer offline' });
    expect(screen.queryByRole('alert')).toBeNull();
    cleanup();
  }
});

it('E5: with the print alert visible, print, confirm and Cancel still call their handlers once', () => {
  const onPrintHandover = vi.fn();
  const { onConfirm, onCancel } = show({ kind: 'cashier', warnings: warn('cashier'), onPrintHandover, handoverPrintError: 'Printer offline' });
  expect(screen.getByRole('alert').textContent).toBe('Printer offline');
  fireEvent.click(screen.getByTestId('switch-confirm-handover'));
  fireEvent.click(screen.getByTestId('switch-confirm-confirm'));
  fireEvent.click(screen.getByTestId('switch-confirm-cancel'));
  expect(onPrintHandover).toHaveBeenCalledOnce();
  expect(onConfirm).toHaveBeenCalledOnce();
  expect(onCancel).toHaveBeenCalledOnce();
});

it('S1: the cashier summary sits inside the body between the description and warnings', () => {
  show({ kind: 'cashier', warnings: warn('cashier', 1), summary: <Text testID="tiles">Sales today</Text> });
  const description = screen.getByTestId('switch-confirm-description');
  const summary = screen.getByTestId('switch-confirm-summary');
  const warnings = screen.getByTestId('switch-confirm-warnings');
  expect(screen.getByTestId('switch-confirm-body').contains(summary)).toBe(true);
  expect(summary.contains(screen.getByTestId('tiles'))).toBe(true);
  expect(description.compareDocumentPosition(summary) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(summary.compareDocumentPosition(warnings) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

it('S2: the summary alone draws the footer layout body on sign-out', () => {
  show({ kind: 'signOut', warnings: warn('signOut'), layout: 'footer', summary: <Text testID="tiles">Sales today</Text> });
  const summary = screen.getByTestId('switch-confirm-summary');
  expect(screen.getByTestId('switch-confirm-body').contains(summary)).toBe(true);
  expect(summary.contains(screen.getByTestId('tiles'))).toBe(true);
});

it('S3: an empty summary draws neither a body nor a summary box on sign-out with a footer', () => {
  for (const summary of [null, false, 0, '']) {
    show({ kind: 'signOut', warnings: warn('signOut'), layout: 'footer', summary });
    expect(screen.queryByTestId('switch-confirm-body')).toBeNull();
    expect(screen.queryByTestId('switch-confirm-summary')).toBeNull();
    cleanup();
  }
});

it('S4: both layouts omit the summary and print error when neither is supplied', () => {
  for (const layout of ['stack', 'footer'] as const) {
    show({ kind: 'cashier', warnings: warn('cashier'), layout, onPrintHandover: vi.fn() });
    expect(screen.queryByTestId('switch-confirm-summary')).toBeNull();
    expect(screen.queryByTestId('switch-confirm-handover-error')).toBeNull();
    cleanup();
  }
});

it('H1: the handover sentence precedes the drawer sentence', () => {
  show({ kind: 'cashier', warnings: warn('cashier'), handoverDescription: "You'll be signed out." });
  expect(text('switch-confirm-description')).toBe("You'll be signed out. The drawer stays open on Till 1.");
});

it('H2: the handover sentence alone draws the footer layout body', () => {
  show({ kind: 'cashier', warnings: warn('cashier'), registerName: undefined, layout: 'footer', handoverDescription: "You'll be signed out." });
  expect(screen.getByTestId('switch-confirm-body').contains(screen.getByTestId('switch-confirm-description'))).toBe(true);
  expect(text('switch-confirm-description')).toBe("You'll be signed out.");
});

it('H3: an empty or absent handover sentence leaves just the drawer sentence', () => {
  for (const props of [{ handoverDescription: '' }, {}]) {
    show({ kind: 'cashier', warnings: warn('cashier'), ...props });
    expect(text('switch-confirm-description')).toBe('The drawer stays open on Till 1.');
    cleanup();
  }
});

it('H4: register switches and sign-outs ignore the handover sentence with an open session', () => {
  for (const kind of ['register', 'signOut'] as const) {
    show({ kind, warnings: warn(kind, 0, { open: true }), handoverDescription: "You'll be signed out." });
    expect(text('switch-confirm-description')).not.toContain("You'll be signed out.");
    cleanup();
  }
});
