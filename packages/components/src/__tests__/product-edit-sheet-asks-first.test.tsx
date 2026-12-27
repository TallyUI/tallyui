/** #3363: a new store value never slips in under unsaved text in the product edit sheet. R1 to R20 are the rows of the spec's table. */
import { useState } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConnectorProvider, type Cashier, type ProductEdit, type ProductEditChange, type ProductEditField, type ProductEditSnapshot, type SyncContext } from '@tallyui/core';
import { medusaConnector, medusaProductTraits } from '@tallyui/connector-medusa';
import { useProductEdit, type ProductEditCell, type ProductEditController, type ProductEditNotice } from '@tallyui/pos';
import { PortalHost } from '@tallyui/primitives';
import { ProductEditSheet } from '../product/product-edit-sheet';
import { Select } from '../ui/select';
import { findFiber } from './fiber';

vi.mock('../product/keypad-cells', () => ({ KEYPAD_CELLS: false }));
vi.mock('react-native', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react-native')>()),
  useWindowDimensions: () => ({ width: 1280, height: 800, scale: 1, fontScale: 1 }),
}));
vi.setConfig({ testTimeout: 20_000 });
afterEach(cleanup);

const ID = 'product-edit-sheet';
const MEANWHILE = 'Changed in the store while you were editing.';
const product = { productId: 'mug' };
const doc = { id: 'mug', title: 'Mug', status: 'published', variants: [{ id: 'grey', title: 'Grey', sku: 'GREY',
  prices: [{ amount: 20, currency_code: 'eur' }], manage_inventory: true, inventory_quantity: 52 }] };
const STATUSES = [{ value: 'publish', label: 'Published', leavesTill: false }, { value: 'draft', label: 'Draft', leavesTill: true },
  { value: 'pending', label: 'Pending review', leavesTill: false }, { value: 'private', label: 'Private', leavesTill: false }];
const CUPS = [{ id: 'c1', name: 'Cups' }, { id: 'c2', name: 'Plates' }, { id: 'c3', name: 'Bowls' }];

const queryId = (part: string) => screen.queryByTestId<HTMLInputElement>(`${ID}-${part}`);
const byId = (part: string) => screen.getByTestId<HTMLInputElement>(`${ID}-${part}`);
const press = (part: string) => act(async () => { fireEvent.click(byId(part)); });
const type = (part: string, value: string) => fireEvent.change(byId(part), { target: { value } });
const disabled = (part: string) => byId(part).getAttribute('aria-disabled') === 'true';
/** The handler a control has now; kept in a variable, it is the one drawn before what comes next. */
const handler = <A extends unknown[]>(part: string, prop = 'onPress') => findFiber(byId(part), ({ memoizedProps }) =>
  memoizedProps?.testID === `${ID}-${part}` && typeof memoizedProps[prop] === 'function')!.memoizedProps![prop] as (...args: A) => void;
/** The end of a held press: the handler runs whatever `disabled` says. */
const run = (onPress: () => void) => act(async () => { onPress(); });

type Value = string | null | readonly string[];
interface Kind { id: string; field: ProductEditField; key?: string; save: string; base: Value; mine: Value; theirs: Value; newest: Value;
  /** The snapshot keys that hold this row's value. */
  store: (value: Value) => ProductEditSnapshot; edit: (value: Value) => void; shows: () => Value; line: (value: Value) => string; to: (value: Value) => unknown }
const asIs = (value: Value) => value as string;
const nameOf = (list: readonly { value: string; label: string }[], value: Value) => list.find((option) => option.value === value)!.label;
const onPick = () => {
  const pick = findFiber(byId('status-select'), (fiber) => fiber.type === Select)!.memoizedProps!.onValueChange as (option: object) => void;
  return (value: Value) => act(() => { pick({ value, label: nameOf(STATUSES, value) }); });
};
const ticked = () => CUPS.map(({ id }) => id).filter((id) => byId(`category-${id}`).getAttribute('aria-checked') === 'true');
const metaOf = (values: Record<string, string>): ProductEditSnapshot => ({ meta: { values, locked: [], lockedPrefixes: [] } });

const NAME: Kind = { id: 'name', field: 'name', save: 'save-name', base: 'Mug', mine: 'Cup', theirs: 'Mug (store)', newest: 'Mug 2',
  store: (value) => ({ name: { value: asIs(value) } }), edit: (value) => type('input-name', asIs(value)), shows: () => byId('input-name').value, line: asIs, to: asIs };
const SKU: Kind = { id: 'sku', field: 'sku', save: 'save-sku', base: 'GREY', mine: 'RED', theirs: null, newest: 'BLUE',
  store: (value) => ({ sku: { value: value as string | null } }), edit: (value) => type('input-sku', asIs(value) ?? ''),
  shows: () => byId('input-sku').value || null, line: (value) => asIs(value) ?? 'no SKU', to: asIs };
const STATUS: Kind = { id: 'status', field: 'status', save: 'save-status', base: 'publish', mine: 'pending', theirs: 'draft', newest: 'private',
  store: (value) => ({ status: { value: asIs(value), options: STATUSES } }), edit: (value) => onPick()(value),
  shows: () => STATUSES.find(({ label }) => byId('status-select').textContent === label)?.value ?? null, line: (value) => nameOf(STATUSES, value), to: asIs };
const CATEGORIES: Kind = { id: 'categories', field: 'categories', save: 'save-categories', base: ['c1'], mine: ['c1', 'c2'], theirs: ['c3'], newest: ['c1', 'c3'],
  store: (value) => ({ categories: { label: 'Categories', ids: value as string[], options: CUPS } }),
  edit: (value) => { for (const { id } of CUPS) if (ticked().includes(id) !== value!.includes(id)) fireEvent.click(byId(`category-${id}`)); },
  shows: ticked, line: (value) => (value as string[]).map((id) => CUPS.find((cup) => cup.id === id)!.name).join(', ') || 'no categories', to: (value) => value };
const SIZE: Kind = { id: 'meta-size', field: 'meta', key: 'size', save: 'meta-size-save', base: 'Large', mine: 'Small', theirs: 'Medium', newest: 'Huge',
  store: (value) => metaOf({ size: asIs(value), origin: 'Kenya' }), edit: (value) => type('meta-size-value', asIs(value)),
  shows: () => byId('meta-size-value').value, line: asIs, to: (value) => ({ key: 'size', value }) };
const EVERY = [NAME, SKU, STATUS, CATEGORIES, SIZE];

const START: ProductEditSnapshot = Object.assign({}, ...EVERY.map((kind) => kind.store(kind.base)));
/** Every field as at the start, with these rows' values. A new object each time, as a store's answer is. */
const holding = (...rows: readonly (readonly [Kind, Value])[]): ProductEditSnapshot => Object.assign({}, START, ...rows.map(([kind, value]) => kind.store(value)));
const tagOf = ({ field, key }: Kind) => (key === undefined ? { field } : { field, key });
const conflict = (kind: Kind, value: Value): ProductEditNotice => ({ kind: 'conflict', ...tagOf(kind), snapshot: holding([kind, value]) });
const refused = (kind: Kind): ProductEditNotice => ({ kind: 'refused', ...tagOf(kind), code: 'invalid' });

const boxes = () => screen.queryAllByTestId(new RegExp(`^${ID}-.*-conflict$`)).length;
/** The question about `value`: both buttons, the draft kept, Save off. */
function expectQuestion(kind: Kind, value: Value, draft = kind.mine) {
  expect(queryId(`${kind.id}-conflict`)?.textContent).toBe(`${MEANWHILE}${kind.line(value)}Use the store'sKeep mine`);
  expect(kind.shows()).toEqual(draft);
  expect(disabled(kind.save)).toBe(true);
}
/** No question, and Save is on (`kept`) or off (`clean`). */
function expectRow(kind: Kind, state: 'kept' | 'clean', value: Value) {
  expect(queryId(`${kind.id}-conflict`)).toBeNull();
  expect(kind.shows()).toEqual(value);
  expect(disabled(kind.save)).toBe(state === 'clean');
}

/** The sheet on a fake controller. As the real one, `commit` sets the cell to `saving` in the same call, with the old snapshot. */
function start() {
  let put!: (cell: ProductEditCell | ((cell: ProductEditCell) => ProductEditCell)) => void;
  const commit = vi.fn<ProductEditController['commit']>(() => put(({ snapshot }) => ({ phase: 'saving', snapshot, notice: null })));
  const rest = { targetOf: () => product, open: vi.fn(), dismiss: vi.fn() };
  function Host() {
    const [cell, setCell] = useState<ProductEditCell>({ phase: 'open', snapshot: START, notice: null });
    put = setCell;
    return <ProductEditSheet doc={doc} edit={{ ...rest, commit, stateOf: () => cell }} traits={medusaProductTraits} open onOpenChange={() => {}} />;
  }
  render(<ConnectorProvider connector={medusaConnector} traitContext={{ currency: 'EUR' }}><Host /><PortalHost /></ConnectorProvider>);
  const cell = (next: ProductEditCell) => act(() => { put(next); });
  /** The cell opens on this snapshot; the last notice is the newest one. */
  const give = (snapshot: ProductEditSnapshot, ...notices: ProductEditNotice[]) => cell({ phase: 'open', snapshot, notice: notices.at(-1) ?? null,
    ...(notices.length > 1 ? { earlierNotices: notices.slice(0, -1) } : {}) });
  return { commit, cell, give };
}
/** The row changed to `mine`; with `saved`, its Save pressed and the cell saving. */
function changed(kind: Kind) {
  const sheet = start();
  kind.edit(kind.mine);
  expectRow(kind, 'kept', kind.mine);
  return sheet;
}
async function saving(kind: Kind, value = kind.mine) {
  const sheet = start();
  kind.edit(value);
  await press(kind.save);
  expect(sheet.commit).toHaveBeenCalledTimes(1);
  expect(queryId('busy')).not.toBeNull();
  return sheet;
}

describe('a new store value under changed text', () => {
  it.each(EVERY)('R1 $id: a clean row shows it without a question', (kind) => {
    start().give(holding([kind, kind.theirs]));
    expectRow(kind, 'clean', kind.theirs);
  });

  it.each(EVERY)('R2 $id: the same value again keeps the draft and Save', (kind) => {
    changed(kind).give(holding());
    expectRow(kind, 'kept', kind.mine);
  });

  it.each(EVERY)('R3 $id: another value asks, and Save is off', async (kind) => {
    const { give, commit } = changed(kind);
    give(holding([kind, kind.theirs]));
    expectQuestion(kind, kind.theirs);
    expect(boxes()).toBe(1);
    await press(kind.save);
    expect(commit).not.toHaveBeenCalled();
  });

  it.each([[SIZE, '', '(empty)'], [CATEGORIES, [], 'no categories']] as const)('R3 $id: the question names an empty value', (kind, value, line) => {
    changed(kind).give(holding([kind, value]));
    expect(byId(`${kind.id}-conflict`).textContent).toBe(`${MEANWHILE}${line}Use the store'sKeep mine`);
  });

  it('R3 two custom fields: only the changed one asks, and the clean one is still saved', async () => {
    const { give, commit } = changed(SIZE);
    give({ ...START, ...metaOf({ size: 'Medium', origin: 'Peru' }) });
    expectQuestion(SIZE, 'Medium');
    expect(boxes()).toBe(1);
    expect(byId('meta-origin-value').value).toBe('Peru');
    expect([disabled('meta-origin-save'), disabled('meta-origin-remove'), disabled('meta-size-remove')]).toEqual([true, false, true]);
    type('meta-origin-value', 'Chile');
    await press('meta-origin-save');
    expect(commit).toHaveBeenCalledExactlyOnceWith(product, 'meta', { key: 'origin', value: 'Chile' });
  });

  it.each(EVERY)('R4 $id: the value that was typed makes the row clean', (kind) => {
    changed(kind).give(holding([kind, kind.mine]));
    expectRow(kind, 'clean', kind.mine);
  });

  it.each(EVERY)('R5/R6 $id: the question takes the next value with new buttons, and goes when the store holds the draft', (kind) => {
    const { give } = changed(kind);
    give(holding([kind, kind.theirs]));
    const button = byId(`${kind.id}-keep-mine`);
    give(holding([kind, kind.newest]));
    expectQuestion(kind, kind.newest);
    expect(byId(`${kind.id}-keep-mine`)).not.toBe(button);
    give(holding([kind, kind.mine]));
    expectRow(kind, 'clean', kind.mine);
  });

  it.each(EVERY)("R7 $id: Use the store's shows the store's value and sends nothing", async (kind) => {
    const { give, commit } = changed(kind);
    give(holding([kind, kind.theirs]));
    await press(`${kind.id}-use-store`);
    expectRow(kind, 'clean', kind.theirs);
    expect(commit).not.toHaveBeenCalled();
  });

  it.each(EVERY)('R8 $id: Keep mine turns Save on, and it sends the draft', async (kind) => {
    const { give, commit } = changed(kind);
    give(holding([kind, kind.theirs]));
    await press(`${kind.id}-keep-mine`);
    expectRow(kind, 'kept', kind.mine);
    await press(kind.save);
    expect(commit).toHaveBeenCalledExactlyOnceWith(product, kind.field, kind.to(kind.mine));
  });

  it.each(EVERY)("R9 $id: typing on keeps the question; the store's own value makes the row clean", (kind) => {
    changed(kind).give(holding([kind, kind.theirs]));
    kind.edit(kind.newest);
    expectQuestion(kind, kind.theirs, kind.newest);
    kind.edit(kind.theirs);
    expectRow(kind, 'clean', kind.theirs);
  });

  it.each(EVERY)('R18 $id: a snapshot without the field is no news; the field is compared when it comes back', (kind) => {
    const { [kind.field as keyof ProductEditSnapshot]: _, ...without } = START;
    const { give } = changed(kind);
    give(without);
    expect(queryId(kind.save)).toBeNull();
    give(holding());
    expectRow(kind, 'kept', kind.mine);
    give(without);
    give(holding([kind, kind.theirs]));
    expectQuestion(kind, kind.theirs);
  });
});

describe('the answer to an own save', () => {
  it.each(EVERY.flatMap((kind) => [{ id: kind.id, kind, when: 'last', more: [] }, { id: kind.id, kind, when: 'earlier', more: [refused(kind === SKU ? NAME : SKU)] }]))(
    'R10/R11 $id: a conflict ($when notice) is told once; a later value asks', async ({ kind, more }) => {
      const { give } = await saving(kind);
      const notice = conflict(kind, kind.theirs);
      give(holding([kind, kind.theirs]), notice, ...more);
      expect(queryId(`notice-${kind.field}`)).not.toBeNull();
      expectRow(kind, 'kept', kind.mine);
      give(holding([kind, kind.newest]), notice, ...more);
      expectQuestion(kind, kind.newest);
    });

  it('R10 a conflict on one custom field does not silence the question on another', async () => {
    const { give } = await saving(SIZE);
    type('meta-origin-value', 'Chile');
    const snapshot = { ...START, ...metaOf({ size: 'Medium', origin: 'Peru' }) };
    give(snapshot, { kind: 'conflict', field: 'meta', key: 'size', snapshot });
    expectRow(SIZE, 'kept', 'Small');
    expect(byId('meta-origin-conflict').textContent).toContain('Peru');
    expect(disabled('meta-origin-save')).toBe(true);
  });

  const CLEANED: readonly (readonly [Kind, Value, Value])[] = [[NAME, ' Cup ', 'Cup'], [NAME, 'Cup <b>', 'Cup'], [SKU, 'red', 'RED'],
    [CATEGORIES, ['c1', 'c2'], ['c2']], [SIZE, ' Small ', 'Small'], [SIZE, 'Small <b>', 'Small']];
  it.each(CLEANED.flatMap(([kind, sent, stored]) => (['saved', 'already'] as const).map((answer) => ({ id: kind.id, kind, sent, stored, answer }))))(
    'R12 $id: $sent stored as $stored ($answer) is taken without a question', async ({ kind, sent, stored, answer }) => {
      const { give } = await saving(kind, sent);
      const snapshot = holding([kind, stored]);
      give(snapshot, ...(answer === 'already' ? [{ kind: answer, ...tagOf(kind), snapshot }] : []));
      expectRow(kind, 'clean', stored);
    });

  it.each(EVERY)('R13 $id: what was typed during the save stays, with Save on', async (kind) => {
    const { give } = await saving(kind);
    kind.edit(kind.newest);
    give(holding([kind, kind.mine]));
    expectRow(kind, 'kept', kind.newest);
    give(holding([kind, kind.theirs]));
    expectQuestion(kind, kind.theirs, kind.newest);
  });

  it.each(EVERY)('R14 $id: a refusal keeps the draft; the save is forgotten, so a later value asks', async (kind) => {
    const { give } = await saving(kind);
    give(holding(), refused(kind));
    expect(queryId(`notice-${kind.field}`)).not.toBeNull();
    expectRow(kind, 'kept', kind.mine);
    give(holding([kind, kind.theirs]));
    expectQuestion(kind, kind.theirs);
  });

  it.each(EVERY)('R14 $id: a refusal next to another value shows both', async (kind) => {
    const { give } = await saving(kind);
    give(holding([kind, kind.theirs]), refused(kind));
    expect(queryId(`notice-${kind.field}`)).not.toBeNull();
    expectQuestion(kind, kind.theirs);
  });

  it.each(EVERY)('R15/R16/R17 $id: after an unconfirmed save the next read decides', async (kind) => {
    for (const [value, expected] of [[kind.base, 'kept'], [kind.mine, 'clean'], [kind.theirs, 'question']] as const) {
      const { cell, give } = await saving(kind);
      const notice: ProductEditNotice = { kind: 'unconfirmed', ...tagOf(kind), error: new Error('offline') };
      cell({ phase: 'idle', snapshot: null, notice });
      expect(queryId('read-again')).not.toBeNull();
      cell({ phase: 'reading', snapshot: null, notice });
      give(holding([kind, value]), notice);
      if (expected === 'question') expectQuestion(kind, value);
      else expectRow(kind, expected, kind.mine);
      cleanup();
    }
  });

  it('two saves in one go: the SKU is saved, the name refused, and a third name asks', async () => {
    const { give, commit } = start();
    for (const kind of [NAME, SKU]) kind.edit(kind.mine);
    await act(async () => { for (const kind of [SKU, NAME]) fireEvent.click(byId(kind.save)); });
    expect(commit).toHaveBeenCalledTimes(2);
    give(holding([SKU, SKU.mine], [NAME, NAME.theirs]), refused(NAME));
    expectRow(SKU, 'clean', SKU.mine);
    expectQuestion(NAME, NAME.theirs);
  });

  it.each(EVERY)('two saves in one go: the waiting one ($id) was dropped without a word, so its text and Save stay', async (kind) => {
    const { give, commit } = start();
    const first = kind === SKU ? NAME : SKU;
    for (const each of [first, kind]) each.edit(each.mine);
    await act(async () => { for (const each of [first, kind]) fireEvent.click(byId(each.save)); });
    expect(commit).toHaveBeenCalledTimes(2);
    give(holding([first, first.mine]));
    expectRow(first, 'clean', first.mine);
    expectRow(kind, 'kept', kind.mine);
    // The dropped save is forgotten too.
    give(holding([first, first.mine], [kind, kind.theirs]));
    expectQuestion(kind, kind.theirs);
  });

  it('a save the controller ignored is forgotten before the next one', async () => {
    const { give, commit } = changed(NAME);
    SKU.edit(SKU.mine);
    commit.mockImplementationOnce(() => {});
    await press('save-name');
    await press('save-sku');
    give(holding([SKU, SKU.mine], [NAME, NAME.theirs]));
    expectRow(SKU, 'clean', SKU.mine);
    expectQuestion(NAME, NAME.theirs);
  });

  it('a save the controller ignored while a new store value arrives does not count as saved', () => {
    const { give, commit } = changed(NAME);
    commit.mockImplementationOnce(() => {});
    // One render sees both the press and the new value.
    act(() => {
      fireEvent.click(byId('save-name'));
      give(holding([NAME, NAME.theirs]));
    });
    expect(commit).toHaveBeenCalledTimes(1);
    expectQuestion(NAME, NAME.theirs);
  });
});

describe('an edit or a press that began before the value arrived', () => {
  it.each([[NAME, 'input-name'], [SKU, 'input-sku'], [SIZE, 'meta-size-value']] as const)(
    '$id: a late edit asks, and a replaced clean text gets a new input', (kind, input) => {
      const { give } = start();
      const old = handler<[string]>(input, 'onChangeText');
      const field = byId(input);
      give(holding([kind, kind.newest]));
      expectRow(kind, 'clean', kind.newest);
      const replaced = byId(input);
      expect(replaced).not.toBe(field);
      act(() => { old(asIs(kind.mine)); });
      expectQuestion(kind, kind.newest);
      // Under changed text the input stays: a focused one keeps its keyboard.
      give(holding([kind, kind.theirs]));
      expect(byId(input)).toBe(replaced);
    });

  it('a late tick is added to the new list; a late untick leaves the new list', () => {
    const { give } = start();
    const [untick, tick] = ['category-c1', 'category-c2'].map((part) => handler<[boolean]>(part, 'onCheckedChange'));
    give(holding([CATEGORIES, ['c3']]));
    act(() => { untick!(false); });
    expectRow(CATEGORIES, 'clean', ['c3']);
    act(() => { tick!(true); });
    expectQuestion(CATEGORIES, ['c3'], ['c2', 'c3']);
  });

  it("a late edit of one custom field does not undo another one's new value", () => {
    const { give } = start();
    const old = handler<[string]>('meta-size-value', 'onChangeText');
    give({ ...START, ...metaOf({ size: 'Large', origin: 'Peru' }) });
    act(() => { old('Small'); });
    expect(byId('meta-origin-value').value).toBe('Peru');
    expectRow(SIZE, 'kept', 'Small');
  });

  it.each(EVERY)('$id: a held Save sends nothing once the row asks, nor during a save', async (kind) => {
    const { give, cell, commit } = changed(kind);
    give(holding([kind, kind.theirs]));
    await run(handler(kind.save));
    expect(commit).not.toHaveBeenCalled();
    expectQuestion(kind, kind.theirs);
    await press(`${kind.id}-keep-mine`);
    cell({ phase: 'saving', snapshot: holding([kind, kind.theirs]), notice: null });
    await run(handler(kind.save));
    expect(commit).not.toHaveBeenCalled();
  });

  it.each(EVERY)('$id: a choice made for the last value does not answer for the next one', async (kind) => {
    const { give } = changed(kind);
    give(holding([kind, kind.theirs]));
    const old = ['keep-mine', 'use-store'].map((part) => handler(`${kind.id}-${part}`));
    give(holding([kind, kind.newest]));
    for (const choose of old) await run(choose);
    expectQuestion(kind, kind.newest);
  });

  it('a held Remove sends nothing once its field asks', async () => {
    const { give, commit } = changed(SIZE);
    expect(disabled('meta-size-remove')).toBe(false);
    give(holding([SIZE, SIZE.theirs]));
    await run(handler('meta-size-remove'));
    expect(commit).not.toHaveBeenCalled();
    await press('meta-size-keep-mine');
    await press('meta-size-remove');
    expect(commit).toHaveBeenCalledExactlyOnceWith(product, 'meta', { key: 'size', value: null });
  });

  it('M1 a Remove that began before another value arrived sends nothing', async () => {
    const { give, commit } = start();
    const old = byId('meta-size-remove');
    give(holding([SIZE, SIZE.theirs]));
    expect(byId('meta-size-remove')).not.toBe(old);
    expect(document.contains(old)).toBe(false);
    fireEvent.click(old);
    expect(commit).not.toHaveBeenCalled();
    await press('meta-size-remove');
    expect(commit).toHaveBeenCalledExactlyOnceWith(product, 'meta', { key: 'size', value: null });
  });

  it('M2 a re-read without a new value for the field keeps the Remove button', () => {
    const { give } = start();
    const remove = byId('meta-size-remove');
    give(holding());
    expect(byId('meta-size-remove')).toBe(remove);
    give(holding([NAME, NAME.theirs]));
    expect(byId('meta-size-remove')).toBe(remove);
  });

  it.each([
    ['the store moved', ({ give }) => give(holding([STATUS, 'private']))],
    ['the store took it', ({ give }) => give(holding([STATUS, 'draft']))],
    ['another status was picked', (_, late) => late('pending')],
    ['nothing changed', () => {}],
  ] as readonly [string, (sheet: ReturnType<typeof start>, late: (value: Value) => void) => void][])(
    'Confirm sends only the status it named, and only while it may be saved: %s', async (what, meanwhile) => {
      const sheet = start();
      STATUS.edit('draft');
      const late = onPick();
      await press('save-status');
      expect(byId('status-confirm').textContent).toContain('Saving “Draft”');
      meanwhile(sheet, late);
      expect(byId('status-confirm').textContent).toContain('Saving “Draft”');
      await press('status-confirm-confirm');
      expect(queryId('status-confirm')).toBeNull();
      expect(sheet.commit.mock.calls).toEqual(what === 'nothing changed' ? [[product, 'status', 'draft']] : []);
    });
});

describe('on the real useProductEdit', () => {
  const cashier: Cashier = { id: '1', name: 'Ana', permissions: ['editProducts'] };
  const contextOf = (region: string): SyncContext => ({ connectorId: 'fake', baseUrl: 'https://store.test', headers: {}, pricingContext: { region } });
  const targetOf = () => product;

  /** A store that answers at once and refuses an old `from`. The question is open: the SKU was saved after someone else renamed the product. */
  async function asked() {
    const store = { name: 'Mug', sku: 'GREY' as string | null };
    const sent: ProductEditChange[] = [];
    const snapshot = (): ProductEditSnapshot => ({ name: { value: store.name }, sku: { value: store.sku } });
    const productEdit: ProductEdit = {
      read: async () => snapshot(),
      update: async (_, __, change) => {
        sent.push(change);
        const field = change.field as 'name' | 'sku';
        if (store[field] !== change.from) return { status: 'conflict', snapshot: snapshot() };
        Object.assign(store, { [field]: change.to });
        return { status: 'saved', snapshot: snapshot() };
      },
    };
    let setContext!: (context: SyncContext) => void;
    function Host() {
      const [context, set] = useState(() => contextOf('a'));
      setContext = set;
      const edit = useProductEdit({ productEdit, context, cashier, targetOf })!;
      return <ProductEditSheet doc={doc} edit={edit} traits={medusaProductTraits} open onOpenChange={() => {}} />;
    }
    await act(async () => { render(<ConnectorProvider connector={medusaConnector} traitContext={{ currency: 'EUR' }}><Host /><PortalHost /></ConnectorProvider>); });
    for (const kind of [NAME, SKU]) kind.edit(kind.mine);
    store.name = 'Mug (store)';
    await press('save-sku');
    expect(sent).toEqual([{ field: 'sku', from: 'GREY', to: 'RED' }]);
    expectRow(SKU, 'clean', 'RED');
    expectQuestion(NAME, 'Mug (store)');
    return { store, sent, session: (region: string) => act(async () => { setContext(contextOf(region)); }) };
  }

  it("the other person's name is not overwritten unseen; Keep mine and Save send from the store's newest name", async () => {
    const { store, sent } = await asked();
    await press('save-name');
    expect(sent).toHaveLength(1);
    expect(store.name).toBe('Mug (store)');
    await press('name-keep-mine');
    await press('save-name');
    expect(sent.slice(1)).toEqual([{ field: 'name', from: 'Mug (store)', to: 'Cup' }]);
    expectRow(NAME, 'clean', 'Cup');
  });

  it('R19 the end of the session drops the draft and the question', async () => {
    const { session } = await asked();
    await session('b');
    expectRow(NAME, 'clean', 'Mug (store)');
    NAME.edit('Cup');
    expectRow(NAME, 'kept', 'Cup');
  });
});
