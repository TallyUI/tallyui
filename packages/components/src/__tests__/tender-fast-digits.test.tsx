import { useCallback } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { formatMoney, paymentMethodOf } from '@tallyui/core';
import { useBarcodeScanner, type TenderAction } from '@tallyui/pos';
import { READ_AS_SCAN_CHECK } from '../sale/entry-limits';
import { Tender } from '../sale/tender';
import { useTender } from '../sale/use-tender';
import { blue, pricing, SaleHarness, sale, traits } from './sale-harness';

const SCAN = '9780201379624';
const FAST_LAST = [120, 120, 10];
const methods = [paymentMethodOf('cash'), paymentMethodOf('external')];
const id = (name: string) => screen.getByTestId(name);
const money = (amount: number) => formatMoney({ amount, currency: 'EUR' }) ?? '';
const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
const press = (name: string) => fireEvent.click(id(name));
const setBalance = (minor: number) => act(() => sale.setUnitPrice(sale.order.lineItems[0].id, minor));
const writes: (string | undefined)[] = [];
let tender: ReturnType<typeof useTender>;

beforeEach(() => { vi.useFakeTimers(); writes.length = 0; });
afterEach(() => { cleanup(); vi.useRealTimers(); });

function Scanner({ every }: { every?: boolean }) {
  useBarcodeScanner({ onScan: () => {}, gapRule: every ? 'every' : undefined });
  return null;
}

function Pane({ show, beforeTake }: { show: boolean; beforeTake?: () => Promise<boolean> }) {
  tender = useTender(sale, methods);
  const { dispatch } = tender;
  const record = useCallback((action: TenderAction) => {
    if (action.type === 'key') writes.push(window.event?.type);
    dispatch(action);
  }, [dispatch]);
  return show ? <Tender sale={sale} methods={methods} tender={{ ...tender, dispatch: record }} beforeTake={beforeTake} percentSplit /> : null;
}

function mountPane(beforeTake?: () => Promise<boolean>) {
  const tree = (show: boolean) => <SaleHarness settings={{ ...pricing, taxRatesPpm: { default: 0 } }}>
    {() => <Pane show={show} beforeTake={beforeTake} />}
  </SaleHarness>;
  const root = render(tree(true));
  act(() => sale.add(blue, traits));
  setBalance(1700);
  act(() => sale.startTender('cash'));
  return (show: boolean) => root.rerender(tree(show));
}

function start(scanner: 'on' | 'every' | 'off' = 'on') {
  const hook = scanner === 'off' ? null : render(<Scanner every={scanner === 'every'} />);
  mountPane();
  return hook;
}

/** `madeAt`, in Date.now() time, is for a key that a busy page handles late. */
function down(key: string, target: Element = id('tender-pane'), madeAt?: number) {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
  if (madeAt !== undefined) Object.defineProperty(event, 'timeStamp', { value: performance.now() - (Date.now() - madeAt) });
  act(() => { target.dispatchEvent(event); });
  return !event.defaultPrevented;
}

function type(digits: string, gaps = [10], target?: Element) {
  [...digits].forEach((key, index) => {
    if (index) wait(gaps[index - 1] ?? gaps[0]);
    down(key, target);
  });
}

function scan(digits = SCAN, target?: Element) {
  type(digits, [10], target);
  wait(10);
  down('Enter', target);
}

function entry(minor: number, message?: string) {
  expect(id('tender-entry-amount').textContent).toBe(money(minor));
  expect(screen.queryAllByRole('alert').map(alert => alert.textContent)).toEqual(message ? [message] : []);
}

function restored(minor: number) {
  entry(minor, READ_AS_SCAN_CHECK);
  expect(id('tender-entry-scanned').textContent).toBe(READ_AS_SCAN_CHECK);
  expect(id('tender-take').textContent).toContain(money(minor));
  expect(id('tender-take').getAttribute('aria-disabled')).not.toBe('true');
}

function paid() {
  expect(sale.order.payments).toHaveLength(1);
  expect(sale.order.payments[0]).toMatchObject({ method: 'cash', amountMinor: 1700, tenderedMinor: 5000, changeMinor: 3300 });
}

function shifted(code: string, enter = true) {
  for (const key of code) {
    if (/[A-Z]/.test(key)) down('Shift');
    down(key);
    wait(10);
  }
  if (enter) down('Enter');
  wait(150);
}

it('NC1: Shift before each capital leaves the balance in place', () => {
  start();
  shifted('SKU-BLUE-X42');
  restored(1700);
});

it('NC2: Shift before each capital leaves the typed amount in place', () => {
  start();
  type('1000', [200]);
  wait(500);
  shifted('SKU-BLUE-X42');
  restored(1000);
});

it('NC3: mixed codes keep the balance or the earlier amount and Shift releases no digits', () => {
  for (const code of ['ABC-12X4567', '1234A5678', 'TSHIRT-RED-1', 'P-12345-X99']) {
    for (const minor of [1700, 1000]) {
      start();
      if (minor === 1000) type('1000', [200]);
      wait(500);
      const before = writes.length;
      shifted(code);
      restored(minor);
      expect(writes.length - before).toBe(code === '1234A5678' ? 1 : 0);
      cleanup();
    }
  }
});

it('NB1: a leading letter keeps all four earlier digits, including a waiting last zero', () => {
  for (const gaps of [[200], [120], FAST_LAST]) {
    start();
    type('1000', gaps);
    if (gaps === FAST_LAST) vi.setSystemTime(Date.now() + 500);
    else wait(500);
    scan('A97802013796');
    restored(1000);
    cleanup();
  }
});

it('NB2: a leading letter keeps the cash handed over', () => {
  start();
  type('5000', [200]);
  wait(500);
  scan('A97802013796');
  entry(5000, READ_AS_SCAN_CHECK);
});

it('NB3: a leading letter keeps the typed percentage', () => {
  start();
  press('tender-split-chip');
  press('tender-percent');
  type('25', [200]);
  wait(500);
  scan('A97802013796');
  restored(425);
  expect(tender.state).toMatchObject({ entryMode: 'percent', entryMinor: 25 });
});

it('NB4: a scan starting during Take keeps the amount when approval is declined after key three', async () => {
  let approve!: (value: boolean) => void;
  render(<Scanner />);
  mountPane(() => new Promise<boolean>(resolve => { approve = resolve; }));
  type('1000', [200]);
  wait(500);
  press('tender-take');
  type(SCAN.slice(0, 3));
  await act(async () => { approve(false); });
  wait(10);
  scan(SCAN.slice(3));
  restored(1000);
  expect(sale.order.payments).toHaveLength(0);
});

it('NB5: the first scan after a quiet remount keeps the displayed entry', () => {
  render(<Scanner />);
  const show = mountPane();
  type('1000', [200]);
  show(false);
  show(true);
  wait(500);
  const displayed = id('tender-entry-amount').textContent;
  scan('A97802013796');
  expect(id('tender-entry-amount').textContent).toBe(displayed);
  expect(id('tender-entry-scanned').textContent).toBe(READ_AS_SCAN_CHECK);
});

it('NM1: digits after Backspace at key nine leave the correction alone', () => {
  start();
  type(SCAN.slice(0, 9));
  wait(10);
  down('Backspace');
  const corrected = tender.state.entryMinor;
  entry(corrected);
  wait(10);
  scan(SCAN.slice(9));
  wait(150);
  entry(corrected);
});

it('NM2: Backspace at key seven keeps the correction and the scan is reported', () => {
  start();
  type(SCAN.slice(0, 7));
  wait(10);
  down('Backspace');
  const corrected = tender.state.entryMinor;
  entry(corrected);
  wait(10);
  scan(SCAN.slice(7));
  wait(150);
  entry(corrected, READ_AS_SCAN_CHECK);
});

it('NM3: Enter at key eight or ten does not release the rest of the scan', () => {
  for (const count of [8, 10]) {
    start();
    scan(SCAN.slice(0, count));
    wait(10);
    scan(SCAN.slice(count));
    wait(150);
    restored(1700);
    cleanup();
  }
});

it('NM4: pressing another method after key four keeps that method and the pre-scan amount', () => {
  for (const minor of [1700, 1000]) {
    start();
    if (minor === 1000) type('1000', [200]);
    wait(200);
    type(SCAN.slice(0, 4));
    const tile = id('tender-method-external');
    fireEvent.pointerDown(tile);
    fireEvent.pointerUp(tile);
    fireEvent.click(tile);
    wait(10);
    scan(SCAN.slice(4));
    entry(minor, READ_AS_SCAN_CHECK);
    expect(id('tender-method-external').getAttribute('aria-selected')).toBe('true');
    expect(tender.state.methodId).toBe('external');
    cleanup();
  }
});

it('NM5: a single final digit after eight capitals reports a scan without Enter', () => {
  for (const minor of [1700, 1000]) {
    start();
    if (minor === 1000) type('1000', [200]);
    wait(500);
    shifted('ABCDEFGH1', false);
    restored(minor);
    cleanup();
  }
});

it('NG1: without the hook every digit after the letters is typed without a message', () => {
  start('off');
  shifted('ABCDEFGH1234', false);
  entry(1234);
  expect(writes).toHaveLength(4);
});

it('NG2: letters alone leave the entry alone without reporting a scan', () => {
  start();
  shifted('ABCDEFGHIJ', false);
  entry(1700);
});

it('NG3: two scans ending with Enter 100 ms apart leave the entry ready for typing', () => {
  for (const minor of [1700, 1000]) {
    start();
    if (minor === 1000) type('1000', [200]);
    wait(500);
    scan();
    restored(minor);
    wait(100);
    scan();
    restored(minor);
    wait(100);
    down('7');
    wait(150);
    entry(minor === 1700 ? 7 : 10007);
    cleanup();
  }
});

it('NO1: a scan with one leading digit restores the untouched balance', () => {
  start();
  shifted('5KG-FLOUR-BAG');
  restored(1700);
});

it('NO2: a scan with one leading digit restores the typed amount', () => {
  start();
  type('1000', [200]);
  wait(500);
  shifted('5KG-FLOUR-BAG');
  restored(1000);
});

it('NO3: a leading digit followed by letters and signs restores either entry with or without Enter', () => {
  for (const code of ['1ABCDEFGH', '3PACK-SOAP', '4XL-TSHIRT-RED', '7UP-LEMON-CAN']) {
    for (const enter of [true, false]) {
      for (const minor of [1700, 1000]) {
        start();
        if (minor === 1000) type('1000', [200]);
        wait(500);
        shifted(code, enter);
        restored(minor);
        cleanup();
      }
    }
  }
});

it('NO4: a 30 ms gap between leading digits restores the balance without Enter', () => {
  start();
  type('1');
  wait(30);
  type('2abcdefgh');
  wait(150);
  restored(1700);
});

it('NO5: without the hook the leading digit is typed without a message', () => {
  start('off');
  shifted('1ABCDEFGH', false);
  entry(1);
});

it('NO6: letters starting 200 ms after a typed digit leave it in place without a message', () => {
  start();
  type('5');
  wait(200);
  shifted('ABCDEFGHIJ', false);
  entry(5);
});

const part = (code: string) => [...code].forEach(key => {
  if (/[A-Z]/.test(key)) down('Shift');
  down(key);
  wait(10);
});

it('NP1: a 30 ms gap after the leading digit restores the balance, also with another before the last four keys', () => {
  for (const again of [false, true]) {
    start();
    type('5');
    wait(30);
    part('KG-FLOUR');
    if (again) wait(20);
    shifted('-BAG');
    restored(1700);
    cleanup();
  }
});

it('NP2: a 30 ms gap after the leading digit restores the typed amount', () => {
  start();
  type('1000', [200]);
  wait(500);
  type('5');
  wait(30);
  shifted('KG-FLOUR-BAG');
  restored(1000);
});

it('NP3: 30 ms gaps around the second digit restore either entry without Enter', () => {
  for (const minor of [1700, 1000]) {
    start();
    if (minor === 1000) type('1000', [200]);
    wait(500);
    type('12a', [30]);
    wait(10);
    shifted('bcdefgh', false);
    restored(minor);
    cleanup();
  }
});

it('NP4: a pane mounted during a scan with one leading digit keeps the typed amount', () => {
  for (const count of [1, 4, 7]) {
    render(<Scanner />);
    const show = mountPane();
    type('1000', [200]);
    wait(500);
    part('5KG-FLOUR-BAG'.slice(0, count));
    show(false);
    show(true);
    shifted('5KG-FLOUR-BAG'.slice(count));
    restored(1000);
    cleanup();
  }
});

it('NP5: a pane mounted before the capital of a mixed code types none of the digits after it', () => {
  render(<Scanner />);
  const show = mountPane();
  type('1000', [200]);
  wait(500);
  part('1234');
  show(false);
  show(true);
  shifted('A5678');
  restored(1000);
});

it('NP6: the first digit typed after a quiet remount is typed without a message', () => {
  render(<Scanner />);
  const show = mountPane();
  type('1000', [200]);
  wait(500);
  show(false);
  show(true);
  wait(500);
  down('5');
  wait(150);
  entry(10005);
});

it('NP7: a scan that starts while the pane is hidden keeps the amount typed before', () => {
  for (const code of ['5KG-FLOUR-BAG', SCAN]) {
    render(<Scanner />);
    const show = mountPane();
    type('1000', [200]);
    wait(500);
    show(false);
    wait(500);
    // The pane is not there to take these keys.
    type(code.slice(0, 4), [10], document.body);
    wait(10);
    show(true);
    shifted(code.slice(4));
    restored(1000);
    cleanup();
  }
});

it('A: the last zero arrives in a change event', () => {
  start();
  type('5000', FAST_LAST);
  wait(149);
  entry(500);
  wait(1);
  entry(5000);
  expect(writes).toEqual(['keydown', 'keydown', 'keydown', 'change']);
});

it('B: the folded rule holds the second digit and both slow digits', () => {
  start();
  type('5000', [10, 120, 120]);
  wait(0);
  entry(5000);
});

it('C: every releases the second digit before the third reaches the pane', () => {
  start('every');
  type('5000', [10, 120, 120]);
  entry(5000);
});

it('D: pointerdown hands over the last digit before Take', () => {
  start();
  type('5000', FAST_LAST);
  wait(10);
  fireEvent.pointerDown(id('tender-take'));
  entry(5000);
  press('tender-take');
  paid();
});

it('D1: a tap on the pane during a scan keeps the untouched balance', () => {
  start();
  type(SCAN.slice(0, 4));
  fireEvent.pointerDown(id('tender-pane'));
  wait(10);
  scan(SCAN.slice(4));
  restored(1700);
});

it('D2: a tap on the pane during a scan keeps the amount typed before it', () => {
  start();
  type('1000', [200]);
  wait(200);
  type(SCAN.slice(0, 4));
  fireEvent.pointerDown(id('tender-pane'));
  wait(10);
  scan(SCAN.slice(4));
  restored(1000);
});

it('D3: Space after the first scan digit leaves the balance in place', () => {
  start();
  down(SCAN[0]);
  wait(60);
  down(' ');
  wait(60);
  scan(SCAN.slice(1));
  restored(1700);
});

it('D4: a scan keeps the correction made by Backspace after the fifth digit', () => {
  start();
  type(SCAN.slice(0, 5));
  wait(10);
  down('Backspace');
  const corrected = tender.state.entryMinor;
  entry(corrected);
  wait(10);
  scan(SCAN.slice(5));
  entry(corrected, READ_AS_SCAN_CHECK);
});

it('D5: a scan keeps the quick amount pressed after the fourth digit', () => {
  start();
  type(SCAN.slice(0, 4));
  const chip = id('tender-quick-2000');
  fireEvent.pointerDown(chip);
  fireEvent.pointerUp(chip);
  fireEvent.click(chip);
  wait(10);
  scan(SCAN.slice(4));
  entry(2000, READ_AS_SCAN_CHECK);
});

it('D6: remounting the pane after the fourth scan digit keeps the balance', () => {
  render(<Scanner />);
  const show = mountPane();
  type(SCAN.slice(0, 4));
  show(false);
  show(true);
  wait(10);
  scan(SCAN.slice(4));
  expect(id('tender-entry-amount').textContent).toBe(money(1700));
});

it('E: Backspace deletes the late digit', () => {
  start();
  type('5009', FAST_LAST);
  wait(120);
  down('Backspace');
  wait(150);
  entry(500);
});

it('F: a scan restores untouched cash that still follows the balance', () => {
  start();
  scan();
  wait(150);
  restored(1700);
  expect(tender.state.entryDirty).toBe(false);
  setBalance(2100);
  entry(2100);
  expect(id('tender-take').textContent).toContain(money(2100));
});

it('G: the entry before the first scan digit stands', () => {
  const hook = start();
  type('12', [120]);
  wait(500);
  scan();
  restored(12);
  expect(tender.state.entryDirty).toBe(true);

  // The hook can start listening a digit late. The next unblocked digit belongs to the same run.
  hook!.unmount();
  wait(500);
  down(SCAN[0]);
  render(<Scanner />);
  wait(10);
  scan(SCAN.slice(1));
  restored(12);
});

it('H: eight digits suffice for a scan', () => {
  start();
  scan('12345678');
  restored(1700);
  expect(tender.state.entryDirty).toBe(false);
});

it('I: a short run arrives whole 150 ms after the last digit', () => {
  start();
  type('12345');
  wait(149);
  entry(1);
  wait(1);
  entry(12345);
  cleanup();

  // A non-digit latches the hook with the first digit, so both digits reach sendKey together.
  start();
  type('x12');
  entry(1700);
  wait(150);
  entry(12);
  press('tender-method-external');
  press('tender-quick-balance');
  type('x34');
  wait(150);
  entry(170034);

  // On cash the chip follows a smaller balance. Start from the displayed figure just once.
  press('tender-quick-balance');
  press('tender-method-cash');
  setBalance(1600);
  entry(1600);
  type('x56');
  wait(150);
  entry(160056);
  expect(tender.state.entryBefore).toMatchObject({ entryMinor: 1700, entryShare: true });
});

it('J: a slow digit after the scan replaces untouched cash and clears the alert', () => {
  start();
  scan();
  restored(1700);
  wait(120);
  down('7');
  wait(150);
  entry(7);
});

it('K: a chip, method, keypad digit or Back clears the alert', () => {
  for (const action of ['tender-quick-2000', 'tender-method-external', 'tender-keypad-key-4', 'Back']) {
    start();
    scan();
    restored(1700);
    if (action === 'Back') {
      fireEvent.click(screen.getByRole('button', { name: 'Back' }));
      expect(screen.queryByTestId('tender-pane')).toBeNull();
    } else {
      press(action);
      entry(action === 'tender-quick-2000' ? 2000 : action === 'tender-method-external' ? 1700 : 4);
      if (action === 'tender-method-external') expect(tender.state.methodId).toBe('external');
    }
    expect(screen.queryByTestId('tender-entry-scanned')).toBeNull();
    cleanup();
  }
});

it('L: an earlier refusal is the only message', () => {
  start();
  for (const digit of SCAN) press(`tender-keypad-key-${digit}`);
  const message = 'That number is too large. Clear it to type an amount.';
  entry(0, message);
  scan();
  entry(0, message);
  expect(tender.state.entryRefused).toBe(true);
  expect(id('tender-take').textContent).toContain(money(0));
});

it('M: a scan leaves 25 percent and its cash amount in place', () => {
  start();
  press('tender-split-chip');
  press('tender-percent');
  press('tender-percent-25');
  scan();
  restored(425);
  expect(tender.state).toMatchObject({ entryMode: 'percent', entryMinor: 25, entryShare: true });
});

it('N: without the hook every digit goes straight into the entry', () => {
  start('off');
  type('5000', FAST_LAST);
  entry(5000);
  cleanup();
  start('off');
  scan();
  entry(0, 'That number is too large. Clear it to type an amount.');
  expect(tender.state.entryRefused).toBe(true);
  cleanup();
  start('off');
  scan('12345678');
  entry(12345678);
  wait(150);
  entry(12345678);
});

function focusTake() {
  const take = id('tender-take');
  act(() => take.focus());
  expect(document.activeElement).toBe(take);
  type('5000', FAST_LAST, take);
}

function activate(key: string) {
  const target = id('tender-take');
  expect(document.activeElement).toBe(target);
  const allowed = down(key, target);
  // jsdom leaves the browser's default click on a native button to the test.
  if (allowed && target.tagName === 'BUTTON' && key === 'Enter') fireEvent.click(target);
  act(() => { fireEvent.keyUp(target, { key }); });
  if (allowed && target.tagName === 'BUTTON' && key === ' ') fireEvent.click(target);
  return allowed;
}

it('O: a fast Enter or Space releases the digit and only the next Enter takes it', () => {
  // Also let the hook go after it held the digit, so it cannot hide a missing guard on the press.
  for (const key of ['Enter', ' ']) for (const listening of [true, false]) {
    const hook = start();
    focusTake();
    if (!listening) hook!.unmount();
    wait(10);
    expect(activate(key)).toBe(false);
    expect(sale.order.payments).toEqual([]);
    entry(5000);
    wait(200);
    activate('Enter');
    paid();
    cleanup();
  }
});

it('P: Enter after 200 ms takes the whole amount on its first press', () => {
  start();
  focusTake();
  wait(200);
  entry(5000);
  activate('Enter');
  paid();
});

it('Q: recording cash after a scan marks the planned line paid at the same entry amount', () => {
  start();
  setBalance(2000);
  const lineId = sale.order.lineItems[0].id;
  act(() => {
    tender.dispatch({ type: 'set-plan', balanceMinor: 2000, plan: { kind: 'items', lineIds: [lineId], firstMinor: 1000, ways: 1, from: 0, before: [] } });
  });
  scan();
  entry(1000, READ_AS_SCAN_CHECK);
  act(() => { sale.addTender({ method: 'cash', amountMinor: 1000 }); });
  expect(tender.state.linesPaidBy[lineId]).toEqual(['cash']);
  entry(1000);
});

it('R: cancelling cash after a scan clears the planned line’s payment at the same entry amount', () => {
  start();
  setBalance(2000);
  const lineId = sale.order.lineItems[0].id;
  act(() => {
    tender.dispatch({ type: 'set-plan', balanceMinor: 2000, plan: { kind: 'items', lineIds: [lineId], firstMinor: 1000, ways: 1, from: 0, before: [] } });
  });
  act(() => { sale.addTender({ method: 'cash', amountMinor: 1000 }); });
  expect(tender.state.linesPaidBy[lineId]).toEqual(['cash']);
  scan();
  entry(1000, READ_AS_SCAN_CHECK);
  press(`tender-leg-${sale.order.payments[0].id}-void`);
  expect(tender.state.linesPaidBy[lineId]).toBeUndefined();
  entry(1000);
});

it('S: recording cash during a scan marks the planned line paid when the entry is restored', () => {
  start();
  setBalance(2000);
  const lineId = sale.order.lineItems[0].id;
  act(() => {
    tender.dispatch({ type: 'set-plan', balanceMinor: 2000, plan: { kind: 'items', lineIds: [lineId], firstMinor: 1000, ways: 1, from: 0, before: [] } });
  });
  down(SCAN[0]);
  act(() => { sale.addTender({ method: 'cash', amountMinor: 1000 }); });
  wait(10);
  scan(SCAN.slice(1));
  expect(tender.state.linesPaidBy[lineId]).toEqual(['cash']);
  expect(id('tender-entry-amount').textContent).toBe(money(1000));
});

it('T: two scans 100 ms apart restore untouched cash', () => {
  start();
  scan();
  wait(100);
  scan();
  restored(1700);
});

it('T2: two scans 100 ms apart restore the amount typed before them', () => {
  start();
  type('1000', [200]);
  wait(500);
  scan();
  wait(100);
  scan();
  restored(1000);
});

it('U: a letter and a late second digit restore untouched cash', () => {
  start();
  type('A' + SCAN[0]);
  wait(100);
  scan(SCAN.slice(1));
  restored(1700);
});

it('V: a late second digit keeps the entry from before the first digit', () => {
  start();
  down(SCAN[0]);
  wait(100);
  scan(SCAN.slice(1));
  restored(1700);
});

it('W: every restores untouched cash after a 40 ms gap before the fifth digit', () => {
  start('every');
  type(SCAN.slice(0, 4));
  wait(40);
  scan(SCAN.slice(4));
  restored(1700);
});

it('X: a payment landing during a scan leaves the remaining balance in the entry', async () => {
  let approve!: (value: boolean) => void;
  render(<Scanner />);
  mountPane(() => new Promise<boolean>(resolve => { approve = resolve; }));
  type('1000', [200]);
  wait(500);
  press('tender-take');
  type(SCAN.slice(0, 3));
  expect(sale.order.payments).toHaveLength(0);
  entry(1000);
  await act(async () => { approve(true); });
  expect(sale.order.payments).toMatchObject([{ method: 'cash', amountMinor: 1000 }]);
  entry(700);
  wait(10);
  scan(SCAN.slice(3));
  entry(700, READ_AS_SCAN_CHECK);
});

it('Y: remounting after a scan marks the planned line paid for cash recorded while away', () => {
  render(<Scanner />);
  const show = mountPane();
  setBalance(2000);
  const lineId = sale.order.lineItems[0].id;
  act(() => {
    tender.dispatch({ type: 'set-plan', balanceMinor: 2000, plan: { kind: 'items', lineIds: [lineId], firstMinor: 1000, ways: 1, from: 0, before: [] } });
  });
  scan();
  entry(1000, READ_AS_SCAN_CHECK);
  show(false);
  act(() => { sale.addTender({ method: 'cash', amountMinor: 1000 }); });
  expect(tender.state.linesPaidBy[lineId]).toBeUndefined();
  show(true);
  expect(tender.state.linesPaidBy[lineId]).toEqual(['cash']);
  entry(1000);
});

it('Z1: a scan after Enter on Take restores the remaining balance', () => {
  start();
  const take = id('tender-take');
  act(() => take.focus());
  type('1000', [200], take);
  wait(100);
  activate('Enter');
  expect(sale.order.payments).toMatchObject([{ method: 'cash', amountMinor: 1000 }]);
  wait(100);
  scan();
  restored(700);
});

it('Z2: a scan after clicking Take restores the remaining balance', () => {
  start();
  type('1000', [200]);
  wait(100);
  fireEvent.pointerDown(id('tender-take'));
  press('tender-take');
  expect(sale.order.payments).toMatchObject([{ method: 'cash', amountMinor: 1000 }]);
  wait(40);
  scan();
  restored(700);
});

it('Z3: a scan after two Backspaces restores the corrected amount', () => {
  start();
  type('1000', [200]);
  wait(100);
  down('Backspace');
  wait(100);
  down('Backspace');
  wait(100);
  scan();
  restored(10);
});

/** The pane beside a listening scanner hook; `again` mounts the pane again with no key between. */
function busyPane(typed = '1000') {
  render(<Scanner />);
  const show = mountPane();
  type(typed, [200]);
  wait(500);
  return { show, again: () => { show(false); show(true); } };
}

/** A scan with a key made every 10 ms. After key `count` the page is busy for `busy` ms and ends in `remount`; the keys
 * made meanwhile are handled right after it, with the times they were made at. */
function busyScan(remount: () => void, count: number, busy: number, code = SCAN) {
  type(code.slice(0, count));
  const last = Date.now();
  wait(busy);
  remount();
  [...code.slice(count), 'Enter'].forEach((key, index) => {
    const madeAt = last + 10 * (index + 1);
    if (madeAt > Date.now()) wait(madeAt - Date.now());
    down(key, undefined, madeAt);
  });
  wait(150);
}

it('BR1: a busy remount after the first scan digit keeps the typed amount', () => {
  const { again } = busyPane();
  busyScan(() => { entry(10009); again(); }, 1, 160);
  restored(1000);
});

it('BR2: a busy remount after the fourth scan digit keeps the typed amount', () => {
  const { again } = busyPane();
  busyScan(() => { entry(10009780); again(); }, 4, 160);
  restored(1000);
});

it('BR3: a busy remount after the fourth scan digit keeps the untouched balance untouched', () => {
  const { again } = busyPane('');
  busyScan(() => { entry(9780); again(); }, 4, 160);
  restored(1700);
  expect(tender.state.entryDirty).toBe(false);
  setBalance(2100);
  entry(2100);
});

it('BR3b: a quiet remount inside a scan keeps the untouched balance untouched and shows the message', () => {
  const { again } = busyPane('');
  // Only the first digit is typed yet; the others still wait to be told apart from a scan.
  busyScan(() => { entry(9); again(); }, 4, 0);
  restored(1700);
  expect(tender.state.entryDirty).toBe(false);
});

it('BR13: the message on an untouched balance stays when the pane is mounted again, and goes when the balance changes', () => {
  const { again } = busyPane('');
  scan();
  wait(150);
  restored(1700);
  again();
  restored(1700);
  setBalance(2100);
  entry(2100);
});

it('BR4: two remounts in one busy stretch keep the typed amount', () => {
  for (const between of [0, 160]) {
    const { again } = busyPane();
    busyScan(() => { entry(10009); again(); wait(between); again(); }, 1, 160);
    restored(1000);
    cleanup();
  }
});

it('BR14: two remounts, the first soon after a scan key, keep the typed amount', () => {
  for (const count of [1, 4]) for (const first of [0, 100]) {
    const { again } = busyPane();
    busyScan(() => { again(); wait(160); again(); }, count, first);
    restored(1000);
    cleanup();
  }
});

it('BR15: three remounts in one busy stretch keep the typed amount', () => {
  for (const count of [1, 4]) {
    const { again } = busyPane();
    // 140, 280 and 430 ms after the last key before them.
    busyScan(() => { again(); wait(140); again(); wait(150); again(); }, count, 140);
    restored(1000);
    cleanup();
  }
});

it('BR16: an old amount does not come back after a remount without keys', () => {
  render(<Scanner />);
  const show = mountPane();
  const again = () => { show(false); show(true); };
  type('1000', [200]);
  wait(100);
  again();
  wait(500);
  again();
  wait(500);
  scan();
  wait(150);
  restored(1000);
});

it('BR17: cash recorded while the pane is hidden pre-types the rest and drops the scan message', () => {
  const { show } = busyPane('');
  scan();
  wait(150);
  restored(1700);
  show(false);
  act(() => { sale.addTender({ method: 'cash', amountMinor: 500 }); });
  show(true);
  entry(1200);
  expect(tender.state.entryDirty).toBe(false);
});

it('BR18: a scan after a typed amount and two remounts keeps the typed amount', () => {
  render(<Scanner />);
  const show = mountPane();
  const again = () => { show(false); show(true); };
  // Under 150 ms between the digits: one run, so the amount from before it is the balance.
  type('1000', [120]);
  wait(100);
  again();
  wait(130);
  // 250 ms after the last digit the pane is mounted again; the scan's first key was made at 240 ms and arrives after it.
  busyScan(() => { again(); entry(1000); }, 0, 20);
  restored(1000);
});

it('BR19: a scan after two digits at scanner pace and a quiet remount keeps those digits', () => {
  const { again } = busyPane('');
  type('50', [10]);
  wait(200);
  entry(50);
  again();
  wait(100);
  scan();
  restored(50);
});

it('BR20: a scan well after a quick remount keeps digits that were typed unevenly just before it', () => {
  const { again } = busyPane('');
  type('1000', [20, 120, 120]);
  wait(100);
  entry(1000);
  again();
  wait(500);
  scan();
  restored(1000);
});

it('BR5: a busy remount before the letters of a code keeps the typed amount', () => {
  const { again } = busyPane();
  busyScan(() => { entry(1000978); again(); }, 3, 160, '978ABCDEFGH');
  restored(1000);
});

it('BR6: a scan after a quiet remount keeps the digit typed before it', () => {
  const { again } = busyPane('');
  type('5');
  wait(200);
  again();
  wait(300);
  scan();
  restored(5);
});

it('BR7: a pane shown in the middle of a later scan keeps the amount it was hidden with', () => {
  const { show } = busyPane();
  show(false);
  wait(500);
  type(SCAN.slice(0, 4), [10], document.body);
  wait(10);
  show(true);
  scan(SCAN.slice(4));
  restored(1000);
});

it('BR8: a pane hidden for 200 ms of one scan keeps the amount from before the scan', () => {
  const { show } = busyPane();
  const code = SCAN + SCAN;
  type(code.slice(0, 4));
  entry(10009);
  wait(10);
  show(false);
  type(code.slice(4, 24), [10], document.body);
  wait(10);
  show(true);
  scan(code.slice(24));
  restored(1000);
});

it('BR9: digits typed after a pause and a remount are typed without a message', () => {
  const { again } = busyPane();
  again();
  type('50', [200]);
  wait(150);
  entry(100050);
});

it('BR10: a scan after a busy remount and a tap on a number key keeps the amount after the tap', () => {
  const { again } = busyPane('1');
  type(SCAN.slice(0, 1));
  wait(160);
  again();
  press('tender-keypad-key-4');
  entry(194);
  wait(50);
  scan();
  restored(194);
});

const sweep = (each: (count: number, busy: number) => void) => {
  for (let count = 1; count <= 12; count++) for (const busy of [0, 100, 160, 400]) { each(count, busy); cleanup(); }
};

it('BR11: a remount after any key and any busy stretch keeps the typed amount', () => {
  sweep((count, busy) => {
    const { again } = busyPane();
    busyScan(again, count, busy);
    restored(1000);
  });
}, 20_000);

// The new hook lets the first key after the remount through, so with fewer than eight keys left the end of the scan can be typed.
it('BR12: when the hook is mounted again with the pane, the message shows only with the typed amount', () => {
  let shown = 0;
  sweep((count, busy) => {
    let hook = render(<Scanner />);
    const show = mountPane();
    type('1000', [200]);
    wait(500);
    busyScan(() => { show(false); hook.unmount(); hook = render(<Scanner />); show(true); }, count, busy);
    if (!screen.queryByTestId('tender-entry-scanned')) return;
    shown++;
    restored(1000);
  });
  expect(shown).toBeGreaterThan(0);
}, 20_000);

/** A long code of which the pane sees `first` keys. It goes away `busy` ms later, misses `gone` ms of the code and is back for the rest. */
function away(typed: string, first: number, busy = 0, gone = 200) {
  const { show } = busyPane(typed);
  const code = SCAN + SCAN + SCAN, back = first + gone / 10;
  type(code.slice(0, first));
  wait(busy);
  show(false);
  type(code.slice(first, back), [10], document.body);
  wait(10);
  show(true);
  scan(code.slice(back));
}

it('BR21: a pane that goes away right after the first key of a scan and comes back 200 ms later keeps the typed amount', () => {
  away('1000', 1);
  restored(1000);
});

it('BR22: the same keeps an untouched balance', () => {
  away('', 1);
  restored(1700);
});

it.each([50, 140])('BR30: the same with a second pane that is there for %i ms and sees no key keeps the typed amount', idle => {
  const { show, again } = busyPane();
  const code = SCAN + SCAN + SCAN, first = Date.now();
  type(code[0]);
  again();
  wait(idle);
  show(false);
  [...code.slice(1, 6)].forEach((key, index) => down(key, document.body, first + 10 * (index + 1)));
  wait(10);
  type(code.slice(6, 21), [10], document.body);
  wait(10);
  show(true);
  scan(code.slice(21));
  wait(150);
  restored(1000);
});

it.each([10, 20, 100, 200])('BR23: digits typed %i ms apart stay when the pane goes away 200 ms later and comes back during a scan', gap => {
  const { show } = busyPane('');
  type('1234', [gap]);
  wait(200);
  show(false);
  type(SCAN + SCAN.slice(0, 7), [10], document.body);
  wait(10);
  show(true);
  scan(SCAN);
  entry(1234, READ_AS_SCAN_CHECK);
});

it.each([[200, 200], [100, 200], [200, 60_000], [100, 60_000]])('BR28: digits typed %i ms apart just before a quick remount stay when that pane sees no key for %i ms and the next one opens during a scan', (gap, idle) => {
  const { show, again } = busyPane('');
  type('1234', [gap]);
  again();
  wait(idle);
  show(false);
  type(SCAN + SCAN.slice(0, 7), [10], document.body);
  wait(10);
  show(true);
  scan(SCAN);
  entry(1234, READ_AS_SCAN_CHECK);
});

// Known gaps, each with the amount it had before panes remembered anything between them. The message asks to check the number.
it.each([[1, 10009], [4, 10009780]])('BR24: known gap: a scan waits 160 ms after key %i, the pane goes away for 200 ms, and its first digits stay in the amount', (keys, minor) => {
  away('1000', keys, 160);
  entry(minor, READ_AS_SCAN_CHECK);
});

it.each([[1, 10009], [4, 10009780]])('BR25: known gap: a code that pauses for 200 ms after key %i leaves its first digits in the amount', (keys, minor) => {
  busyPane();
  type(SCAN.slice(0, keys));
  wait(200);
  scan(SCAN.slice(keys));
  entry(minor, READ_AS_SCAN_CHECK);
});

it.each([1, 4])('BR26: known gap: a number key tapped after key %i of a scan leaves digits in the amount', keys => {
  busyPane();
  type(SCAN.slice(0, keys));
  press('tender-keypad-key-4');
  scan(SCAN.slice(keys));
  entry(100094, READ_AS_SCAN_CHECK);
});

it.each([[200, 123], [100, 1700]])('BR27: known gap: digits typed %i ms apart are lost, the last or all, when the pane goes away right after them and comes back during a scan', (gap, minor) => {
  const { show } = busyPane('');
  type('1234', [gap]);
  show(false);
  type(SCAN + SCAN.slice(0, 7), [10], document.body);
  wait(10);
  show(true);
  scan(SCAN);
  restored(minor);
});

it('BR29: known gap: the first key of a scan, a pane that sees nothing for 200 ms on a busy page, then one that opens later in the scan: the digit stays in the amount', () => {
  const { show, again } = busyPane();
  const code = SCAN + SCAN + SCAN;
  type(code[0]);
  const madeAt = (index: number) => first + 10 * index, first = Date.now();
  again();
  wait(200);
  show(false);
  [...code.slice(1, 21)].forEach((key, index) => down(key, document.body, madeAt(index + 1)));
  show(true);
  [...code.slice(21), 'Enter'].forEach((key, index) => {
    wait(Math.max(0, madeAt(index + 21) - Date.now()));
    down(key, undefined, madeAt(index + 21));
  });
  wait(150);
  entry(10009, READ_AS_SCAN_CHECK);
});

it('BR31: four keys of a scan, a pane that sees nothing for 200 ms on a busy page, then one that opens later in the scan keep the typed amount', () => {
  const { show, again } = busyPane();
  const code = SCAN + SCAN + SCAN, first = Date.now();
  const madeAt = (index: number) => first + 10 * index;
  type(code.slice(0, 4), [10]);
  again();
  wait(200);
  show(false);
  [...code.slice(4, 24)].forEach((key, index) => down(key, document.body, madeAt(index + 4)));
  show(true);
  [...code.slice(24), 'Enter'].forEach((key, index) => {
    wait(Math.max(0, madeAt(index + 24) - Date.now()));
    down(key, undefined, madeAt(index + 24));
  });
  wait(150);
  restored(1000);
});

it('BR32: known gap: the hook goes away together with the pane after the first key of a scan and both come back 200 ms later: the digit stays in the amount', () => {
  let hook = render(<Scanner />);
  const show = mountPane(), code = SCAN + SCAN + SCAN;
  type('1000', [200]);
  wait(500);
  type(code[0]);
  show(false);
  hook.unmount();
  type(code.slice(1, 21), [10], document.body);
  wait(10);
  hook = render(<Scanner />);
  show(true);
  scan(code.slice(21));
  entry(10009, READ_AS_SCAN_CHECK);
});

it('BR33: known gap: digits typed 20, 120 and 120 ms apart are lost when the pane is mounted again at once, sees no key, and is mounted again 50 ms before a scan', () => {
  const { again } = busyPane('');
  type('1234', [20, 120, 120]);
  again();
  wait(5000);
  again();
  wait(50);
  scan();
  restored(1700);
});

it('BR34: known gap: the same digits are lost when the last pane is mounted in the middle of the scan', () => {
  const { show, again } = busyPane('');
  type('1234', [20, 120, 120]);
  again();
  wait(5000);
  show(false);
  type(SCAN + SCAN.slice(0, 7), [10], document.body);
  wait(10);
  show(true);
  scan(SCAN);
  restored(1700);
});

it('unmount removes the listeners and leaves no timer for a later scan', () => {
  const added = vi.spyOn(window, 'addEventListener');
  const removed = vi.spyOn(window, 'removeEventListener');
  try {
    start();
    type('12');
    cleanup();
    const before = writes.slice();
    const state = tender.state;
    const listeners = added.mock.calls.filter(([name, , capture]) => capture === true && (name === 'keydown' || name === 'pointerdown'));
    expect(listeners.map(([name]) => name)).toEqual(expect.arrayContaining(['keydown', 'pointerdown']));
    expect(removed.mock.calls).toEqual(expect.arrayContaining(listeners));
    expect(vi.getTimerCount()).toBe(0);
    scan(SCAN, document.body);
    expect(vi.getTimerCount()).toBe(0);
    expect(writes).toEqual(before);
    expect(tender.state).toBe(state);
  } finally {
    added.mockRestore();
    removed.mockRestore();
  }
});
