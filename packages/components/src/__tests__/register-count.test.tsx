// Ported from WCPOS `next` `3b5331b5c` `register-count.test.tsx` (ADR-032 amendment 1,
// register-screens-b; LEDGER 59, 60, 65, 67). Harness change: a real `useRegisterSession` over a
// real memory RxDB register (register-harness.tsx) instead of a mocked hook; money is minor
// units, denomination testIDs are keyed by minor-unit face value (`den-tile-2000`, not
// `den-tile-20`), and there is no i18n, ApproveSheet, printer or unsynced-count concept to mock.
//
// Not ported (5), each for the reason given:
// - 'shows short and exact with check': no `count-exact` checkmark icon in this design — only
//   the result band's word (covered by 'labels the amount field...' and 'result band' below).
// - 'blind cashier sees neither expected nor local manager line': this design keeps the approval
//   gate active while blind (dropping WCPOS's server-demanded `approval_required` would otherwise
//   leave a blind count with no gate at all over threshold) — see 'blind mode hides the variance
//   line but still refuses to close over threshold' below, and the BEHAVIOUR CHANGES note.
// - 'requires manager over threshold': WCPOS's ApproveSheet (a WooCommerce manager login) is
//   dropped, per the design, for the host's own gate; replaced below by 'refuses...without
//   approve' and 'calls approve...'.
// - 'server refusal requires approval even for an exact blind count': server-demanded approval
//   (`approval_required`) is registers job c2, out of scope here.
// - the `it.each` unsynced-sales pluralization: `unsyncedCount` is an outbox field
//   `useRegisterSession` itself never ported (no outbox yet); there is nothing to pluralize.
import * as React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MoneyFormatProvider } from '@tallyui/core';
import type { PosOrderPayment, UnbookedPageSale } from '@tallyui/pos';
import { APPROVAL_REQUIRED_TEXT, RegisterCount, type RegisterCountProps } from '../register/register-count';
import { Text } from '../ui/text';
import { renderedClasses } from './fiber';
import { createRegisterDb, RegisterHarness, seedSession, type RegisterDb } from './register-harness';

const dimensions = { width: 360, height: 800, scale: 1, fontScale: 1 };

// react-native-web atomizes className into hashed classes, so copy it to a data attribute (the result band's tone and word colour).
vi.mock('react-native', async (importOriginal) => {
  const rn = await importOriginal<typeof import('react-native')>();
  const withClass = (Base: React.ElementType) =>
    React.forwardRef((props: { className?: string; numberOfLines?: number }, ref) =>
      <Base ref={ref} {...props} dataSet={{ class: props.className, lines: props.numberOfLines }} />);
  return { ...rn, View: withClass(rn.View), Text: withClass(rn.Text), useWindowDimensions: () => dimensions };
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
const enter = (value: string) => fireEvent.change(screen.getByTestId('count-amount'), { target: { value } });
const closeButton = () => screen.getByTestId('count-close') as HTMLButtonElement;
const openTiles = () => fireEvent.click(screen.getByTestId('count-denominations'));
const openTenders = async () => fireEvent.click(await screen.findByTestId('count-other-tenders'));
const amount = () => (screen.getByTestId('count-amount') as HTMLInputElement).value;
const key = (name: string) => fireEvent.click(screen.getByTestId(`count-key-${name}`));

describe('notices', () => {
  it('omits the wrapper without notices', async () => {
    await renderCounting();
    expect(screen.queryByTestId('count-notices')).toBeNull();
  });

  it('draws nothing for a 0 or empty-string notices', async () => {
    await renderCounting(undefined, undefined, { notices: 0 });
    expect(screen.queryByTestId('count-notices')).toBeNull();
    cleanup();
    await renderCounting(undefined, undefined, { notices: '' });
    expect(screen.queryByTestId('count-notices')).toBeNull();
  });

  it('renders both notices after denominations and before Close', async () => {
    await renderCounting(undefined, undefined, {
      notices: <><Text testID="n1">2 records not yet on the server</Text><Text testID="n2">1 cart still open</Text></>,
    });
    const notices = screen.getByTestId('count-notices');
    expect(notices.contains(screen.getByText('2 records not yet on the server'))).toBe(true);
    expect(notices.contains(screen.getByText('1 cart still open'))).toBe(true);
    expect(screen.getByTestId('count-denominations').compareDocumentPosition(notices) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(notices.compareDocumentPosition(closeButton()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('renders notices after the open Other tenders fields', async () => {
    const session = await renderCounting(undefined, undefined, { notices: <Text>1 cart still open</Text> });
    await sale('order-1', session.id, [{ method: 'external', amountMinor: 2200 }]);
    await openTenders();
    await waitFor(() => expect(screen.getByTestId('count-tender-external')).toBeTruthy());

    const notices = screen.getByTestId('count-notices');
    expect(screen.getByTestId('count-other-tenders').compareDocumentPosition(notices) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByTestId('count-tender-external').compareDocumentPosition(notices) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('renders notices during a blind count', async () => {
    await renderCounting({ blind: true }, undefined, { notices: <Text>1 cart still open</Text> });
    expect(screen.getByTestId('count-notices').textContent).toBe('1 cart still open');
  });
});

it('titles the count "Count the drawer" without a register name, and shows no description', async () => {
  await renderCounting();
  expect(screen.getByTestId('count-title').textContent).toBe('Count the drawer');
  expect(screen.queryByTestId('count-description')).toBeNull();
});

it('titles the count "Close {registerName}" with the description under it, as v2', async () => {
  await renderCounting(undefined, undefined, { registerName: 'Front Counter', description: 'US Store · open since 03:38' });
  expect(screen.getByTestId('count-title').textContent).toBe('Close Front Counter');
  expect(screen.getByTestId('count-description').textContent).toBe('US Store · open since 03:38');
});

it('lets the description wrap and keeps the title on one line', async () => {
  await renderCounting(undefined, undefined, { description: 'US Store · open since 03:38' });
  expect(screen.getByTestId('count-description').getAttribute('data-lines')).toBeNull();
  expect(screen.getByTestId('count-title').getAttribute('data-lines')).toBe('1');
});

describe('count footer', () => {
  beforeEach(() => {
    vi.stubGlobal('innerHeight', dimensions.height);
  });
  afterEach(() => {
    dimensions.width = 360;
    vi.unstubAllGlobals();
  });

  it('stacks full-width Close above Cancel on a phone', async () => {
    await renderCounting(undefined, undefined, { onCancel: vi.fn(), onPrint: vi.fn() });
    const footer = screen.getByTestId('count-footer');
    const cancel = screen.getByTestId('count-cancel');
    expect(footer.getAttribute('data-class')?.split(' ')).toContain('flex-col');
    expect(footer.children[0]).toBe(closeButton());
    expect(footer.children[1]).toBe(cancel);
    expect(renderedClasses(closeButton())).toContain('w-full');
    expect(renderedClasses(cancel)).toContain('w-full');
  });

  it('right-aligns Cancel then Close in a row at 1280x800', async () => {
    dimensions.width = 1280;
    await renderCounting(undefined, undefined, { onCancel: vi.fn() });
    const footer = screen.getByTestId('count-footer');
    const cancel = screen.getByTestId('count-cancel');
    expect(footer.getAttribute('data-class')?.split(' ')).toEqual(expect.arrayContaining(['flex-row', 'justify-end']));
    expect(footer.children[0]).toBe(cancel);
    expect(footer.children[1]).toBe(closeButton());
    expect(renderedClasses(cancel)).not.toContain('w-full');
    expect(renderedClasses(closeButton())).not.toContain('w-full');
  });

  it('shows only Close on a phone without onCancel', async () => {
    await renderCounting();
    const footer = screen.getByTestId('count-footer');
    expect(footer.children).toHaveLength(1);
    expect(footer.children[0]).toBe(closeButton());
  });

  it('keeps the Close node when crossing the phone breakpoint', async () => {
    await renderCounting(undefined, undefined, { onCancel: vi.fn() });
    const footer = screen.getByTestId('count-footer');
    const close = closeButton();
    expect(footer.children[0]).toBe(close);
    dimensions.width = 1280;
    enter('1');
    expect(footer.children[1]).toBe(close);
    expect(closeButton()).toBe(close);
  });
});

describe('COUNT-HEADER-TONE-DISC', () => {
  it('D1: the register mark is a round 44 px muted disc', async () => {
    await renderCounting();
    const classes = (screen.getByTestId('count-header-mark').getAttribute('data-class') ?? '').split(' ');
    expect(classes).toEqual(expect.arrayContaining(['rounded-full', 'size-11', 'bg-muted']));
    expect(classes).not.toContain('h-9');
    expect(classes).not.toContain('w-9');
  });

  it('D2: the header contains the register mark with an 18 px glyph', async () => {
    await renderCounting();
    const mark = screen.getByTestId('count-header-mark');
    const svg = mark.querySelector('svg');
    expect(svg?.getAttribute('width')).toBe('18');
    expect(svg?.getAttribute('height')).toBe('18');
    expect(screen.getByTestId('count-header').contains(mark)).toBe(true);
  });

  it('D3: the header keeps its horizontal padding without a bottom rule', async () => {
    await renderCounting();
    const classes = (screen.getByTestId('count-header').getAttribute('data-class') ?? '').split(' ');
    expect(classes).toContain('px-4');
    expect(classes).not.toContain('border-b');
  });

  it("D4: the header's disc draws v2's cash-register glyph, not ToneDisc's Info default", async () => {
    await renderCounting();
    const svg = screen.getByTestId('count-header-mark').querySelector('svg');
    expect(svg).not.toBeNull();
    expect(svg?.querySelector('path')?.getAttribute('d')?.startsWith('M21 15h-2.5')).toBe(true);
  });
});

it('puts Back to selling in the header as a labelled back button', async () => {
  await renderCounting();
  const back = screen.getByTestId('count-back');
  expect(screen.getByTestId('count-header').contains(back)).toBe(true);
  expect(back.getAttribute('aria-label')).toBe('Back to selling');
});

it('shows Cancel only with onCancel, and Cancel only calls it', async () => {
  await renderCounting();
  expect(screen.queryByTestId('count-cancel')).toBeNull();
  cleanup();
  await db.remove();
  db = await createRegisterDb();
  const onCancel = vi.fn();
  const session = await renderCounting(undefined, undefined, { onCancel });
  fireEvent.click(screen.getByTestId('count-cancel'));
  expect(onCancel).toHaveBeenCalledTimes(1);
  expect((await db.register_sessions.findOne(session.id).exec())?.status).toBe('counting');
});

it('pins the header outside the scroll, so Back to selling stays in view', async () => {
  await renderCounting();
  const header = screen.getByTestId('count-header');
  expect(screen.getByTestId('register-count').contains(header)).toBe(true);
  expect(screen.getByTestId('count-scroll').contains(header)).toBe(false);
});

it('frames header, list and footer in one scroll, so a short host scrolls to Close', async () => {
  await renderCounting();
  const frame = screen.getByTestId('count-frame');
  const header = screen.getByTestId('count-header');
  const list = screen.getByTestId('count-scroll');
  const close = screen.getByTestId('count-close');
  expect(screen.getByTestId('register-count').contains(frame)).toBe(true);
  expect(frame.contains(header)).toBe(true);
  expect(frame.contains(list)).toBe(true);
  expect(frame.contains(close)).toBe(true);
  expect(header.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(list.compareDocumentPosition(close) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

it('titles the count as a heading', async () => {
  await renderCounting();
  expect(screen.getByTestId('count-title').getAttribute('role')).toBe('heading');
});

it('disables Back to selling and Cancel while a close is in flight', async () => {
  let release!: (value: { approvedBy: string }) => void;
  const approve = vi.fn(() => new Promise<{ approvedBy: string }>((resolve) => { release = resolve; }));
  await renderCounting({ varianceThreshold: 500 }, approve, { onCancel: vi.fn() });
  enter('1.00');
  fireEvent.click(closeButton());
  await waitFor(() => expect(approve).toHaveBeenCalledTimes(1));
  expect((screen.getByTestId('count-back') as HTMLButtonElement).disabled).toBe(true);
  expect((screen.getByTestId('count-cancel') as HTMLButtonElement).disabled).toBe(true);
  await act(async () => release({ approvedBy: 'manager-1' }));
  await waitFor(async () =>
    expect(await db.register_sessions.find({ selector: { status: 'closed' } }).exec()).toHaveLength(1),
  );
});

it('NK2: the count labels are muted and the amount uses regular text at the base size', async () => {
  await renderCounting();
  const classes = screen.getByTestId('count-amount-label').getAttribute('data-class')!.split(' ');
  expect(classes).toEqual(expect.arrayContaining(['text-base', 'font-normal', 'text-muted-foreground']));
  expect(classes).not.toContain('text-sm');
  expect(classes).not.toContain('font-medium');
  expect(classes).not.toContain('text-foreground');
  const note = screen.getByTestId('count-note-label').getAttribute('data-class')!.split(' ');
  expect(note).toContain('text-muted-foreground');
  expect(note).not.toContain('text-foreground');
});

it('labels the amount field, and shows a live result band against the expected float', async () => {
  await renderCounting();
  expect(screen.getByTestId('count-amount-label').textContent).toBe('Cash counted, float included');
  expect(screen.getByTestId('count-amount').getAttribute('aria-label')).toBe('Cash counted, float included');
  enter('63.30');
  expect(screen.getByTestId('count-result-word').textContent).toBe('Short');
  expect(screen.getByTestId('count-variance').textContent).toBe('€36.70');
  enter('100.00');
  expect(screen.getByTestId('count-result-word').textContent).toBe('Exact');
});

// v2's Expected / Short / Over box (monorepo main register-count.tsx:278-310); the harness expects €100.00 cash.
describe('result band', () => {
  const band = () => ({
    expected: screen.getByTestId('count-expected').textContent,
    word: screen.getByTestId('count-result-word').textContent,
    amount: screen.getByTestId('count-variance').textContent,
    classes: (screen.getByTestId('count-band').getAttribute('data-class') ?? '').split(' '),
    wordClasses: (screen.getByTestId('count-result-word').getAttribute('data-class') ?? '').split(' '),
  });

  it('B1: a short count reads Short with the unsigned amount on a bad band', async () => {
    await renderCounting();
    enter('63.30');
    const shown = band();
    expect(shown).toMatchObject({ expected: '€100.00', word: 'Short', amount: '€36.70' });
    expect(shown.classes).toContain('bg-bad-bg');
    // destructive-text, not bad: bad on bad-bg is under AA 4.5:1 (theme contrast.test.ts).
    expect(shown.wordClasses).toContain('text-destructive-text');
    expect(shown.wordClasses).not.toContain('text-bad');
  });

  it('B2: an over count reads Over on an ok band', async () => {
    await renderCounting();
    enter('105.00');
    const shown = band();
    expect(shown).toMatchObject({ expected: '€100.00', word: 'Over', amount: '€5.00' });
    expect(shown.classes).toContain('bg-ok-bg');
    expect(shown.wordClasses).toContain('text-ok');
  });

  it('B3: an exact count reads Exact with a zero amount on a muted band', async () => {
    await renderCounting();
    enter('100.00');
    const shown = band();
    expect(shown).toMatchObject({ expected: '€100.00', word: 'Exact', amount: '€0.00' });
    expect(shown.classes).toContain('bg-muted');
    expect(shown.wordClasses).toContain('text-muted-foreground');
  });

  it('B4: one minor unit over is Over, not Exact', async () => {
    await renderCounting();
    enter('100.01');
    const shown = band();
    expect(shown).toMatchObject({ word: 'Over', amount: '€0.01' });
    expect(shown.classes).toContain('bg-ok-bg');
  });

  it('B5: a blind count shows no result box', async () => {
    await renderCounting({ blind: true });
    enter('50.00');
    expect(screen.queryByTestId('count-result')).toBeNull();
  });

  it('B6: no result box until a valid amount is entered', async () => {
    await renderCounting();
    expect(screen.queryByTestId('count-result')).toBeNull();
  });

  it('B7: the band reads the denomination total', async () => {
    await renderCounting();
    openTiles();
    fireEvent.click(screen.getByTestId('den-tile-5000'));
    fireEvent.click(screen.getByTestId('den-tile-5000'));
    expect(band()).toMatchObject({ word: 'Exact', amount: '€0.00' });
  });

  it('B8: a tender typed under Other tenders leaves the cash band unchanged', async () => {
    const session = await renderCounting();
    await sale('order-1', session.id, [{ method: 'external', amountMinor: 2200 }]);
    enter('63.30');
    await openTenders();
    await waitFor(() => expect(screen.getByTestId('count-tender-external')).toBeTruthy());
    fireEvent.change(screen.getByTestId('count-tender-external'), { target: { value: '10' } });
    expect(band()).toMatchObject({ expected: '€100.00', word: 'Short', amount: '€36.70' });
  });
});

it('frames the cash field as a large figure with the currency symbol', async () => {
  await renderCounting();
  expect(screen.getByTestId('count-amount-symbol').textContent).toBe('€');
  expect(screen.getByTestId('count-amount').getAttribute('placeholder')).toBe('0.00');
});

it('counts two notes, clears their contribution on typing, and clears the tiles', async () => {
  // As v2's fold, the tiles sit under 'count-denominations', closed until it is pressed.
  await renderCounting();
  openTiles();
  fireEvent.click(screen.getByTestId('den-tile-2000'));
  fireEvent.click(screen.getByTestId('den-tile-2000'));
  expect(screen.getByTestId('den-count-2000').textContent).toBe('2');
  expect((screen.getByTestId('count-amount') as HTMLInputElement).value).toBe('40.00');
  enter('7');
  expect(screen.getByTestId('den-count-2000').textContent).toBe('0');
  fireEvent.click(screen.getByTestId('den-tile-2000'));
  expect((screen.getByTestId('count-amount') as HTMLInputElement).value).toBe('20.00');
  fireEvent.click(screen.getByTestId('count-clear'));
  expect((screen.getByTestId('count-amount') as HTMLInputElement).value).toBe('0.00');
});

it('labels whole notes and coins without decimals, and a fraction as money (the Front desk, fix round)', async () => {
  await renderCounting();
  openTiles();
  expect(screen.getByTestId('den-tile-2000').getAttribute('aria-label')).toBe('€20');
  expect(screen.getByTestId('den-tile-500').getAttribute('aria-label')).toBe('€5');
  expect(screen.getByTestId('den-tile-50').getAttribute('aria-label')).toBe('€0.50');
});

it('holds for ten, repeats, and does not also single tap', async () => {
  // Rendered here, not by renderCounting, to keep `rerender`. The tiles mount on an RxDB emission
  // during waitFor, outside act, so their passive effects can still be pending when waitFor
  // returns; react-native-web's Pressable registers with its responder system in one, and a
  // mouseDown before that is never granted (no long press). React flushes pending effects before
  // it renders again, so the rerender (in act) registers the tiles before the gesture.
  const session = await seedSession(db, 10000);
  await (await db.register_sessions.findOne(session.id).exec())?.incrementalPatch({ status: 'counting' });
  const ui = <RegisterHarness db={db}>{(register) => <RegisterCount register={register} currency="EUR" />}</RegisterHarness>;
  const { rerender } = render(ui);
  await waitFor(() => expect(screen.getByTestId('register-count')).toBeTruthy());
  openTiles();
  rerender(ui);
  const tile = screen.getByTestId('den-tile-2000');
  vi.useFakeTimers();
  fireEvent.mouseDown(tile);
  act(() => vi.advanceTimersByTime(400));
  expect(screen.getByTestId('den-count-2000').textContent).toBe('10');
  act(() => vi.advanceTimersByTime(150));
  expect(screen.getByTestId('den-count-2000').textContent).toBe('20');
  fireEvent.mouseUp(tile);
  fireEvent.click(tile);
  act(() => vi.advanceTimersByTime(500));
  expect(screen.getByTestId('den-count-2000').textContent).toBe('20');
  vi.useRealTimers();
});

it('rejects blank, negative-shaped, exponent and overflow counts, keeping Close disabled', async () => {
  await renderCounting();
  expect(closeButton().disabled).toBe(true);
  for (const bad of ['', '-1', '1e2', '9'.repeat(400)]) {
    enter(bad);
    expect(closeButton().disabled).toBe(true);
  }
  enter('50');
  expect(closeButton().disabled).toBe(false);
});

it('keeps an entered other tender, and closes with both counted in minor units', async () => {
  const session = await renderCounting();
  await sale('order-1', session.id, [{ method: 'external', amountMinor: 2200 }]);
  await openTenders();
  await waitFor(() => expect(screen.getByTestId('count-tender-external')).toBeTruthy());
  expect(screen.getByTestId('count-tender-external-label').textContent).toBe('Card counted (€)');
  enter('100.00');
  fireEvent.change(screen.getByTestId('count-tender-external'), { target: { value: '22' } });
  expect(closeButton().disabled).toBe(false);
  fireEvent.click(closeButton());
  await waitFor(async () => {
    const [row] = await db.register_sessions.find({ selector: { status: 'closed' } }).exec();
    expect(row?.counted).toEqual({ cash: 10000, external: 2200 });
  });
});

it('other tenders fold under Other tenders, closed at first', async () => {
  const session = await renderCounting();
  await sale('order-1', session.id, [{ method: 'external', amountMinor: 2200 }]);
  const toggle = await screen.findByTestId('count-other-tenders');
  expect(screen.queryByTestId('count-tender-external')).toBeNull();
  expect(toggle.getAttribute('aria-expanded')).toBe('false');
  fireEvent.click(toggle);
  expect(screen.getByTestId('count-tender-external')).toBeTruthy();
  expect(toggle.getAttribute('aria-expanded')).toBe('true');
  fireEvent.change(screen.getByTestId('count-tender-external'), { target: { value: '22' } });
  fireEvent.click(toggle);
  expect(screen.queryByTestId('count-tender-external')).toBeNull();
  fireEvent.click(toggle);
  expect((screen.getByTestId('count-tender-external') as HTMLInputElement).value).toBe('22');
});

it('no other tenders, no toggle', async () => {
  const session = await renderCounting();
  await sale('order-1', session.id, [{ method: 'cash', amountMinor: 500 }]);
  enter('1.00');
  await waitFor(() => expect(screen.getByTestId('count-expected').textContent).toBe('€105.00'));
  expect(screen.queryByTestId('count-other-tenders')).toBeNull();
});

it('blind mode hides the variance line but still refuses to close over threshold', async () => {
  await renderCounting({ blind: true, varianceThreshold: 500 });
  enter('1.00');
  expect(screen.queryByTestId('count-variance')).toBeNull();
  fireEvent.click(closeButton());
  expect(screen.getByTestId('count-manager-line').textContent).toContain('Manager approval needed');
  await new Promise((resolve) => setTimeout(resolve, 10));
  expect(await db.register_sessions.find({ selector: { status: 'closed' } }).exec()).toHaveLength(0);
});

it('refuses Close over the variance threshold with the exact copy, and does not close, without approve', async () => {
  await renderCounting({ varianceThreshold: 500 });
  enter('1.00');
  fireEvent.click(closeButton());
  expect(screen.getByTestId('count-manager-line').textContent).toBe(
    'Manager approval needed. Ask a manager to approve, or count again.',
  );
  await new Promise((resolve) => setTimeout(resolve, 10));
  expect(await db.register_sessions.find({ selector: { status: 'closed' } }).exec()).toHaveLength(0);
});

it('calls approve over threshold and closes once it resolves, refusing when it resolves null', async () => {
  const approve = vi.fn(async () => null as { approvedBy: string } | null);
  await renderCounting({ varianceThreshold: 500 }, approve);
  enter('1.00');
  fireEvent.click(closeButton());
  await waitFor(() => expect(approve).toHaveBeenCalledTimes(1));
  expect(screen.getByTestId('count-manager-line').textContent).toContain('not granted');
  expect(await db.register_sessions.find({ selector: { status: 'closed' } }).exec()).toHaveLength(0);
  await waitFor(() => expect(closeButton().disabled).toBe(false));
  approve.mockResolvedValueOnce({ approvedBy: 'manager-1' });
  // RNW applies a new press config in an effect, so a press right after a re-render can be dropped (#1439).
  await waitFor(() => {
    if (approve.mock.calls.length < 2) fireEvent.click(closeButton());
    expect(approve).toHaveBeenCalledTimes(2);
  });
  await waitFor(async () =>
    expect(await db.register_sessions.find({ selector: { status: 'closed' } }).exec()).toHaveLength(1),
  );
});

// approved-by: approve()'s approver reaches closeSession, and through it the Z.
it("passes approve()'s approvedBy and approvedByName to closeSession, and the Z carries them", async () => {
  const approve = vi.fn(async () => ({ approvedBy: 'mgr-1', approvedByName: 'Morgan Lee' }));
  const session = await renderCounting({ varianceThreshold: 500 }, approve);
  enter('1.00');
  fireEvent.click(closeButton());
  await waitFor(async () => expect(await db.closures.findOne(session.id).exec()).not.toBeNull());
  const closure = await db.closures.findOne(session.id).exec();
  expect(closure?.breakdowns).toMatchObject({ approved_by: 'mgr-1', approved_by_name: 'Morgan Lee' });
  expect((await db.register_sessions.findOne(session.id).exec())?.approved_by).toBe('mgr-1');
});

const typeNote = (value: string) => fireEvent.change(screen.getByTestId('count-note'), { target: { value } });

it('CN-cap: the count note input has a 1000-character limit', async () => {
  await renderCounting();
  expect(screen.getByTestId('count-note').getAttribute('maxlength')).toBe('1000');
});

it('a note typed before Close reaches the closure', async () => {
  const session = await renderCounting();
  expect(screen.getByTestId('count-note').getAttribute('placeholder')).toBe('Explain any difference');
  enter('99.00');
  typeNote('Float short by a euro');
  fireEvent.click(closeButton());
  await waitFor(async () => expect(await db.closures.findOne(session.id).exec()).not.toBeNull());
  expect((await db.closures.findOne(session.id).exec())?.breakdowns.variance_note).toBe('Float short by a euro');
  expect((await db.register_sessions.findOne(session.id).exec())?.count_note).toBe('Float short by a euro');
});

it('the approved close carries the note too', async () => {
  const approve = vi.fn(async () => ({ approvedBy: 'mgr-1' }));
  const session = await renderCounting({ varianceThreshold: 500 }, approve);
  enter('1.00');
  typeNote('Till skimmed');
  fireEvent.click(closeButton());
  await waitFor(async () => expect(await db.closures.findOne(session.id).exec()).not.toBeNull());
  expect(approve).toHaveBeenCalledTimes(1);
  expect((await db.closures.findOne(session.id).exec())?.breakdowns.variance_note).toBe('Till skimmed');
});

// approved-by: the hook gates too. Here the screen is handed no threshold, so only the hook's gate
// (threshold 500) stands between Close and the write, and its refusal shows the same copy.
it("shows the hook's RegisterApprovalRequiredError with the refusal copy, and does not close", async () => {
  const session = await seedSession(db, 10000);
  await (await db.register_sessions.findOne(session.id).exec())?.incrementalPatch({ status: 'counting' });
  render(
    <RegisterHarness db={db} overrides={{ varianceThreshold: 500 }}>
      {(register) => <RegisterCount register={{ ...register, varianceThreshold: undefined }} currency="EUR" />}
    </RegisterHarness>,
  );
  await waitFor(() => expect(screen.getByTestId('register-count')).toBeTruthy());
  enter('1.00');
  fireEvent.click(closeButton());
  await waitFor(() =>
    expect(screen.getByTestId('count-manager-line').textContent).toBe(
      'Manager approval needed. Ask a manager to approve, or count again.',
    ),
  );
  expect(screen.queryByTestId('count-error')).toBeNull();
  expect(await db.register_sessions.find({ selector: { status: 'closed' } }).exec()).toHaveLength(0);
});

it('returns to selling without closing', async () => {
  const session = await renderCounting();
  fireEvent.click(screen.getByTestId('count-back'));
  await waitFor(async () => expect((await db.register_sessions.findOne(session.id).exec())?.status).toBe('open'));
  expect(await db.register_sessions.find({ selector: { status: 'closed' } }).exec()).toHaveLength(0);
});

it('shows RegisterTenderInProgressError as its own message on Close', async () => {
  await renderCounting({ tenderInProgress: true });
  enter('100.00');
  fireEvent.click(closeButton());
  await waitFor(() =>
    expect(screen.getByTestId('count-error').textContent).toBe('Finish or cancel the sale in progress first.'),
  );
  expect(await db.register_sessions.find({ selector: { status: 'closed' } }).exec()).toHaveLength(0);
});

it('shows RegisterSaleSavingError as its own message on Close', async () => {
  const message = 'A sale has not been saved yet. It may no longer be on the screen. Wait a minute, then try again. If it is still on the screen, press Continue or retry it first.';
  const refused = Object.assign(new Error(message), { name: 'RegisterSaleSavingError' });
  await renderFailing({ closeSession: async () => { throw refused; } });
  enter('100.00');
  fireEvent.click(closeButton());
  await waitFor(() => expect(countError()).toBe(message));
  expect(await db.register_sessions.find({ selector: { status: 'closed' } }).exec()).toHaveLength(0);
});

it('shows RegisterPageSaleNotBookedError instead of failureText on Close', async () => {
  const message = "A sale paid on the store's page could not be added to this session. Wait a moment, then close again.";
  const refused = Object.assign(new Error(message), { name: 'RegisterPageSaleNotBookedError' });
  await renderFailing({ closeSession: async () => { throw refused; } });
  enter('100.00');
  fireEvent.click(closeButton());
  await waitFor(() => expect(countError()).toBe(message));
  expect(await db.register_sessions.find({ selector: { status: 'closed' } }).exec()).toHaveLength(0);
});

// ADR-082: `approve` gets the count and returns the store's proof, which RegisterCount carries to
// `closeSession`. `closeSession` is spied, delegating to the hook's, so the real gate still runs.
type Register = RegisterCountProps['register'];
type CloseInput = Parameters<Register['actions']['closeSession']>[0];
let liveRegister: Register | undefined;
let countingId = '';
async function renderSpied(approve: RegisterCountProps['approve']) {
  const closeSession = vi.fn<(input: CloseInput) => void>();
  const session = await seedSession(db, 10000);
  countingId = session.id;
  await (await db.register_sessions.findOne(session.id).exec())?.incrementalPatch({ status: 'counting' });
  render(
    <RegisterHarness db={db} overrides={{ varianceThreshold: 500 }}>
      {(register) => {
        liveRegister = register;
        const actions = {
          ...register.actions,
          closeSession: (input: CloseInput) => {
            closeSession(input);
            return register.actions.closeSession(input);
          },
        };
        return <RegisterCount register={{ ...register, actions }} currency="EUR" approve={approve} />;
      }}
    </RegisterHarness>,
  );
  await waitFor(() => expect(screen.getByTestId('register-count')).toBeTruthy());
  return { session, closeSession };
}
const closedRows = async () => (await db.register_sessions.find({ selector: { status: 'closed' } }).exec()).length;

it.each([[], [{ clientPaymentId: 'p', method: 'cash', amountMinor: 600 }]].map(approvedHeldPayments => ({ approvedHeldPayments })))(
  'D15 passes approvedHeldPayments $approvedHeldPayments to closeSession', async ({ approvedHeldPayments }) => {
    const { closeSession } = await renderSpied(async () => ({ approvedBy: 'm1', approvedHeldPayments }));
    enter('1.00');
    fireEvent.click(closeButton());
    await waitFor(() => expect(closeSession).toHaveBeenCalledTimes(1));
    expect(closeSession.mock.calls[0][0]).toHaveProperty('approvedHeldPayments', approvedHeldPayments);
  });

it('D16 closes as before for an old zero-argument approve', async () => {
  const oldShape: RegisterCountProps['approve'] = async () => ({ approvedBy: 'm1' });
  const { session, closeSession } = await renderSpied(oldShape);
  enter('1.00');
  fireEvent.click(closeButton());
  await waitFor(async () => expect(await db.closures.findOne(session.id).exec()).not.toBeNull());
  expect(closeSession).toHaveBeenCalledTimes(1);
  expect(closeSession.mock.calls[0]![0]).toStrictEqual({ counted: { cash: 100 }, approvedBy: 'm1', approvedByName: undefined });
  const row = await db.register_sessions.findOne(session.id).exec();
  expect(row?.approved_by).toBe('m1');
  expect(row?.approver_token ?? null).toBeNull();
});

it('calls approve with the count typed, cash and other tenders in minor units', async () => {
  const approve = vi.fn(async (_input: { counted: Record<string, number> }) => null);
  const { session } = await renderSpied(approve);
  await sale('order-1', session.id, [{ method: 'external', amountMinor: 2200 }]);
  await openTenders();
  await waitFor(() => expect(screen.getByTestId('count-tender-external')).toBeTruthy());
  enter('1.00');
  fireEvent.change(screen.getByTestId('count-tender-external'), { target: { value: '21.50' } });
  fireEvent.click(closeButton());
  await waitFor(() => expect(approve).toHaveBeenCalledTimes(1));
  expect(approve).toHaveBeenCalledWith({ counted: { cash: 100, external: 2150 } });
});

it("passes approve()'s approval and approvedVariance to closeSession, and the close lands", async () => {
  const granted: { approvedVariance?: Record<string, number> } = {};
  const approve = vi.fn(async ({ counted }: { counted: Record<string, number> }) => {
    granted.approvedVariance = await liveRegister!.actions.closureVariance(counted);
    return { approvedBy: 'mgr-1', approval: 'proof-1', approvedVariance: granted.approvedVariance };
  });
  const { session, closeSession } = await renderSpied(approve);
  enter('1.00');
  fireEvent.click(closeButton());
  await waitFor(async () => expect(await db.closures.findOne(session.id).exec()).not.toBeNull());
  expect(closeSession).toHaveBeenCalledTimes(1);
  expect(granted.approvedVariance).toBeDefined();
  expect(closeSession.mock.calls[0]![0]).toMatchObject({
    counted: { cash: 100 }, approvedBy: 'mgr-1', approval: 'proof-1', approvedVariance: granted.approvedVariance,
  });
  expect((await db.register_sessions.findOne(session.id).exec())?.approver_token).toBe('proof-1');
});

it('F13: an ordinary close over the threshold forwards the approver and the offline error', async () => {
  const storeUnreachable = Object.assign(new Error('x'), { code: 'network' });
  const { session, closeSession } = await renderSpied(async () => ({ approvedBy: 'mgr-1', storeUnreachable }));
  enter('90.00');
  fireEvent.click(closeButton());
  await waitFor(async () => expect(await db.closures.findOne(session.id).exec()).not.toBeNull());
  expect(closeSession).toHaveBeenCalledTimes(1);
  expect(closeSession.mock.calls[0]![0]).toMatchObject({ counted: { cash: 9000 }, approvedBy: 'mgr-1' });
  expect(closeSession.mock.calls[0]![0].storeUnreachable).toBe(storeUnreachable);
});

it('F14: a thrown network error from approve stops the close and shows its message', async () => {
  const failure = Object.assign(new Error('Could not reach the approval route'), { code: 'network' });
  const { closeSession } = await renderSpied(async () => { throw failure; });
  enter('90.00');
  fireEvent.click(closeButton());
  expect((await screen.findByTestId('count-error')).textContent).toContain(failure.message);
  expect(closeSession).not.toHaveBeenCalled();
});

it('keeps the not-granted copy and never calls closeSession when approve resolves null', async () => {
  const { closeSession } = await renderSpied(async () => null);
  enter('1.00');
  fireEvent.click(closeButton());
  await waitFor(() =>
    expect(screen.getByTestId('count-manager-line').textContent).toBe('Approval was not granted. The count is unchanged.'),
  );
  await waitFor(() => expect(closeButton().disabled).toBe(false));
  expect(closeSession).not.toHaveBeenCalled();
  expect(await closedRows()).toBe(0);
});

// The count inputs stay editable while the host's approval is open: an approval for the old count
// must not close the register on it.
it('asks again, and does not close, when the count is edited while approve is pending', async () => {
  let grant: (value: { approvedBy: string }) => void = () => {};
  const approve = vi.fn(
    (_input: { counted: Record<string, number> }) =>
      new Promise<{ approvedBy: string } | null>((resolve) => {
        grant = resolve;
      }),
  );
  const { closeSession } = await renderSpied(approve);
  enter('1.00');
  fireEvent.click(closeButton());
  await waitFor(() => expect(approve).toHaveBeenCalledTimes(1));
  enter('2.00');
  await act(async () => grant({ approvedBy: 'mgr-1' }));
  await waitFor(() => expect(screen.getByTestId('count-manager-line').textContent).toBe(APPROVAL_REQUIRED_TEXT));
  await waitFor(() => expect(closeButton().disabled).toBe(false));
  expect(closeSession).not.toHaveBeenCalled();
  expect(await closedRows()).toBe(0);
  approve.mockResolvedValueOnce({ approvedBy: 'mgr-1' });
  fireEvent.click(closeButton());
  await waitFor(async () => expect(await closedRows()).toBe(1));
  expect(approve).toHaveBeenCalledTimes(2);
  expect(approve).toHaveBeenLastCalledWith({ counted: { cash: 200 } });
  expect(closeSession.mock.calls[0]![0].counted).toEqual({ cash: 200 });
});

// ADR-082 d5: a sale between the approval and the close moves the variance the proof is bound to;
// the hook's gate refuses, and the next Close asks again.
it("asks again when a sale lands after the approval's variance, which the hook's gate refuses", async () => {
  let asked = 0;
  const approve = vi.fn(async ({ counted }: { counted: Record<string, number> }) => {
    const approvedVariance = await liveRegister!.actions.closureVariance(counted);
    asked += 1;
    if (asked === 1) await sale('late-sale', countingId, [{ method: 'cash', amountMinor: 500 }]);
    return { approvedBy: 'mgr-1', approvedVariance };
  });
  await renderSpied(approve);
  enter('1.00');
  fireEvent.click(closeButton());
  await waitFor(() => expect(screen.getByTestId('count-manager-line').textContent).toBe(APPROVAL_REQUIRED_TEXT));
  await waitFor(() => expect(closeButton().disabled).toBe(false));
  expect(screen.queryByTestId('count-error')).toBeNull();
  expect(await closedRows()).toBe(0);
  fireEvent.click(closeButton());
  await waitFor(async () => expect(await closedRows()).toBe(1));
  expect(approve).toHaveBeenCalledTimes(2);
});

it('the keypad is open at first and types the cash amount', async () => {
  await renderCounting();
  expect(screen.getByTestId('count-keypad')).toBeTruthy();
  for (const name of ['1', '2', 'decimal', '5']) key(name);
  expect(amount()).toBe('12.5');
  key('backspace');
  expect(amount()).toBe('12.');
  key('5');
  key('0');
  key('9');
  expect(amount()).toBe('12.50');
}, 20_000);

it('the keypad collapses when a valid amount loses focus outside the entry, and reopens on focus', async () => {
  await renderCounting();
  const field = screen.getByTestId('count-amount');
  fireEvent.blur(field, { relatedTarget: closeButton() });
  expect(screen.getByTestId('count-keypad')).toBeTruthy();
  key('5');
  fireEvent.blur(field, { relatedTarget: screen.getByTestId('count-key-1') });
  expect(screen.getByTestId('count-keypad')).toBeTruthy();
  fireEvent.blur(field, { relatedTarget: closeButton() });
  expect(screen.queryByTestId('count-keypad')).toBeNull();
  expect(screen.getByTestId('count-tap-to-change').textContent).toBe('Tap the amount to edit it');
  fireEvent.focus(field);
  expect(screen.getByTestId('count-keypad')).toBeTruthy();
}, 20_000);

it('tiles fold under Count by notes and coins', async () => {
  await renderCounting();
  expect(screen.queryByTestId('den-tile-2000')).toBeNull();
  expect(screen.getByTestId('count-denominations').textContent).toBe('Count by notes and coins');
  openTiles();
  expect(screen.getByTestId('den-tile-2000')).toBeTruthy();
  expect(screen.getByTestId('count-denominations').getAttribute('aria-expanded')).toBe('true');
  openTiles();
  expect(screen.queryByTestId('den-tile-2000')).toBeNull();
}, 20_000);

it('a tile collapses the keypad and the next key starts fresh', async () => {
  await renderCounting();
  key('9');
  openTiles();
  fireEvent.click(screen.getByTestId('den-tile-2000'));
  fireEvent.click(screen.getByTestId('den-tile-2000'));
  expect(amount()).toBe('40.00');
  expect(screen.queryByTestId('count-keypad')).toBeNull();
  fireEvent.focus(screen.getByTestId('count-amount'));
  key('5');
  expect(amount()).toBe('5');
  expect(screen.getByTestId('den-count-2000').textContent).toBe('0');
  fireEvent.click(screen.getByTestId('count-clear'));
  expect(amount()).toBe('0.00');
  key('7');
  expect(amount()).toBe('7');
}, 20_000);

/** A RegisterCount whose `closeSession` is `close` (not the hook's), recording the call order with `onPrint`. `hold` sets `disabled`. */
async function renderPrinting(close: () => Promise<void>, onPrint?: () => Promise<void>, overrides?: { varianceThreshold: number },
  approve?: RegisterCountProps['approve'], extra?: Partial<RegisterCountProps>) {
  const calls: string[] = [];
  const closeSession = vi.fn(async (_input: CloseInput) => { calls.push('close'); await close(); });
  const print = onPrint && vi.fn(async () => { calls.push('print'); await onPrint(); });
  const session = await seedSession(db, 10000);
  await (await db.register_sessions.findOne(session.id).exec())?.incrementalPatch({ status: 'counting' });
  const ui = (disabled?: boolean) => (
    <RegisterHarness db={db} overrides={overrides}>
      {(register) => (
        <RegisterCount register={{ ...register, actions: { ...register.actions, closeSession: closeSession as unknown as Register['actions']['closeSession'] } }}
          currency="EUR"
          approve={approve} onPrint={print} disabled={disabled} {...extra} />
      )}
    </RegisterHarness>
  );
  const { rerender } = render(ui());
  await waitFor(() => expect(screen.getByTestId('register-count')).toBeTruthy());
  return { calls, closeSession, print, hold: (disabled?: boolean) => rerender(ui(disabled)) };
}

describe('closing without a page sale', () => {
  const first = { saleId: 'local', storeOrderId: '42', amountMinor: 1000, cashMinor: 600, currency: 'EUR' };
  const second = { saleId: 'other', amountMinor: 300, cashMinor: 300, currency: 'EUR' };
  const leaveOut = [{ saleId: 'local', amountMinor: 1000 }];
  const message = "A sale paid on the store's page cannot be added to this session: €10.00 (store order 42). You can close the register without it.";
  const pageError = (sales?: UnbookedPageSale[]) => Object.assign(new Error('Wait a moment, then close again.'), {
    name: 'RegisterPageSaleNotBookedError', ...(sales ? { sales } : {}),
  });
  const button = () => screen.getByTestId('count-leave-out') as HTMLButtonElement;
  const dialog = () => screen.getByTestId('count-leave-out-confirm');
  // The portal adds and removes the dialog in effects, so a press waits for the last one to go and the new one to come.
  const ask = async () => {
    await waitFor(() => expect(screen.queryByTestId('count-leave-out-confirm')).toBeNull());
    fireEvent.click(button());
    await screen.findByTestId('count-leave-out-confirm');
  };
  const confirm = () => fireEvent.click(screen.getByTestId('count-leave-out-confirm-confirm'));

  async function refuse(approve?: RegisterCountProps['approve'], refusal = pageError([first])) {
    const view = await renderPrinting(async () => {}, async () => {}, { varianceThreshold: 500 }, approve);
    view.closeSession.mockRejectedValueOnce(refusal);
    enter('100.00');
    fireEvent.click(closeButton());
    await screen.findByTestId('count-error');
    return view;
  }

  it('1 leave out names the sale and waits for a separate press', async () => {
    const { closeSession, print } = await refuse();
    expect(countError()).toBe(message);
    expect(button().textContent).toBe('Close without this sale');
    expect(screen.queryByTestId('count-leave-out-confirm')).toBeNull();
    expect(closeSession).toHaveBeenCalledTimes(1);
    expect(print).not.toHaveBeenCalled();
    expect(await closedRows()).toBe(0);
    enter('');
    expect(button().disabled).toBe(true);
  });

  it('2 leave out is unavailable without a list', async () => {
    await refuse(undefined, pageError());
    expect(countError()).toBe('Wait a moment, then close again.');
    expect(screen.queryByTestId('count-leave-out')).toBeNull();
  });

  it('3 leave out names both sales and shows an order only where known', async () => {
    const { closeSession } = await refuse(undefined, pageError([first, second]));
    expect(countError()).toBe("Sales paid on the store's page cannot be added to this session: €10.00 (store order 42), €3.00. You can close the register without them.");
    expect(button().textContent).toBe('Close without these sales');
    await ask();
    expect(dialog().textContent).toContain('€10.00 (store order 42)');
    expect(dialog().textContent).toContain('€3.00 stays out of this close. €3.00 of it was paid in cash');
    expect(screen.getByTestId('count-leave-out-confirm-confirm').textContent).toBe('Close without them');
    confirm();
    await waitFor(() => expect(closeSession).toHaveBeenCalledTimes(2));
    expect(closeSession.mock.calls[1]![0].leaveOut).toStrictEqual([...leaveOut, { saleId: 'other', amountMinor: 300 }]);
  });

  it('4 leave out explains the cash and next opening before closing', async () => {
    const { closeSession } = await refuse();
    await ask();
    expect(dialog().textContent).toContain('Close without this sale?');
    expect(dialog().textContent).toContain('€10.00 (store order 42) stays out of this close. €6.00 of it was paid in cash and is not in the expected amount. The sale is added when the register next opens.');
    expect(screen.getByTestId('count-leave-out-confirm-confirm').textContent).toBe('Close without it');
    expect(closeSession).toHaveBeenCalledTimes(1);
  });

  it('5 leave out omits the cash sentence when none is in the drawer', async () => {
    await refuse(undefined, pageError([{ ...first, cashMinor: 0 }]));
    await ask();
    expect(dialog().textContent).toContain('€10.00 (store order 42) stays out of this close. The sale is added when the register next opens.');
    expect(dialog().textContent).not.toContain('cash');
  });

  it('6 leave out keeps the refusal and button on cancel', async () => {
    const { closeSession } = await refuse();
    await ask();
    fireEvent.click(screen.getByTestId('count-leave-out-confirm-cancel'));
    await waitFor(() => expect(screen.queryByTestId('count-leave-out-confirm')).toBeNull());
    expect(closeSession).toHaveBeenCalledTimes(1);
    expect(countError()).toBe(message);
    expect(button().disabled).toBe(false);
  });

  it('7 leave out sends the current count, note and confirmed sale before printing once', async () => {
    const { closeSession, print, calls } = await refuse();
    enter('102.00');
    typeNote('Drawer checked');
    await ask();
    confirm();
    await waitFor(() => expect(print).toHaveBeenCalledTimes(1));
    expect(closeSession).toHaveBeenCalledTimes(2);
    expect(closeSession.mock.calls[1]![0]).toStrictEqual({ counted: { cash: 10200 }, leaveOut, note: 'Drawer checked' });
    expect(calls).toEqual(['close', 'print']);
    expect(screen.queryByTestId('count-error')).toBeNull();
  });

  it('8 leave out asks for and passes approval even for an exact count', async () => {
    const proof = { approvedBy: 'mgr', approvedByName: 'Sam', approval: 'proof', approvedVariance: { cash: 0 } };
    const approve = vi.fn(async () => proof);
    const { closeSession, print } = await refuse(approve);
    await ask();
    expect(approve).not.toHaveBeenCalled();
    confirm();
    await waitFor(() => expect(print).toHaveBeenCalledTimes(1));
    expect(approve).toHaveBeenCalledTimes(1);
    expect(approve).toHaveBeenCalledWith({ counted: { cash: 10000 }, leaveOut });
    expect(closeSession.mock.calls[1]![0]).toStrictEqual({ counted: { cash: 10000 }, leaveOut, ...proof });
  });

  it('F13: confirming a leave-out forwards the approver and the offline error', async () => {
    const storeUnreachable = Object.assign(new Error('x'), { code: 'network' });
    const sale = { ...first, amountMinor: 600 };
    const { closeSession, print } = await refuse(async () => ({ approvedBy: 'mgr-1', storeUnreachable }), pageError([sale]));
    enter('106.00');
    await ask();
    confirm();
    await waitFor(() => expect(print).toHaveBeenCalledTimes(1));
    expect(closeSession.mock.calls[1]![0]).toMatchObject({
      counted: { cash: 10600 }, leaveOut: [{ saleId: 'local', amountMinor: 600 }], approvedBy: 'mgr-1',
    });
    expect(closeSession.mock.calls[1]![0].storeUnreachable).toBe(storeUnreachable);
  });

  it('9 leave out can ask again after approval is not granted', async () => {
    const approve = vi.fn(async () => null);
    const { closeSession, print } = await refuse(approve);
    await ask();
    confirm();
    expect((await screen.findByTestId('count-manager-line')).textContent).toBe('Approval was not granted. The count is unchanged.');
    expect(screen.queryByTestId('count-error')).toBeNull();
    expect(closeSession).toHaveBeenCalledTimes(1);
    expect(print).not.toHaveBeenCalled();
    expect(button().disabled).toBe(false);
    await ask();
    expect(dialog().textContent).toContain('€10.00 (store order 42)');
  });

  it('10 leave out refuses an approval for a count edited while pending', async () => {
    let grant: (value: { approvedBy: string }) => void = () => {};
    const approve = vi.fn(() => new Promise<{ approvedBy: string }>((resolve) => { grant = resolve; }));
    const { closeSession, print } = await refuse(approve);
    await ask();
    confirm();
    await waitFor(() => expect(approve).toHaveBeenCalledTimes(1));
    expect(button().disabled).toBe(true);
    enter('101.00');
    await act(async () => grant({ approvedBy: 'mgr' }));
    expect((await screen.findByTestId('count-manager-line')).textContent).toBe(APPROVAL_REQUIRED_TEXT);
    expect(closeSession).toHaveBeenCalledTimes(1);
    expect(print).not.toHaveBeenCalled();
    expect(button().disabled).toBe(false);
  });

  it('11 leave out lets the hook require approval when the host has no approve', async () => {
    const { closeSession, print } = await refuse();
    closeSession.mockRejectedValueOnce(Object.assign(new Error('approval required'), { name: 'RegisterApprovalRequiredError' }));
    enter('106.00');
    await ask();
    confirm();
    expect((await screen.findByTestId('count-manager-line')).textContent).toBe(APPROVAL_REQUIRED_TEXT);
    expect(closeSession.mock.calls[1]![0]).toStrictEqual({ counted: { cash: 10600 }, leaveOut });
    expect(print).not.toHaveBeenCalled();
    expect(button().disabled).toBe(false);
  });

  it('12 leave out requires a fresh confirmation for a replacement list', async () => {
    const { closeSession, print } = await refuse();
    closeSession.mockRejectedValueOnce(pageError([second]));
    await ask();
    confirm();
    await waitFor(() => expect(countError()).toBe("A sale paid on the store's page cannot be added to this session: €3.00. You can close the register without it."));
    expect(closeSession.mock.calls[1]![0].leaveOut).toStrictEqual(leaveOut);
    expect(closeSession).toHaveBeenCalledTimes(2);
    expect(print).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByTestId('count-leave-out-confirm')).toBeNull());
    await ask();
    expect(dialog().textContent).toContain('€3.00 stays out of this close.');
    expect(dialog().textContent).not.toContain('€10.00');
    confirm();
    await waitFor(() => expect(print).toHaveBeenCalledTimes(1));
    expect(closeSession).toHaveBeenCalledTimes(3);
    expect(closeSession.mock.calls[2]![0].leaveOut).toStrictEqual([{ saleId: 'other', amountMinor: 300 }]);
  });

  it('13 leave out is absent on an ordinary close under the threshold', async () => {
    const approve = vi.fn(async () => ({ approvedBy: 'mgr' }));
    const { closeSession, print } = await renderPrinting(async () => {}, async () => {}, { varianceThreshold: 500 }, approve);
    enter('100.00');
    fireEvent.click(closeButton());
    await waitFor(() => expect(print).toHaveBeenCalledTimes(1));
    expect(approve).not.toHaveBeenCalled();
    expect(closeSession.mock.calls[0]![0]).toStrictEqual({ counted: { cash: 10000 } });
  });

  it('D2: disabled holds the leave-out button', async () => {
    const { hold } = await refuse();
    expect(button().disabled).toBe(false);
    hold(true);
    expect(button().disabled).toBe(true);
    hold(false);
    expect(button().disabled).toBe(false);
  });

  it('D3: disabled set under an open leave-out dialog starts no close from its confirm', async () => {
    const approve = vi.fn(async () => ({ approvedBy: 'mgr' }));
    const { closeSession, hold } = await refuse(approve);
    await ask();
    hold(true);
    confirm();
    // The dialog going shows that the press landed.
    await waitFor(() => expect(screen.queryByTestId('count-leave-out-confirm')).toBeNull());
    expect(approve).not.toHaveBeenCalled();
    expect(closeSession).toHaveBeenCalledTimes(1);
    hold(false);
    await ask();
    confirm();
    await waitFor(() => expect(closeSession).toHaveBeenCalledTimes(2));
    expect(approve).toHaveBeenCalledTimes(1);
  });
});

// #3532: an app holds the count while it is leaving it.
describe('disabled', () => {
  const pressable = (id: string) => !(screen.getByTestId(id) as HTMLButtonElement).disabled;

  it('D1: holds Close, back and Cancel under the same label, and starts no close', async () => {
    const approve = vi.fn(async () => ({ approvedBy: 'mgr' }));
    const { closeSession, hold } = await renderPrinting(async () => {}, undefined, { varianceThreshold: 500 }, approve, { onCancel: vi.fn() });
    const ids = ['count-close', 'count-back', 'count-cancel'];
    enter('1.00');
    const label = closeButton().textContent;
    expect(ids.map(pressable)).toEqual([true, true, true]);
    hold(true);
    expect(ids.map(pressable)).toEqual([false, false, false]);
    expect(closeButton().textContent).toBe(label);
    fireEvent.click(closeButton());
    await act(async () => {});
    expect(approve).not.toHaveBeenCalled();
    expect(closeSession).not.toHaveBeenCalled();
    hold();
    fireEvent.click(closeButton());
    await waitFor(() => expect(closeSession).toHaveBeenCalledTimes(1));
    expect(approve).toHaveBeenCalledTimes(1);
  });

  it('D4: keeps the typed count, which closes once it is false again', async () => {
    const { closeSession, hold } = await renderPrinting(async () => {});
    enter('100.00');
    hold(true);
    expect(amount()).toBe('100.00');
    hold(false);
    expect(amount()).toBe('100.00');
    fireEvent.click(closeButton());
    await waitFor(() => expect(closeSession).toHaveBeenCalledTimes(1));
    expect(closeSession).toHaveBeenCalledWith({ counted: { cash: 10000 } });
  });

  it('D5: a close already running still reads Closing…', async () => {
    let finish: () => void = () => {};
    const { closeSession, hold } = await renderPrinting(() => new Promise<void>((resolve) => { finish = resolve; }));
    enter('100.00');
    fireEvent.click(closeButton());
    await waitFor(() => expect(closeSession).toHaveBeenCalledTimes(1));
    expect(closeButton().textContent).toBe('Closing…');
    hold(true);
    expect(closeButton().textContent).toBe('Closing…');
    await act(async () => finish());
    await waitFor(() => expect(closeButton().textContent).toBe('Close register'));
    expect(closeButton().disabled).toBe(true);
  });
});

it('with onPrint, Close & print closes then prints', async () => {
  const { calls, closeSession, print } = await renderPrinting(async () => {}, async () => {});
  expect(closeButton().textContent).toBe('Close & print');
  enter('100.00');
  fireEvent.click(closeButton());
  await waitFor(() => expect(print).toHaveBeenCalledTimes(1));
  expect(closeSession).toHaveBeenCalledWith({ counted: { cash: 10000 } });
  expect(calls).toEqual(['close', 'print']);
  cleanup();
  await db.remove();
  db = await createRegisterDb();
  await renderCounting();
  expect(closeButton().textContent).toBe('Close register');
}, 20_000);

it('with onPrint, a failed close prints nothing and a failed print shows the error', async () => {
  const failed = await renderPrinting(async () => { throw new Error('Store unreachable'); }, async () => {});
  enter('100.00');
  fireEvent.click(closeButton());
  await waitFor(() => expect(screen.getByTestId('count-error')).toBeTruthy());
  expect(failed.calls).toEqual(['close']);
  cleanup();
  await db.remove();
  db = await createRegisterDb();
  const jammed = await renderPrinting(async () => {}, async () => { throw new Error('Printer jammed'); });
  enter('100.00');
  fireEvent.click(closeButton());
  await waitFor(() => expect(screen.getByTestId('count-error').textContent).toContain('Printer jammed'));
  expect(jammed.calls).toEqual(['close', 'print']);
}, 20_000);

it('an approved close prints too', async () => {
  const approve = vi.fn(async () => ({ approvedBy: 'mgr-1' }));
  const { calls } = await renderPrinting(async () => {}, async () => {}, { varianceThreshold: 500 }, approve);
  enter('1.00');
  fireEvent.click(closeButton());
  await waitFor(() => expect(calls).toEqual(['close', 'print']));
  expect(approve).toHaveBeenCalledTimes(1);
}, 20_000);

// #1096: `failureText` replaces the store's message for a failed close or Back to selling only;
// the host's `approve` and `onPrint` failures and the approval-required refusal keep their own.
// Without the prop the raw message shows: 'shows RegisterTenderInProgressError as its own message on Close'.
const FAILURE = 'Could not save the count — try again';
async function renderFailing(actions: Partial<Register['actions']>, extra?: Partial<RegisterCountProps>,
  overrides?: Parameters<typeof RegisterHarness>[0]['overrides']) {
  const session = await seedSession(db, 10000);
  await (await db.register_sessions.findOne(session.id).exec())?.incrementalPatch({ status: 'counting' });
  render(
    <RegisterHarness db={db} overrides={overrides}>
      {(register) => (
        <RegisterCount register={{ ...register, actions: { ...register.actions, ...actions } }} currency="EUR"
          failureText={FAILURE} {...extra} />
      )}
    </RegisterHarness>,
  );
  await waitFor(() => expect(screen.getByTestId('register-count')).toBeTruthy());
}
const countError = () => screen.getByTestId('count-error').textContent;

it('T1: with failureText, a failed close shows exactly the failureText', async () => {
  const closeSession = vi.fn(async () => { throw new Error('HTTP 500'); });
  await renderFailing({ closeSession: closeSession as unknown as Register['actions']['closeSession'] });
  enter('100.00');
  fireEvent.click(closeButton());
  await waitFor(() => expect(countError()).toBe(FAILURE));
  expect(closeSession).toHaveBeenCalledTimes(1);
});

it('T1b: with failureText, a failed Back to selling shows exactly the failureText', async () => {
  const backToSelling = vi.fn(async () => { throw new Error('HTTP 500'); });
  await renderFailing({ backToSelling });
  fireEvent.click(screen.getByTestId('count-back'));
  await waitFor(() => expect(countError()).toBe(FAILURE));
  expect(backToSelling).toHaveBeenCalledTimes(1);
});

it("T3: with failureText, approve's own failure shows its message", async () => {
  const approve = vi.fn(async () => { throw new Error('Store refused'); });
  await renderFailing({}, { approve }, { varianceThreshold: 500 });
  enter('1.00');
  fireEvent.click(closeButton());
  await waitFor(() => expect(countError()).toBe('Store refused'));
  expect(approve).toHaveBeenCalledTimes(1);
});

it("T4: with failureText, onPrint's failure after a close shows its message", async () => {
  const closeSession = vi.fn(async () => {});
  const onPrint = vi.fn(async () => { throw new Error('Printer offline'); });
  await renderFailing({ closeSession: closeSession as unknown as Register['actions']['closeSession'] }, { onPrint });
  enter('100.00');
  fireEvent.click(closeButton());
  await waitFor(() => expect(countError()).toBe('Printer offline'));
  expect(closeSession).toHaveBeenCalledTimes(1);
});

it('T5: with failureText, an approval-required rejection from closeSession shows the refusal copy', async () => {
  const refused = Object.assign(new Error('approval required'), { name: 'RegisterApprovalRequiredError' });
  const closeSession = vi.fn(async () => { throw refused; });
  await renderFailing({ closeSession: closeSession as unknown as Register['actions']['closeSession'] });
  enter('100.00');
  fireEvent.click(closeButton());
  await waitFor(() => expect(screen.getByTestId('count-manager-line').textContent).toBe(APPROVAL_REQUIRED_TEXT));
  expect(screen.queryByTestId('count-error')).toBeNull();
  expect(screen.queryByText(FAILURE)).toBeNull();
});

it("T6: with failureText, the hook's sale-in-progress refusal shows its own message", async () => {
  await renderFailing({}, undefined, { tenderInProgress: true });
  enter('100.00');
  fireEvent.click(closeButton());
  await waitFor(() => expect(countError()).toBe('Finish or cancel the sale in progress first.'));
  expect(screen.queryByText(FAILURE)).toBeNull();
  expect(await db.register_sessions.find({ selector: { status: 'closed' } }).exec()).toHaveLength(0);
});

// #1086: the count reads the store's money format; its prefills, Clear and keypad write its decimal separator.
describe('the count in the store money format', () => {
  const DOT = { decimalSeparator: '.', thousandSeparator: ',' };
  const COMMA = { decimalSeparator: ',', thousandSeparator: '.' };
  const mount = async (format: typeof COMMA, currency = 'EUR', counted?: Record<string, number>) => {
    const closeSession = vi.fn(async (_input: CloseInput) => {});
    const session = await seedSession(db, 10000);
    await (await db.register_sessions.findOne(session.id).exec())?.incrementalPatch({ status: 'counting', ...(counted ? { counted } : {}) });
    render(
      <MoneyFormatProvider format={format}>
        <RegisterHarness db={db}>
          {/* Mounted once the session is read, as its callers do, so a persisted count can prefill. */}
          {(register) => register.session && (
            <RegisterCount register={{ ...register, actions: { ...register.actions, closeSession: closeSession as unknown as Register['actions']['closeSession'] } }}
              currency={currency} />
          )}
        </RegisterHarness>
      </MoneyFormatProvider>,
    );
    await waitFor(() => expect(screen.getByTestId('register-count')).toBeTruthy());
    return { session, closeSession };
  };
  const closesWith = async (closeSession: ReturnType<typeof vi.fn>, counted: Record<string, number>) => {
    expect(closeButton().disabled).toBe(false);
    fireEvent.click(closeButton());
    await waitFor(() => expect(closeSession).toHaveBeenCalledTimes(1));
    expect(closeSession.mock.calls[0]![0].counted).toEqual(counted);
  };

  it('RC1: COMMA counts a grouped cash amount', async () => {
    const { closeSession } = await mount(COMMA);
    enter('1.234,50');
    await closesWith(closeSession, { cash: 123450 });
  }, 20_000);

  it.each([
    ['RC2', COMMA, 'EUR', '1.234.56'],
    ['RC3', DOT, 'KWD', '0,500'],
  ] as const)('%s: %j in %s refuses %j', async (_id, format, currency, text) => {
    await mount(format, currency);
    enter(text);
    expect(closeButton().disabled).toBe(true);
  }, 20_000);

  it('RC4: COMMA, KWD: the keypad types the comma, and 1,500 counts 1500', async () => {
    const { closeSession } = await mount(COMMA, 'KWD');
    expect(screen.getByTestId('count-key-decimal').textContent).toBe(',');
    for (const name of ['1', 'decimal', '5', '0', '0']) key(name);
    expect(amount()).toBe('1,500');
    await closesWith(closeSession, { cash: 1500 });
  }, 20_000);

  it('RC5: COMMA resumes a persisted count in its separator', async () => {
    await mount(COMMA, 'EUR', { cash: 1250 });
    await waitFor(() => expect(amount()).toBe('12,50'));
  }, 20_000);

  it('RC6: COMMA counts a grouped other tender', async () => {
    const { session, closeSession } = await mount(COMMA);
    await sale('order-1', session.id, [{ method: 'external', amountMinor: 2200 }]);
    await openTenders();
    await waitFor(() => expect(screen.getByTestId('count-tender-external')).toBeTruthy());
    enter('100');
    fireEvent.change(screen.getByTestId('count-tender-external'), { target: { value: '1.234,50' } });
    await closesWith(closeSession, { cash: 10000, external: 123450 });
  }, 20_000);

  it('RC7: COMMA, Clear writes 0,00 and the next key starts fresh', async () => {
    const { closeSession } = await mount(COMMA);
    openTiles();
    fireEvent.click(screen.getByTestId('count-clear'));
    expect(amount()).toBe('0,00');
    key('5');
    expect(amount()).toBe('5');
    await closesWith(closeSession, { cash: 500 });
  }, 20_000);
});

it.each<[string, string[] | undefined]>([['D14', ['r']], ['D14', []], ['D15', undefined]])(
  '%s forwards approvedRefundIds only when supplied (%j)', async (_, ids) => {
    const { closeSession } = await renderSpied(async () => ({ approvedBy: 'm1', ...(ids === undefined ? {} : { approvedRefundIds: ids }) }));
    enter('1.00');
    fireEvent.click(closeButton());
    await waitFor(() => expect(closeSession).toHaveBeenCalledTimes(1));
    if (ids === undefined) expect(closeSession.mock.calls[0][0]).not.toHaveProperty('approvedRefundIds');
    else expect(closeSession.mock.calls[0][0]).toHaveProperty('approvedRefundIds', ids);
  });
