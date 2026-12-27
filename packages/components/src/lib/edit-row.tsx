/** One editable row: the store's value, the text on it, and the question when the store's value changes under changed text (#3363).
 * The order edit form and the product edit sheet share it, so both keep the same rules. */
import type { Dispatch, SetStateAction } from 'react';
import { View } from 'react-native';
import type { useT } from '../i18n';
import { Button } from '../ui/button';
import { Text } from '../ui/text';

/** `base` is what the next call sends as `from` (E4); `seen` is the last value given, to notice a re-read. `fresh` is the store's value
 * in the box: a conflict answer's, or with `meanwhile` one that arrived under a changed draft; `count` numbers the questions in one open box.
 * `moves` counts the changes to `base` that came as a new value, so an older handler is known; `field` keys the input. */
export interface RowState<T> { seen: T; base: T; draft: T; moves: number; field: number; fresh?: { value: T; meanwhile?: boolean; count?: number }; error?: string }
/** `unchanged` is one test for a clean draft, the verb and a re-read. `resets`: another store value drops the pick; else the draft stays. */
export interface RowKind<T> { same: (a: T, b: T) => boolean; unchanged: (draft: T, base: T) => boolean; resets: boolean }
export type RowHandle<T, S extends RowState<T> = RowState<T>> = readonly [S, Dispatch<SetStateAction<S>>, RowKind<T>];

export const startRow = <T,>(value: T): RowState<T> => ({ seen: value, base: value, draft: value, moves: 0, field: 0 });

/** E4: the store's value changed. The base takes it, but a changed draft never follows unseen: the cashier is asked, or the pick is dropped. */
export function follow<T, S extends RowState<T>>(state: S, value: T, { unchanged, resets }: RowKind<T>): S {
  const clean = unchanged(state.draft, state.base);
  if (unchanged(value, state.base)) return { ...state, seen: value, base: value, draft: clean ? value : state.draft };
  const next = { ...state, seen: value, base: value, moves: state.moves + 1 };
  // A new field: React Native gives the newest handler a key that was pressed on the old text.
  if (clean) return { ...next, draft: value, field: state.field + 1, fresh: undefined };
  // The store already holds the draft: a failed save had landed, or someone wrote the same.
  if (unchanged(state.draft, value)) return { ...next, draft: value, fresh: undefined, error: undefined };
  return { ...next, draft: resets ? value : state.draft, fresh: { value, meanwhile: true, count: (state.fresh?.count ?? 0) + 1 } };
}

/** `change` gets the newest draft. An edit made before the store's last change counts as made first: `follow` brings that change to it. */
export const changeDraft = <T, S extends RowState<T>>([drawn, setState, kind]: RowHandle<T, S>, change: (draft: T) => T) => setState((current) => {
  const edited = { ...current, draft: change(current.draft) };
  return current.moves === drawn.moves ? edited : { ...follow<T, S>({ ...edited, base: drawn.base }, current.base, kind), seen: current.seen };
});
export const setDraft = <T, S extends RowState<T>>(handle: RowHandle<T, S>, draft: T) => changeDraft(handle, () => draft);
export const dirty = <T, S extends RowState<T>>([state, , kind]: RowHandle<T, S>) => !kind.unchanged(state.draft, state.base);
/** The store's value arrived under a changed draft that is kept: the cashier chooses before the next save. */
const asks = <T, S extends RowState<T>>([state, , kind]: RowHandle<T, S>) => !!state.fresh?.meanwhile && !kind.resets;
/** The one condition for the verb and for the call it makes. */
export const offers = <T, S extends RowState<T>>(handle: RowHandle<T, S>) => dirty(handle) && !asks(handle);

interface RowConflict { text: string; fresh: readonly string[]; count?: number; locked: boolean; choose?: (keep: boolean) => void }
export function conflictOf<T, S extends RowState<T>>(t: ReturnType<typeof useT>, handle: RowHandle<T, S>, editable: boolean, locked: boolean,
  lines: (value: T) => readonly string[]): RowConflict | undefined {
  const [{ fresh }, setState] = handle;
  if (!fresh || (asks(handle) && !(editable && dirty(handle)))) return undefined;
  const choose = (keep: boolean) => setState((current) => (current.fresh !== fresh ? current // drawn for an older value
    : { ...current, draft: keep ? current.draft : current.base, fresh: undefined, error: undefined }));
  return { text: t(fresh.meanwhile ? 'order_edit.changed_meanwhile' : 'order_edit.conflict'), fresh: lines(fresh.value), count: fresh.count, locked,
    choose: asks(handle) ? choose : undefined };
}

export function ConflictBox({ id, t, conflict }: { id: string; t: ReturnType<typeof useT>; conflict?: RowConflict }) {
  if (!conflict) return null;
  const choice = (key: string, label: string, keep: boolean) => <Button testID={`${id}-${key}`} variant="outline" disabled={conflict.locked}
    onPress={() => conflict.choose?.(keep)}><Text>{label}</Text></Button>;
  return <View testID={`${id}-conflict`} role="alert" className="gap-1 rounded-md border border-warning/45 bg-warning-bg px-3 py-2">
    <Text className="text-sm text-foreground">{conflict.text}</Text>
    {conflict.fresh.map((line) => <Text key={line} className="text-sm font-medium text-foreground">{line}</Text>)}
    {/* A new question gets new buttons: React Native runs the newest handler at the end of a press, so one held for the last value must go. */}
    {conflict.choose ? <View key={conflict.count} className="flex-row flex-wrap gap-2 pt-1">
      {choice('use-store', t('order_edit.use_store'), false)}{choice('keep-mine', t('order_edit.keep_mine'), true)}
    </View> : null}
  </View>;
}
