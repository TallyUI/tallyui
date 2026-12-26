// MovementSheet is its own exported screen in this port (design item 4), so it gets its own
// direct tests here in addition to the WCPOS register-panel.test.tsx assertions ported into
// register-panel.test.tsx below. Real useRegisterSession over a real memory RxDB register, as
// register-harness.tsx.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Activity, forwardRef, type ElementType } from 'react';
import { Pressable } from 'react-native';
import { MoneyFormatProvider } from '@tallyui/core';
import { I18nProvider } from '../i18n';
import { MovementSheet } from '../register/movement-sheet';
import { findFiber, renderedClasses } from './fiber';
import { createRegisterDb, RegisterHarness, seedSession, type RegisterDb } from './register-harness';

const dimensions = { width: 1280, height: 800, scale: 1, fontScale: 1 };
const innerHeight = window.innerHeight;

vi.mock('react-native', async (importOriginal) => {
  const rn = await importOriginal<typeof import('react-native')>();
  const withClass = (Base: ElementType) => forwardRef((props: { className?: string; dataSet?: object }, ref) =>
    <Base ref={ref} {...props} dataSet={{ ...props.dataSet, class: props.className }} />);
  return { ...rn, Text: withClass(rn.Text), useWindowDimensions: () => dimensions };
});

let db: RegisterDb;
beforeEach(async () => {
  db = await createRegisterDb();
  await seedSession(db);
});
afterEach(async () => {
  cleanup();
  Object.assign(dimensions, { width: 1280, height: 800 });
  Object.defineProperty(window, 'innerHeight', { configurable: true, writable: true, value: innerHeight });
  await db.remove();
});

const confirmButton = () => screen.getByTestId('movement-confirm') as HTMLButtonElement;

it('NK2: the movement reason label uses muted regular text at the base size', () => {
  render(
    <RegisterHarness db={db}>
      {(register) => <MovementSheet register={register} type="paid_in" currency="EUR" onOpenChange={vi.fn()} />}
    </RegisterHarness>,
  );
  const classes = renderedClasses(screen.getByTestId('movement-reason-label'));
  expect(classes).toEqual(expect.arrayContaining(['text-base', 'font-normal', 'text-muted-foreground']));
  expect(classes).not.toContain('text-sm');
  expect(classes).not.toContain('font-medium');
  expect(classes).not.toContain('text-foreground');
});

it('will not record a movement the server would refuse for a blank reason', () => {
  render(
    <RegisterHarness db={db}>
      {(register) => <MovementSheet register={register} type="paid_in" currency="EUR" onOpenChange={vi.fn()} />}
    </RegisterHarness>,
  );
  // The Front desk review (2026-09-28): two bare boxes had no visible labels.
  expect(screen.getByTestId('movement-amount-label').textContent).toBe('How much is going into the drawer?');
  expect(screen.getByTestId('movement-amount').getAttribute('aria-label')).toBe('How much is going into the drawer?');
  expect(screen.getByTestId('movement-reason-label').textContent).toBe('Reason');
  expect(screen.getByTestId('movement-reason').getAttribute('aria-label')).toBe('Reason');
  fireEvent.change(screen.getByTestId('movement-amount'), { target: { value: '20' } });
  expect(confirmButton().disabled).toBe(true);
  expect(screen.getByTestId('movement-invalid').textContent).toContain('reason');
  fireEvent.change(screen.getByTestId('movement-reason'), { target: { value: 'Change' } });
  expect(confirmButton().disabled).toBe(false);
});

it('labels the paid-out amount with the question about cash leaving the drawer', () => {
  render(
    <RegisterHarness db={db}>
      {(register) => <MovementSheet register={register} type="paid_out" currency="EUR" onOpenChange={vi.fn()} />}
    </RegisterHarness>,
  );
  const amount = screen.getByTestId('movement-amount');
  expect(screen.getByTestId('movement-amount-label').textContent).toBe('How much is leaving the drawer?');
  expect(amount.getAttribute('aria-label')).toBe('How much is leaving the drawer?');
  expect(screen.getByLabelText('How much is leaving the drawer?')).toBe(amount);
});

it('no sale hides the amount, records zero with its reason, and opens the drawer', async () => {
  const onOpenDrawer = vi.fn();
  const onDone = vi.fn();
  render(
    <RegisterHarness db={db}>
      {(register) => (
        <MovementSheet
          register={register}
          type="no_sale"
          currency="EUR"
          onOpenChange={vi.fn()}
          onOpenDrawer={onOpenDrawer}
          onDone={onDone}
        />
      )}
    </RegisterHarness>,
  );
  expect(screen.queryByTestId('movement-amount')).toBeNull();
  expect(screen.queryByTestId('movement-amount-label')).toBeNull();
  expect(screen.getByTestId('movement-reason-label').textContent).toBe('Reason');
  // No reason yet: the server would refuse a no-sale with a blank one too.
  expect(confirmButton().disabled).toBe(true);
  fireEvent.change(screen.getByTestId('movement-reason'), { target: { value: 'Wrong change' } });
  fireEvent.click(confirmButton());
  await waitFor(() => expect(onOpenDrawer).toHaveBeenCalledTimes(1));
  expect(onDone).toHaveBeenCalledWith(expect.any(String), 'no_sale', 0);
  const [row] = await db.cash_movements.find().exec();
  expect(row?.toJSON()).toMatchObject({ type: 'no_sale', amountMinor: 0, reason: 'Wrong change' });
});

it('coalesces same-tick taps before React renders saving state, minting exactly one row', async () => {
  render(
    <RegisterHarness db={db}>
      {(register) => <MovementSheet register={register} type="paid_out" currency="EUR" onOpenChange={vi.fn()} />}
    </RegisterHarness>,
  );
  fireEvent.change(screen.getByTestId('movement-amount'), { target: { value: '20' } });
  fireEvent.change(screen.getByTestId('movement-reason'), { target: { value: 'Milk' } });
  act(() => {
    fireEvent.click(confirmButton());
    fireEvent.click(confirmButton());
  });
  await waitFor(async () => expect(await db.cash_movements.count().exec()).toBe(1));
  expect(await db.cash_movements.count().exec()).toBe(1);
});

it('normalises a keypad decimal comma to the amount the server accepts', async () => {
  render(
    <RegisterHarness db={db}>
      {(register) => <MovementSheet register={register} type="paid_in" currency="EUR" onOpenChange={vi.fn()} />}
    </RegisterHarness>,
  );
  fireEvent.change(screen.getByTestId('movement-amount'), { target: { value: '10,50' } });
  fireEvent.change(screen.getByTestId('movement-reason'), { target: { value: 'Change' } });
  expect(confirmButton().disabled).toBe(false);
  fireEvent.click(confirmButton());
  await waitFor(async () => {
    const [row] = await db.cash_movements.find().exec();
    expect(row?.amountMinor).toBe(1050);
  });
});

it('shows a thrown error by its message alone, without its class name', async () => {
  class FooError extends Error {
    name = 'FooError';
  }
  render(
    <RegisterHarness db={db}>
      {(register) => (
        <MovementSheet
          register={{ ...register, actions: { ...register.actions, recordMovement: () => Promise.reject(new FooError('Finish first')) } }}
          type="no_sale"
          currency="EUR"
          onOpenChange={vi.fn()}
        />
      )}
    </RegisterHarness>,
  );
  fireEvent.change(screen.getByTestId('movement-reason'), { target: { value: 'Wrong change' } });
  fireEvent.click(confirmButton());
  await waitFor(() => expect(screen.getByText('Finish first')).toBeTruthy());
  expect(screen.queryByText(/FooError/)).toBeNull();
});

it('a no sale whose record fails opens no drawer and keeps the sheet open', async () => {
  const onDone = vi.fn();
  const onOpenDrawer = vi.fn();
  const onOpenChange = vi.fn();
  render(
    <RegisterHarness db={db}>
      {(register) => (
        <MovementSheet
          register={{ ...register, actions: { ...register.actions, recordMovement: () => Promise.reject(new Error('Offline')) } }}
          type="no_sale"
          currency="EUR"
          onDone={onDone}
          onOpenDrawer={onOpenDrawer}
          onOpenChange={onOpenChange}
        />
      )}
    </RegisterHarness>,
  );
  fireEvent.change(screen.getByTestId('movement-reason'), { target: { value: 'Wrong change' } });
  fireEvent.click(confirmButton());
  await waitFor(() => expect(screen.getByText('Offline')).toBeTruthy());
  expect(onOpenDrawer).not.toHaveBeenCalled();
  expect(onDone).not.toHaveBeenCalled();
  expect(onOpenChange).not.toHaveBeenCalledWith(false);
  expect(screen.getByTestId('movement-sheet')).toBeTruthy();
});

const chipIds = () =>
  Array.from(screen.getByTestId('movement-reason-chips').querySelectorAll('[data-testid^="movement-reason-"]')).map((el) =>
    el.getAttribute('data-testid'),
  );
const reasonInput = () => screen.getByTestId('movement-reason') as HTMLInputElement;
const pressed = (id: string) => screen.getByTestId(id).getAttribute('aria-pressed');

it.each([
  [1280, 800, 3],
  [390, 844, 2],
])("at %ix%i paid out offers v2's reasons in rows of %i equal cells", (width, height, columns) => {
  Object.assign(dimensions, { width, height });
  Object.defineProperty(window, 'innerHeight', { configurable: true, writable: true, value: height });
  const sheet = (reasons?: string[]) => (
    <RegisterHarness db={db}>
      {(register) => <MovementSheet register={register} type="paid_out" reasons={reasons} currency="EUR" onOpenChange={vi.fn()} />}
    </RegisterHarness>
  );
  const { rerender } = render(sheet());
  expect(chipIds()).toEqual(['supplier', 'petty-cash', 'bank', 'tips', 'change', 'other'].map((k) => `movement-reason-${k}`));
  expect(screen.getByTestId('movement-reason-petty-cash').textContent).toBe('Petty cash');
  const rows = screen.getByTestId('movement-reason-chips').children;
  expect(rows).toHaveLength(6 / columns);
  for (const row of Array.from(rows)) {
    expect(renderedClasses(row)).toEqual(expect.arrayContaining(['flex-row', 'gap-2']));
    expect(row.children).toHaveLength(columns);
    for (const cell of Array.from(row.children)) {
      expect(renderedClasses(cell)).toEqual(expect.arrayContaining(['min-w-0', 'flex-1']));
      expect(cell.childElementCount).toBe(1);
    }
  }
  rerender(sheet(['Supplier', 'Petty cash', 'Bank', 'Tips']));
  const last = screen.getByTestId('movement-reason-chips').lastElementChild!;
  expect(last.children).toHaveLength(columns);
  expect(last.lastElementChild?.childElementCount).toBe(0);
  expect(renderedClasses(last.lastElementChild!)).toEqual(expect.arrayContaining(['min-w-0', 'flex-1']));
  expect(last.lastElementChild?.previousElementSibling?.firstElementChild).toBe(screen.getByTestId('movement-reason-other'));
});

it('a chip fills the reason, a second tap clears it, and the reason records', async () => {
  render(
    <RegisterHarness db={db}>
      {(register) => <MovementSheet register={register} type="paid_out" currency="EUR" onOpenChange={vi.fn()} />}
    </RegisterHarness>,
  );
  fireEvent.change(screen.getByTestId('movement-amount'), { target: { value: '5' } });
  const supplier = screen.getByTestId('movement-reason-supplier');
  const inactive = renderedClasses(supplier);
  expect(inactive).toContain('rounded-full');
  expect(inactive).toContain('bg-muted');
  expect(inactive).not.toContain('bg-accent');
  fireEvent.click(screen.getByTestId('movement-reason-supplier'));
  expect(reasonInput().value).toBe('Supplier');
  expect(pressed('movement-reason-supplier')).toBe('true');
  const active = renderedClasses(supplier);
  expect(active).toContain('rounded-full');
  expect(active).toContain('bg-primary');
  fireEvent.click(screen.getByTestId('movement-reason-supplier'));
  expect(reasonInput().value).toBe('');
  expect(pressed('movement-reason-supplier')).toBe('false');
  fireEvent.click(screen.getByTestId('movement-reason-supplier'));
  fireEvent.click(confirmButton());
  await waitFor(async () => {
    const [row] = await db.cash_movements.find().exec();
    expect(row?.toJSON()).toMatchObject({ type: 'paid_out', reason: 'Supplier' });
  });
});

it("typing a chip's label turns it on; Other… clears and focuses the field", () => {
  render(
    <RegisterHarness db={db}>
      {(register) => <MovementSheet register={register} type="paid_out" currency="EUR" onOpenChange={vi.fn()} />}
    </RegisterHarness>,
  );
  fireEvent.change(reasonInput(), { target: { value: 'Bank' } });
  expect(pressed('movement-reason-bank')).toBe('true');
  fireEvent.click(screen.getByTestId('movement-reason-other'));
  expect(reasonInput().value).toBe('');
  expect(document.activeElement).toBe(reasonInput());
});

it("M1: the host's Other fills the reason and only that tile is pressed", () => {
  render(
    <RegisterHarness db={db}>
      {(register) => (
        <MovementSheet register={register} type="paid_out" currency="EUR" onOpenChange={vi.fn()} reasons={['Other', 'Milk run']} />
      )}
    </RegisterHarness>,
  );
  fireEvent.click(screen.getByTestId('movement-reason-host-other'));
  expect(reasonInput().value).toBe('Other');
  expect(pressed('movement-reason-host-other')).toBe('true');
  expect(pressed('movement-reason-other')).toBeNull();
});

it("M2: tapping the host's Other again clears the reason", () => {
  render(
    <RegisterHarness db={db}>
      {(register) => (
        <MovementSheet register={register} type="paid_out" currency="EUR" onOpenChange={vi.fn()} reasons={['Other', 'Milk run']} />
      )}
    </RegisterHarness>,
  );
  fireEvent.click(screen.getByTestId('movement-reason-host-other'));
  expect(reasonInput().value).toBe('Other');
  fireEvent.click(screen.getByTestId('movement-reason-host-other'));
  expect(reasonInput().value).toBe('');
});

it("M3: confirming records the host's Other as the movement reason", async () => {
  render(
    <RegisterHarness db={db}>
      {(register) => (
        <MovementSheet register={register} type="paid_out" currency="EUR" onOpenChange={vi.fn()} reasons={['Other', 'Milk run']} />
      )}
    </RegisterHarness>,
  );
  typeAmount('5');
  fireEvent.click(screen.getByTestId('movement-reason-host-other'));
  fireEvent.click(confirmButton());
  await waitFor(async () => {
    const [row] = await db.cash_movements.find().exec();
    expect(row?.toJSON()).toMatchObject({ type: 'paid_out', reason: 'Other' });
  });
});

it("M4: the built-in Other… clears the host's Other and focuses the field", () => {
  render(
    <RegisterHarness db={db}>
      {(register) => (
        <MovementSheet register={register} type="paid_out" currency="EUR" onOpenChange={vi.fn()} reasons={['Other', 'Milk run']} />
      )}
    </RegisterHarness>,
  );
  fireEvent.click(screen.getByTestId('movement-reason-host-other'));
  expect(reasonInput().value).toBe('Other');
  fireEvent.click(screen.getByTestId('movement-reason-other'));
  expect(reasonInput().value).toBe('');
  expect(document.activeElement).toBe(reasonInput());
});

it('M5: reasons with the same reduced name have distinct keys and select independently', () => {
  const error = vi.spyOn(console, 'error');
  try {
    render(
      <RegisterHarness db={db}>
        {(register) => (
          <MovementSheet register={register} type="paid_out" currency="EUR" onOpenChange={vi.fn()} reasons={['Другое', '其他']} />
        )}
      </RegisterHarness>,
    );
    const tiles = screen.getAllByTestId('movement-reason--');
    expect(tiles.map((tile) => tile.textContent)).toEqual(['Другое', '其他']);
    // Each Pressable has its own cell, so React can miss duplicate keys across cells.
    const keys = tiles.map((tile) => {
      const fiber = findFiber(tile, (f) => f.type === Pressable);
      return fiber && 'key' in fiber ? fiber.key : null;
    });
    expect(keys[0]).not.toBe(keys[1]);
    fireEvent.click(tiles[1]!);
    expect(reasonInput().value).toBe('其他');
    expect(tiles.map((tile) => tile.getAttribute('aria-pressed'))).toEqual(['false', 'true']);
    expect(error.mock.calls.flat().join(' ')).not.toMatch(/same key/i);
  } finally {
    error.mockRestore();
  }
});

it('M6: host, built-in and default reason test ids stay the same', () => {
  const { unmount } = render(
    <RegisterHarness db={db}>
      {(register) => (
        <MovementSheet register={register} type="paid_out" currency="EUR" onOpenChange={vi.fn()} reasons={['Milk run']} />
      )}
    </RegisterHarness>,
  );
  expect(chipIds()).toEqual(['movement-reason-milk-run', 'movement-reason-other']);
  unmount();
  renderSheet('paid_out', 'EUR');
  expect(chipIds()).toContain('movement-reason-petty-cash');
});

it('no sale offers its own reasons, and `reasons` replaces the defaults', () => {
  const { unmount } = render(
    <RegisterHarness db={db}>
      {(register) => <MovementSheet register={register} type="no_sale" currency="EUR" onOpenChange={vi.fn()} />}
    </RegisterHarness>,
  );
  expect(chipIds()).toEqual(['change', 'mistake', 'drawer-check', 'other'].map((k) => `movement-reason-${k}`));
  unmount();
  render(
    <RegisterHarness db={db}>
      {(register) => (
        <MovementSheet register={register} type="no_sale" currency="EUR" onOpenChange={vi.fn()} reasons={['Milk run']} />
      )}
    </RegisterHarness>,
  );
  expect(chipIds()).toEqual(['movement-reason-milk-run', 'movement-reason-other']);
});

it("paid in offers Float, Change, Bank and Other…", () => {
  render(
    <RegisterHarness db={db}>
      {(register) => <MovementSheet register={register} type="paid_in" currency="EUR" onOpenChange={vi.fn()} />}
    </RegisterHarness>,
  );
  expect(chipIds()).toEqual(['float', 'change', 'bank', 'other'].map((k) => `movement-reason-${k}`));
});

const typeAmount = (value: string) => fireEvent.change(screen.getByTestId('movement-amount'), { target: { value } });

describe('movement drawer line and amount symbol', () => {
  const mount = async (type: 'paid_in' | 'paid_out' | 'no_sale', registerName?: string, blind = false) => {
    render(
      <RegisterHarness db={db} overrides={{ blind }}>
        {(register) => register.session && <MovementSheet register={register} type={type} currency="EUR"
          registerName={registerName} onOpenChange={vi.fn()} />}
      </RegisterHarness>,
    );
    await screen.findByTestId('movement-sheet');
  };
  const line = () => screen.getByTestId('movement-drawer-line').textContent;

  it.each([['D1', 'paid_out'], ['D4', 'no_sale']] as const)('%s: %s starts with just the register and drawer cash', async (_id, type) => {
    await mount(type, 'Front counter');
    expect(line()).toBe('Front counter · €100.00 in the drawer');
  });

  it('D2: paying out subtracts from drawer cash', async () => {
    await mount('paid_out', 'Front counter');
    typeAmount('20');
    expect(line()).toBe('Front counter · €100.00 in the drawer · €80.00 after');
  });

  it('D2b: the drawer line takes the locale separator', async () => {
    render(
      <I18nProvider locale="en" resources={{ en: { 'common.detail_separator': ' / ' } }}>
        <RegisterHarness db={db}>
          {(register) => register.session && <MovementSheet register={register} type="paid_out" currency="EUR"
            registerName="Front counter" onOpenChange={vi.fn()} />}
        </RegisterHarness>
      </I18nProvider>,
    );
    await screen.findByTestId('movement-sheet');
    typeAmount('20');
    expect(line()).toBe('Front counter / €100.00 in the drawer / €80.00 after');
  });

  it('D3: paying in adds to drawer cash without a register name', async () => {
    await mount('paid_in');
    typeAmount('20');
    expect(line()).toBe('€100.00 in the drawer · €120.00 after');
  });

  it('D5: blind cashiers see only the register name, even after typing', async () => {
    await mount('paid_out', 'Front counter', true);
    expect(line()).toBe('Front counter');
    typeAmount('20');
    expect(line()).toBe('Front counter');
  });

  it('D6: blind cashiers see no line without a register name', async () => {
    await mount('paid_out', undefined, true);
    expect(screen.queryByTestId('movement-drawer-line')).toBeNull();
  });

  it.each([
    ['D7a', 'abc'],
    ['D7b', '20.505'],
    ['D7c', '0'],
  ])('%s: an invalid amount has no after segment', async (_id, amount) => {
    await mount('paid_out');
    typeAmount(amount);
    expect(line()).toBe('€100.00 in the drawer');
  });

  it('D8: the amount field carries the currency symbol', async () => {
    await mount('paid_out');
    expect(screen.getByTestId('movement-amount-symbol').textContent).toBe('€');
  });

  it('D9: an empty register name adds no separator', async () => {
    await mount('paid_out', '');
    expect(line()).toBe('€100.00 in the drawer');
    typeAmount('20');
    expect(line()).toBe('€100.00 in the drawer · €80.00 after');
  });
});

it('the confirm button names the amount to put in, and the bare verb without a valid amount', () => {
  const { unmount } = render(
    <RegisterHarness db={db}>
      {(register) => <MovementSheet register={register} type="paid_in" currency="EUR" onOpenChange={vi.fn()} />}
    </RegisterHarness>,
  );
  expect(confirmButton().textContent).toBe('Put cash in');
  typeAmount('5');
  expect(confirmButton().textContent).toBe('Put €5.00 in');
  typeAmount('5,5');
  expect(confirmButton().textContent).toBe('Put €5.50 in');
  typeAmount('abc');
  expect(confirmButton().textContent).toBe('Put cash in');
  typeAmount('0');
  expect(confirmButton().textContent).toBe('Put cash in');
  unmount();
  render(
    <RegisterHarness db={db}>
      {(register) => <MovementSheet register={register} type="paid_in" currency="JPY" onOpenChange={vi.fn()} />}
    </RegisterHarness>,
  );
  typeAmount('500');
  expect(confirmButton().textContent).toBe('Put ¥500 in');
});

it('paid out reads Take … out, and no sale keeps Record', () => {
  const { unmount } = render(
    <RegisterHarness db={db}>
      {(register) => <MovementSheet register={register} type="paid_out" currency="EUR" onOpenChange={vi.fn()} />}
    </RegisterHarness>,
  );
  expect(confirmButton().textContent).toBe('Take cash out');
  typeAmount('20');
  expect(confirmButton().textContent).toBe('Take €20.00 out');
  unmount();
  render(
    <RegisterHarness db={db}>
      {(register) => <MovementSheet register={register} type="no_sale" currency="EUR" onOpenChange={vi.fn()} />}
    </RegisterHarness>,
  );
  expect(confirmButton().textContent).toBe('Record');
});

it('the amount in the label follows the store money format', () => {
  render(
    <MoneyFormatProvider locale="en" format={{ position: 'right_space', thousandSeparator: '.', decimalSeparator: ',', symbol: '€' }}>
      <RegisterHarness db={db}>
        {(register) => <MovementSheet register={register} type="paid_in" currency="EUR" onOpenChange={vi.fn()} />}
      </RegisterHarness>
    </MoneyFormatProvider>,
  );
  typeAmount('5');
  expect(confirmButton().textContent).toBe('Put 5,00 € in');
});

it('an app catalogue overrides the label string', () => {
  render(
    <I18nProvider locale="en" resources={{ en: { 'register.put_in': 'Deposit {amount}' } }}>
      <RegisterHarness db={db}>
        {(register) => <MovementSheet register={register} type="paid_in" currency="EUR" onOpenChange={vi.fn()} />}
      </RegisterHarness>
    </I18nProvider>,
  );
  typeAmount('5');
  expect(confirmButton().textContent).toBe('Deposit €5.00');
});

const renderSheet = (type: 'paid_in' | 'paid_out', currency: string, onDone = vi.fn()) =>
  render(
    <RegisterHarness db={db}>
      {(register) => <MovementSheet register={register} type={type} currency={currency} onDone={onDone} onOpenChange={vi.fn()} />}
    </RegisterHarness>,
  );
const typeReason = (value: string) => fireEvent.change(screen.getByTestId('movement-reason'), { target: { value } });
const hint = () => screen.getByTestId('movement-invalid').textContent;

describe('paid out over the drawer', () => {
  let current: Parameters<typeof MovementSheet>[0]['register'];
  const mount = async (type: 'paid_in' | 'paid_out', amount: string, { blind = false, keypad = false, reason = 'Bank' } = {}) => {
    const onDone = vi.fn();
    render(
      <RegisterHarness db={db} overrides={{ blind }}>
        {(register) => {
          current = register;
          return register.session && <MovementSheet register={register} type={type} currency="EUR"
            registerName="Front counter" onOpenChange={vi.fn()} onDone={onDone} keypad={keypad} />;
        }}
      </RegisterHarness>,
    );
    await screen.findByTestId('movement-sheet');
    typeAmount(amount);
    if (reason) typeReason(reason);
    return onDone;
  };
  const press = () => fireEvent.click(confirmButton());
  const warning = () => screen.queryByTestId('movement-overdraw');
  const armed = () => screen.queryByTestId('movement-overdraw-armed');
  const expectRecorded = async (onDone: Awaited<ReturnType<typeof mount>>, type: 'paid_in' | 'paid_out', amountMinor: number) => {
    await waitFor(() => expect(onDone).toHaveBeenCalledWith(expect.any(String), type, amountMinor));
    expect(onDone).toHaveBeenCalledTimes(1);
    const rows = await db.cash_movements.find().exec();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.toJSON()).toMatchObject({ type, amountMinor, reason: 'Bank' });
  };

  it('O1: warns and records the full paid out only on the second press', async () => {
    const onDone = await mount('paid_out', '120');
    expect(warning()?.textContent).toBe('More than the drawer holds');
    const after = screen.getByTestId('movement-after');
    expect(after.textContent).toBe('-€20.00 after');
    const tokens = after.getAttribute('data-class')?.split(' ');
    expect(tokens).toEqual(expect.arrayContaining(['text-sm', 'text-destructive-text']));
    expect(tokens).not.toContain('text-muted-foreground');
    expect(tokens).not.toContain('text-base');
    press();
    expect(armed()?.textContent).toBe('Press again to take it out.');
    expect(onDone).not.toHaveBeenCalled();
    expect(await db.cash_movements.find().exec()).toHaveLength(0);
    press();
    await expectRecorded(onDone, 'paid_out', 12000);
  });

  it('O2: typing another overdraw amount requires arming again', async () => {
    const onDone = await mount('paid_out', '120');
    press();
    expect(armed()).not.toBeNull();
    typeAmount('130');
    expect(armed()).toBeNull();
    press();
    expect(armed()).not.toBeNull();
    expect(onDone).not.toHaveBeenCalled();
    expect(await db.cash_movements.find().exec()).toHaveLength(0);
  });

  it('O3: paying out exactly the drawer cash needs one press and no bad tone', async () => {
    const onDone = await mount('paid_out', '100');
    expect(warning()).toBeNull();
    expect(screen.getByTestId('movement-after').getAttribute('data-class')).not.toContain('text-destructive-text');
    press();
    await expectRecorded(onDone, 'paid_out', 10000);
  });

  it('O4: paying out less than the drawer cash needs one press', async () => {
    const onDone = await mount('paid_out', '20');
    expect(warning()).toBeNull();
    press();
    await expectRecorded(onDone, 'paid_out', 2000);
  });

  it('O5: paying in more than the drawer holds needs one press', async () => {
    const onDone = await mount('paid_in', '120');
    expect(warning()).toBeNull();
    press();
    await expectRecorded(onDone, 'paid_in', 12000);
  });

  it('O6: a blind cashier sees neither warning nor after-figure and confirms once', async () => {
    const onDone = await mount('paid_out', '120', { blind: true });
    expect(warning()).toBeNull();
    expect(screen.queryByTestId('movement-after')).toBeNull();
    press();
    await expectRecorded(onDone, 'paid_out', 12000);
  });

  it('O7: a missing reason shows validation instead of the warning', async () => {
    await mount('paid_out', '120', { reason: '' });
    expect(hint()).toBe('Enter a reason.');
    expect(warning()).toBeNull();
  });

  it('O8: a keypad digit disarms the second press', async () => {
    await mount('paid_out', '120', { keypad: true });
    press();
    expect(armed()).not.toBeNull();
    fireEvent.click(screen.getByTestId('movement-keypad-key-1'));
    expect(warning()).not.toBeNull();
    expect(armed()).toBeNull();
  });

  it('O9: a paid out within the drawer keeps the after part in the line style', async () => {
    await mount('paid_out', '20');
    const after = screen.getByTestId('movement-after');
    const tokens = after.getAttribute('data-class')?.split(' ');
    expect(tokens).toEqual(expect.arrayContaining(['text-sm', 'text-muted-foreground']));
    expect(tokens).not.toContain('text-base');
    expect(tokens).not.toContain('text-foreground');
    expect(tokens).not.toContain('text-destructive-text');
    expect(after.textContent).toBe('€80.00 after');
  });

  it('O10: the drawer dropping after the first press needs another press', async () => {
    const onDone = await mount('paid_out', '120');
    press();
    expect(armed()?.textContent).toBe('Press again to take it out.');
    await act(async () => {
      await current.actions.recordMovement({ type: 'paid_out', amountMinor: 1000, reason: 'Float' });
    });
    await waitFor(() => expect(screen.getByTestId('movement-after').textContent).toBe('-€30.00 after'));
    expect(warning()).not.toBeNull();
    expect(armed()).toBeNull();
    press();
    expect(armed()?.textContent).toBe('Press again to take it out.');
    expect(onDone).not.toHaveBeenCalled();
    press();
    await waitFor(() => expect(onDone).toHaveBeenCalledWith(expect.any(String), 'paid_out', 12000));
    const rows = await db.cash_movements.find().exec();
    expect(rows.map((row) => row.amountMinor).sort((left, right) => left - right)).toEqual([1000, 12000]);
  });
});

it('refuses more decimal places than the currency has, before the tap', async () => {
  const onDone = vi.fn();
  renderSheet('paid_in', 'EUR', onDone);
  typeAmount('5.123');
  typeReason('Change');
  expect(confirmButton().disabled).toBe(true);
  expect(hint()).toBe('Enter an amount with at most 2 decimal places.');
  expect(confirmButton().textContent).toBe('Put cash in');
  fireEvent.click(confirmButton());
  expect(onDone).not.toHaveBeenCalled();
  expect(await db.cash_movements.find().exec()).toHaveLength(0);
});

it('records 5.12 EUR as 512 minor units', async () => {
  const onDone = vi.fn();
  renderSheet('paid_in', 'EUR', onDone);
  typeAmount('5.12');
  typeReason('Change');
  fireEvent.click(confirmButton());
  await waitFor(() => expect(onDone).toHaveBeenCalledWith(expect.any(String), 'paid_in', 512));
  expect((await db.cash_movements.find().exec())[0]?.toJSON()).toMatchObject({ type: 'paid_in', amountMinor: 512 });
});

it('refuses a fractional yen amount and records a whole one', async () => {
  const onDone = vi.fn();
  renderSheet('paid_out', 'JPY', onDone);
  typeAmount('500.5');
  typeReason('Milk');
  expect(confirmButton().disabled).toBe(true);
  expect(hint()).toBe('Enter a whole amount.');
  typeAmount('500');
  expect(confirmButton().disabled).toBe(false);
  fireEvent.click(confirmButton());
  await waitFor(() => expect(onDone).toHaveBeenCalledWith(expect.any(String), 'paid_out', 500));
});

it('refuses an amount too large for minor units', () => {
  renderSheet('paid_in', 'EUR');
  typeAmount('99999999999999');
  typeReason('Change');
  expect(confirmButton().disabled).toBe(true);
  expect(hint()).toBe('That number is too large. Clear it to type an amount.');
  expect(confirmButton().textContent).toBe('Put cash in');
});

it('a missing reason still names a valid amount', () => {
  renderSheet('paid_in', 'EUR');
  typeAmount('5.12');
  expect(hint()).toBe('Enter a reason.');
  expect(confirmButton().textContent).toBe('Put €5.12 in');
});

// #1086: the amount is read in the store's money format; text it cannot read canonically is refused.
describe('the amount in the store money format', () => {
  const DOT = { decimalSeparator: '.', thousandSeparator: ',' };
  const COMMA = { decimalSeparator: ',', thousandSeparator: '.' };
  const APOS = { decimalSeparator: '.', thousandSeparator: "'" };
  const mount = (format?: typeof COMMA, currency = 'EUR') => {
    const sheet = (
      <RegisterHarness db={db}>
        {(register) => <MovementSheet register={register} type="paid_in" currency={currency} onOpenChange={vi.fn()} />}
      </RegisterHarness>
    );
    render(format ? <MoneyFormatProvider format={format}>{sheet}</MoneyFormatProvider> : sheet);
    fireEvent.change(screen.getByTestId('movement-reason'), { target: { value: 'Change' } });
  };
  const recorded = () => waitFor(async () => {
    const [row] = await db.cash_movements.find().exec();
    expect(row).toBeTruthy();
    return row!.amountMinor;
  });

  it('MS1: COMMA records a grouped amount', async () => {
    mount(COMMA);
    typeAmount('1.234,50');
    expect(confirmButton().disabled).toBe(false);
    fireEvent.click(confirmButton());
    expect(await recorded()).toBe(123450);
  });

  it.each([
    ['MS2', COMMA, 'EUR', '1.234.56'],
    ['MS3', DOT, 'KWD', '0,500'],
    ['MS4', APOS, 'EUR', '1,5'],
  ] as const)('%s: %j in %s refuses %j', (_id, format, currency, text) => {
    mount(format, currency);
    typeAmount(text);
    expect(confirmButton().disabled).toBe(true);
    expect(screen.getByTestId('movement-invalid').textContent).toBe('Enter a valid amount.');
  });

  it('MS5: without a provider, a keypad comma still reads and a thousands comma is still refused', async () => {
    mount();
    typeAmount('1,000');
    expect(confirmButton().disabled).toBe(true);
    typeAmount('12,5');
    expect(confirmButton().disabled).toBe(false);
    fireEvent.click(confirmButton());
    expect(await recorded()).toBe(1250);
  });
});

describe('movement keypad', () => {
  const mount = (keypad: boolean, type: 'paid_in' | 'paid_out' | 'no_sale', currency = 'EUR', comma = false) => {
    const onDone = vi.fn();
    const sheet = (
      <RegisterHarness db={db}>
        {(register) => <MovementSheet register={register} type={type} currency={currency} keypad={keypad}
          onOpenChange={vi.fn()} onDone={onDone} />}
      </RegisterHarness>
    );
    render(comma ? (
      <MoneyFormatProvider locale="en" format={{ position: 'right_space', thousandSeparator: '.', decimalSeparator: ',', symbol: '€' }}>
        {sheet}
      </MoneyFormatProvider>
    ) : sheet);
    return onDone;
  };
  const press = (...keys: string[]) => {
    for (const key of keys) fireEvent.click(screen.getByTestId(`movement-keypad-key-${key}`));
  };
  const amount = () => (screen.getByTestId('movement-amount') as HTMLInputElement).value;
  const confirmRecorded = async (onDone: ReturnType<typeof mount>, type: 'paid_in' | 'paid_out', amountMinor: number) => {
    typeReason('Change');
    fireEvent.click(confirmButton());
    await waitFor(() => expect(onDone).toHaveBeenCalledWith(expect.any(String), type, amountMinor));
    const [row] = await db.cash_movements.find().exec();
    expect(row?.toJSON()).toMatchObject({ type, amountMinor });
  };

  it('KF-6: the Paid in dialog uses the shrink keypad maximum height at 1280 x 800', () => {
    Object.defineProperty(window, 'innerHeight', { configurable: true, writable: true, value: dimensions.height });
    mount(true, 'paid_in');
    expect(screen.getByTestId('movement-keypad').style.maxHeight).toBe('280px');
  });

  it('K1: flag off leaves just the typed amount field', () => {
    mount(false, 'paid_in');
    expect(amount()).toBe('');
    expect(screen.queryByTestId('movement-keypad')).toBeNull();
  });

  it.each([
    ['K2: enters a decimal amount', 'paid_in', ['1', '2', 'decimal', '5'], '12.5', 1250],
    ['K3: backspaces a digit', 'paid_out', ['1', '2', 'backspace'], '1', 100],
    ['K5: refuses a third decimal place', 'paid_in', ['5', 'decimal', '1', '2', '9'], '5.12', 512],
    ['K8: replaces a lone zero', 'paid_in', ['0', '0', '7'], '7', 700],
  ] as const)('%s', async (_title, type, keys, field, minor) => {
    const onDone = mount(true, type);
    press(...keys);
    expect(amount()).toBe(field);
    await confirmRecorded(onDone, type, minor);
  });

  it('K4: JPY has no decimal key and records whole yen', async () => {
    const onDone = mount(true, 'paid_out', 'JPY');
    expect(screen.queryByTestId('movement-keypad-key-decimal')).toBeNull();
    press('1', '2', '0', '0');
    await confirmRecorded(onDone, 'paid_out', 1200);
  });

  it('K6: the amount and confirm label use the store decimal separator', async () => {
    const onDone = mount(true, 'paid_in', 'EUR', true);
    press('5', 'decimal', '1', '2');
    expect(amount()).toBe('5,12');
    expect(confirmButton().textContent).toBe('Put 5,12 € in');
    await confirmRecorded(onDone, 'paid_in', 512);
  });

  it('K7: a key edits the typed amount', async () => {
    const onDone = mount(true, 'paid_in');
    typeAmount('1.2');
    press('5');
    expect(amount()).toBe('1.25');
    await confirmRecorded(onDone, 'paid_in', 125);
  });

  it('K9: a no-sale shows neither the keypad nor the amount', () => {
    mount(true, 'no_sale');
    expect(screen.queryByTestId('movement-keypad')).toBeNull();
    expect(screen.queryByTestId('movement-amount')).toBeNull();
  });

  it('K10: a decimal alone cannot be recorded', async () => {
    const onDone = mount(true, 'paid_in');
    typeReason('Change');
    press('decimal');
    expect(amount()).toBe('0.');
    expect(confirmButton().disabled).toBe(true);
    fireEvent.click(confirmButton());
    expect(onDone).not.toHaveBeenCalled();
    expect(await db.cash_movements.find().exec()).toHaveLength(0);
  });
});

it('MI1: inline draws the form under a Back button and a heading, with the drawer line', () => {
  render(
    <RegisterHarness db={db}>
      {(register) => <MovementSheet inline register={register} type="paid_in" currency="EUR" registerName="Front" onOpenChange={vi.fn()} />}
    </RegisterHarness>,
  );
  expect(screen.getByTestId('movement-title').textContent).toBe('Paid in');
  expect(screen.getByTestId('movement-back').textContent).toBe('Back');
  expect(screen.getByTestId('movement-drawer-line').textContent).toMatch(/^Front/);
  expect(screen.getByTestId('movement-amount')).toBeTruthy();
  expect(confirmButton()).toBeTruthy();
});

it('MI2: Back calls onOpenChange(false) and records nothing', async () => {
  const onOpenChange = vi.fn();
  render(
    <RegisterHarness db={db}>
      {(register) => <MovementSheet inline register={register} type="paid_in" currency="EUR" onOpenChange={onOpenChange} />}
    </RegisterHarness>,
  );
  fireEvent.change(screen.getByTestId('movement-amount'), { target: { value: '20' } });
  fireEvent.click(screen.getByTestId('movement-back'));
  expect(onOpenChange).toHaveBeenCalledTimes(1);
  expect(onOpenChange).toHaveBeenCalledWith(false);
  expect(await db.cash_movements.find({ selector: { type: 'paid_in' } }).exec()).toHaveLength(0);
});

it('MI3: inline records a paid in exactly as the dialog does', async () => {
  const onOpenChange = vi.fn();
  const onDone = vi.fn();
  render(
    <RegisterHarness db={db}>
      {(register) => <MovementSheet inline register={register} type="paid_in" currency="EUR" onOpenChange={onOpenChange} onDone={onDone} />}
    </RegisterHarness>,
  );
  fireEvent.change(screen.getByTestId('movement-amount'), { target: { value: '20' } });
  fireEvent.change(screen.getByTestId('movement-reason'), { target: { value: 'Till top-up' } });
  fireEvent.click(confirmButton());
  await waitFor(async () => {
    const rows = await db.cash_movements.find({ selector: { type: 'paid_in' } }).exec();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.toJSON()).toMatchObject({ amountMinor: 2000, reason: 'Till top-up' });
  });
  expect(onDone).toHaveBeenCalledWith(expect.any(String), 'paid_in', 2000);
  expect(onOpenChange).toHaveBeenCalledWith(false);
});

it('MI4: without inline there is no Back button or inline heading', () => {
  render(
    <RegisterHarness db={db}>
      {(register) => <MovementSheet register={register} type="paid_in" currency="EUR" onOpenChange={vi.fn()} />}
    </RegisterHarness>,
  );
  expect(screen.queryByTestId('movement-back')).toBeNull();
  expect(screen.queryByTestId('movement-title')).toBeNull();
  expect(screen.getByTestId('movement-sheet')).toBeTruthy();
});

it('MI8: inline Back is disabled while the movement is recording', async () => {
  const onOpenChange = vi.fn();
  render(
    <RegisterHarness db={db}>
      {(register) => (
        <MovementSheet
          inline
          register={{ ...register, actions: { ...register.actions, recordMovement: () => new Promise<never>(() => {}) } }}
          type="paid_in"
          currency="EUR"
          onOpenChange={onOpenChange}
        />
      )}
    </RegisterHarness>,
  );
  const back = () => screen.getByTestId('movement-back') as HTMLButtonElement;
  expect(back().disabled).toBe(false);
  fireEvent.change(screen.getByTestId('movement-amount'), { target: { value: '20' } });
  fireEvent.change(screen.getByTestId('movement-reason'), { target: { value: 'Till top-up' } });
  fireEvent.click(confirmButton());
  await waitFor(() => expect(confirmButton().textContent).toBe('Recording…'));
  expect(back().disabled).toBe(true);
  fireEvent.click(back());
  expect(onOpenChange).not.toHaveBeenCalled();
});

it('Escape keeps the dialog while a movement is being recorded', async () => {
  const onOpenChange = vi.fn();
  const sheet = (
    <RegisterHarness db={db}>
      {(register) => (
        <MovementSheet
          register={{ ...register, actions: { ...register.actions, recordMovement: () => new Promise<never>(() => {}) } }}
          type="paid_in" currency="EUR" onOpenChange={onOpenChange}
        />
      )}
    </RegisterHarness>
  );
  const { unmount } = render(sheet);
  fireEvent.keyDown(document.body, { key: 'Escape' });
  expect(onOpenChange).toHaveBeenCalledWith(false);
  unmount();
  onOpenChange.mockClear();

  render(sheet);
  fireEvent.change(screen.getByTestId('movement-amount'), { target: { value: '20' } });
  fireEvent.change(screen.getByTestId('movement-reason'), { target: { value: 'Till top-up' } });
  fireEvent.click(confirmButton());
  await waitFor(() => expect(confirmButton().textContent).toBe('Recording…'));
  fireEvent.keyDown(document.body, { key: 'Escape' });
  fireEvent.keyDown(screen.getByTestId('movement-reason'), { key: 'Escape' });
  expect(onOpenChange).not.toHaveBeenCalled();
});

it('D1: a rejected drawer request keeps the recorded no sale open with both errors', async () => {
  const onOpenChange = vi.fn();
  const onDone = vi.fn();
  const onOpenDrawer = vi.fn().mockRejectedValue(new Error('Printer offline'));
  render(
    <RegisterHarness db={db}>
      {(register) => <MovementSheet register={register} type="no_sale" currency="EUR"
        onOpenChange={onOpenChange} onDone={onDone} onOpenDrawer={onOpenDrawer} />}
    </RegisterHarness>,
  );
  fireEvent.click(screen.getByTestId('movement-reason-change'));
  fireEvent.click(confirmButton());
  const alert = await screen.findByTestId('movement-drawer-error');
  expect(alert.getAttribute('role')).toBe('alert');
  expect(alert.textContent).toBe('The no sale is recorded, but the drawer did not open.');
  expect(screen.getByText('Printer offline')).toBeTruthy();
  expect(screen.getByTestId('movement-sheet')).toBeTruthy();
  await act(async () => {});
  expect(onOpenChange).not.toHaveBeenCalled();
  expect(await db.cash_movements.find().exec()).toHaveLength(1);
  expect(onDone).toHaveBeenCalledTimes(1);
});

it('D2: retrying a rejected drawer request opens the drawer without a second record or onDone', async () => {
  const onOpenChange = vi.fn();
  const onDone = vi.fn();
  const onOpenDrawer = vi.fn().mockRejectedValueOnce(new Error('Printer offline')).mockResolvedValueOnce(undefined);
  const ui = (
    <RegisterHarness db={db}>
      {(register) => <MovementSheet register={register} type="no_sale" currency="EUR"
        onOpenChange={onOpenChange} onDone={onDone} onOpenDrawer={onOpenDrawer} />}
    </RegisterHarness>
  );
  const { rerender } = render(ui);
  fireEvent.click(screen.getByTestId('movement-reason-change'));
  fireEvent.click(confirmButton());
  await screen.findByTestId('movement-drawer-error');
  // The refusal is drawn when the drawer answers, outside act, so the new press handler can still be
  // waiting for its passive effect, and a press would run the one from before it (#3338). React
  // flushes pending effects before it renders again, so the rerender puts the new handler in.
  rerender(ui);
  fireEvent.click(confirmButton());
  await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  await act(async () => {});
  expect(onOpenChange).toHaveBeenCalledTimes(1);
  expect(onOpenDrawer).toHaveBeenCalledTimes(2);
  expect(onDone).toHaveBeenCalledTimes(1);
  expect(await db.cash_movements.find().exec()).toHaveLength(1);
});

it('D3: confirm stays disabled and the sheet waits for the drawer before closing', async () => {
  let resolveDrawer!: () => void;
  const drawer = new Promise<void>((resolve) => { resolveDrawer = resolve; });
  const onOpenDrawer = vi.fn(() => drawer);
  const onOpenChange = vi.fn();
  render(
    <RegisterHarness db={db}>
      {(register) => <MovementSheet register={register} type="no_sale" currency="EUR"
        onOpenChange={onOpenChange} onOpenDrawer={onOpenDrawer} />}
    </RegisterHarness>,
  );
  fireEvent.click(screen.getByTestId('movement-reason-change'));
  fireEvent.click(confirmButton());
  await waitFor(() => expect(onOpenDrawer).toHaveBeenCalledTimes(1));
  await act(async () => {});
  expect(onOpenChange).not.toHaveBeenCalled();
  expect(confirmButton().disabled).toBe(true);
  await act(async () => resolveDrawer());
  expect(onOpenChange).toHaveBeenCalledTimes(1);
  expect(onOpenChange).toHaveBeenCalledWith(false);
});

it('D4: a synchronous drawer error leaves only the drawer to retry', async () => {
  const onOpenDrawer = vi.fn().mockImplementationOnce(() => { throw new Error('No printer'); });
  const onOpenChange = vi.fn();
  const ui = (
    <RegisterHarness db={db}>
      {(register) => <MovementSheet register={register} type="no_sale" currency="EUR"
        onOpenChange={onOpenChange} onOpenDrawer={onOpenDrawer} />}
    </RegisterHarness>
  );
  const { rerender } = render(ui);
  fireEvent.click(screen.getByTestId('movement-reason-change'));
  fireEvent.click(confirmButton());
  const alert = await screen.findByTestId('movement-drawer-error');
  expect(alert.getAttribute('role')).toBe('alert');
  expect(alert.textContent).toBe('The no sale is recorded, but the drawer did not open.');
  expect(screen.getByText('No printer')).toBeTruthy();
  await act(async () => {});
  expect(onOpenChange).not.toHaveBeenCalled();
  rerender(ui); // the new press handler is in place (#3338)
  fireEvent.click(confirmButton());
  await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  expect(onOpenChange).toHaveBeenCalledTimes(1);
  expect(onOpenDrawer).toHaveBeenCalledTimes(2);
  expect(await db.cash_movements.find().exec()).toHaveLength(1);
});

it('D5: a drawer failure locks the recorded reason and enables Open the drawer', async () => {
  const onOpenDrawer = vi.fn().mockRejectedValue(new Error('Printer offline'));
  render(
    <RegisterHarness db={db}>
      {(register) => <MovementSheet register={register} type="no_sale" currency="EUR"
        onOpenChange={vi.fn()} onOpenDrawer={onOpenDrawer} />}
    </RegisterHarness>,
  );
  fireEvent.click(screen.getByTestId('movement-reason-change'));
  fireEvent.click(confirmButton());
  await screen.findByTestId('movement-drawer-error');
  expect(reasonInput().readOnly).toBe(true);
  for (const key of ['change', 'mistake', 'drawer-check', 'other']) {
    expect(screen.getByTestId(`movement-reason-${key}`).getAttribute('aria-disabled')).toBe('true');
  }
  expect(confirmButton().disabled).toBe(false);
  expect(confirmButton().textContent).toBe('Open the drawer');
});

it('D6: inline Back can leave a recorded no sale while the drawer is pending', async () => {
  let resolveDrawer!: () => void;
  const drawer = new Promise<void>((resolve) => { resolveDrawer = resolve; });
  const onOpenDrawer = vi.fn(() => drawer);
  const onOpenChange = vi.fn();
  const { unmount } = render(
    <RegisterHarness db={db}>
      {(register) => <MovementSheet inline register={register} type="no_sale" currency="EUR"
        onOpenChange={onOpenChange} onOpenDrawer={onOpenDrawer} />}
    </RegisterHarness>,
  );
  fireEvent.click(screen.getByTestId('movement-reason-change'));
  fireEvent.click(confirmButton());
  await waitFor(() => expect(onOpenDrawer).toHaveBeenCalledTimes(1));
  await act(async () => {});
  expect(onOpenChange).not.toHaveBeenCalled();
  const back = screen.getByTestId('movement-back') as HTMLButtonElement;
  expect(back.disabled).toBe(false);
  fireEvent.click(back);
  expect(onOpenChange).toHaveBeenCalledWith(false);
  unmount();
  await act(async () => resolveDrawer());
});

it('D7: a drawer that resolves after unmount does not call onOpenChange', async () => {
  let resolveDrawer!: () => void;
  const drawer = new Promise<void>((resolve) => { resolveDrawer = resolve; });
  const onOpenDrawer = vi.fn(() => drawer);
  const onOpenChange = vi.fn();
  const { unmount } = render(
    <RegisterHarness db={db}>
      {(register) => <MovementSheet register={register} type="no_sale" currency="EUR"
        onOpenChange={onOpenChange} onOpenDrawer={onOpenDrawer} />}
    </RegisterHarness>,
  );
  fireEvent.click(screen.getByTestId('movement-reason-change'));
  fireEvent.click(confirmButton());
  await waitFor(() => expect(onOpenDrawer).toHaveBeenCalledTimes(1));
  unmount();
  resolveDrawer();
  await act(async () => {});
  expect(onOpenChange).not.toHaveBeenCalled();
});

it('D8: a failed record shows no drawer error and the next press records before opening', async () => {
  let first = true;
  const onOpenDrawer = vi.fn();
  const onOpenChange = vi.fn();
  const ui = (
    <RegisterHarness db={db}>
      {(register) => <MovementSheet type="no_sale" currency="EUR"
        register={{ ...register, actions: { ...register.actions, recordMovement: (movement) => {
          if (!first) return register.actions.recordMovement(movement);
          first = false;
          return Promise.reject(new Error('Offline'));
        } } }}
        onOpenChange={onOpenChange} onOpenDrawer={onOpenDrawer} />}
    </RegisterHarness>
  );
  const { rerender } = render(ui);
  fireEvent.click(screen.getByTestId('movement-reason-change'));
  fireEvent.click(confirmButton());
  await screen.findByText('Offline');
  await act(async () => {});
  expect(screen.queryByTestId('movement-drawer-error')).toBeNull();
  expect(onOpenDrawer).not.toHaveBeenCalled();
  rerender(ui); // the new press handler is in place (#3338)
  fireEvent.click(confirmButton());
  await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  expect(onOpenDrawer).toHaveBeenCalledTimes(1);
  expect(await db.cash_movements.find().exec()).toHaveLength(1);
});

it('D9: a finished synchronous drawer request allows a new no sale on the same sheet', async () => {
  const onOpenDrawer = vi.fn();
  const onOpenChange = vi.fn();
  render(
    <RegisterHarness db={db}>
      {(register) => <MovementSheet register={register} type="no_sale" currency="EUR"
        onOpenChange={onOpenChange} onOpenDrawer={onOpenDrawer} />}
    </RegisterHarness>,
  );
  fireEvent.click(screen.getByTestId('movement-reason-change'));
  fireEvent.click(confirmButton());
  await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  fireEvent.click(confirmButton());
  await waitFor(() => expect(onOpenChange).toHaveBeenCalledTimes(2));
  expect(onOpenDrawer).toHaveBeenCalledTimes(2);
  expect(await db.cash_movements.find().exec()).toHaveLength(2);
});

it('D10: switching to Pay in after a drawer failure records the pay in separately', async () => {
  const onOpenChange = vi.fn();
  const onOpenDrawer = vi.fn().mockRejectedValue(new Error('Printer offline'));
  const sheet = (type: 'no_sale' | 'paid_in') => (
    <RegisterHarness db={db}>
      {(register) => <MovementSheet register={register} type={type} currency="EUR"
        onOpenChange={onOpenChange} onOpenDrawer={onOpenDrawer} />}
    </RegisterHarness>
  );
  const { rerender } = render(sheet('no_sale'));
  fireEvent.click(screen.getByTestId('movement-reason-change'));
  fireEvent.click(confirmButton());
  await screen.findByTestId('movement-drawer-error');

  rerender(sheet('paid_in'));
  expect(screen.queryByTestId('movement-drawer-error')).toBeNull();
  expect(screen.queryByText('Printer offline')).toBeNull();
  expect(reasonInput().readOnly).toBe(false);
  fireEvent.change(screen.getByTestId('movement-amount'), { target: { value: '20' } });
  fireEvent.click(screen.getByTestId('movement-reason-bank'));
  expect(reasonInput().value).toBe('Bank');
  fireEvent.click(confirmButton());
  await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  expect(onOpenChange).toHaveBeenCalledTimes(1);
  expect(onOpenDrawer).toHaveBeenCalledTimes(1);
  const rows = await db.cash_movements.find().exec();
  expect(rows).toHaveLength(2);
  expect(rows.filter((row) => row.type === 'no_sale')).toHaveLength(1);
  expect(rows.find((row) => row.type === 'paid_in')?.amountMinor).toBe(2000);
});

it('D11: returning to No sale after switching to Pay in records a new no sale', async () => {
  const onOpenChange = vi.fn();
  const onOpenDrawer = vi.fn().mockRejectedValueOnce(new Error('Printer offline')).mockResolvedValueOnce(undefined);
  const sheet = (type: 'no_sale' | 'paid_in') => (
    <RegisterHarness db={db}>
      {(register) => <MovementSheet register={register} type={type} currency="EUR"
        onOpenChange={onOpenChange} onOpenDrawer={onOpenDrawer} />}
    </RegisterHarness>
  );
  const { rerender } = render(sheet('no_sale'));
  fireEvent.click(screen.getByTestId('movement-reason-change'));
  fireEvent.click(confirmButton());
  await screen.findByTestId('movement-drawer-error');

  rerender(sheet('paid_in'));
  rerender(sheet('no_sale'));
  fireEvent.click(confirmButton());
  await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  expect(onOpenDrawer).toHaveBeenCalledTimes(2);
  const rows = await db.cash_movements.find().exec();
  expect(rows.map((row) => row.type)).toEqual(['no_sale', 'no_sale']);
});

it('D12: hiding and showing the inline sheet after a drawer failure retries only the drawer', async () => {
  const onOpenChange = vi.fn();
  const onOpenDrawer = vi.fn().mockRejectedValueOnce(new Error('Printer offline')).mockResolvedValueOnce(undefined);
  const sheet = (mode: 'visible' | 'hidden') => (
    <RegisterHarness db={db}>
      {(register) => (
        <Activity mode={mode}>
          <MovementSheet inline register={register} type="no_sale" currency="EUR"
            onOpenChange={onOpenChange} onOpenDrawer={onOpenDrawer} />
        </Activity>
      )}
    </RegisterHarness>
  );
  const { rerender } = render(sheet('visible'));
  fireEvent.click(screen.getByTestId('movement-reason-change'));
  fireEvent.click(confirmButton());
  await screen.findByTestId('movement-drawer-error');

  rerender(sheet('hidden'));
  rerender(sheet('visible'));
  expect(screen.getByTestId('movement-drawer-error')).toBeTruthy();
  fireEvent.click(confirmButton());
  await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  expect(onOpenChange).toHaveBeenCalledTimes(1);
  expect(onOpenDrawer).toHaveBeenCalledTimes(2);
  const rows = await db.cash_movements.find().exec();
  expect(rows.map((row) => row.type)).toEqual(['no_sale']);
});
