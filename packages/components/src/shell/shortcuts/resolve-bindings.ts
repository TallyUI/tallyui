import { isReservedChord, parseChord, type ShortcutDefinition, type ShortcutId } from './chords';

/** An id mapped to a chord rebinds it; mapped to null unbinds it. */
export type ShortcutOverrides = Partial<Record<ShortcutId, string | null>>;
export interface ResolvedShortcut {
  id: ShortcutId;
  label: string;
  chord: string | null;
}
export type ShortcutConflict =
  | { kind: 'invalid'; id: ShortcutId; chord: string }
  | { kind: 'reserved'; id: ShortcutId; chord: string }
  | { kind: 'duplicate'; chord: string; ids: ShortcutId[] }
  | { kind: 'displaced'; id: ShortcutId; chord: string; by: ShortcutId }
  | { kind: 'unknown'; id: string; chord: string | null };

export function resolveBindings(
  definitions: readonly ShortcutDefinition[], overrides: ShortcutOverrides = {},
): { bindings: ResolvedShortcut[]; conflicts: ShortcutConflict[] } {
  const bindings: ResolvedShortcut[] = [];
  const conflicts: ShortcutConflict[] = [];
  const indices = new Map<string, number>();
  const groups = new Map<string, { binding: ResolvedShortcut; isOverride: boolean }[]>();

  for (const { id, label, chord } of definitions) {
    if (indices.has(id)) continue;
    indices.set(id, bindings.length);
    const binding: ResolvedShortcut = { id, label, chord: null };
    bindings.push(binding);

    const override = Object.hasOwn(overrides, id) ? overrides[id] : undefined;
    let isOverride = override !== undefined;
    let candidate = override === undefined ? chord : override;
    while (candidate !== null) {
      const parsed = parseChord(candidate);
      if (!parsed) conflicts.push({ kind: 'invalid', id, chord: candidate });
      else if (isReservedChord(parsed)) conflicts.push({ kind: 'reserved', id, chord: parsed.chord });
      else {
        const holders = groups.get(parsed.chord) ?? [];
        holders.push({ binding, isOverride });
        groups.set(parsed.chord, holders);
        break;
      }
      if (!isOverride) break;
      isOverride = false;
      candidate = chord;
    }
  }

  for (const id of Object.getOwnPropertyNames(overrides)) {
    if (indices.has(id)) continue;
    const chord = overrides[id as ShortcutId];
    if (chord !== undefined) conflicts.push({ kind: 'unknown', id, chord });
  }

  for (const [chord, holders] of groups) {
    const overriding = holders.filter(holder => holder.isOverride);
    const contenders = overriding.length ? overriding : holders;
    if (contenders.length === 1) contenders[0].binding.chord = chord;
    else conflicts.push({ kind: 'duplicate', chord, ids: contenders.map(holder => holder.binding.id) });
    if (overriding.length) {
      for (const { binding, isOverride } of holders) {
        if (!isOverride) conflicts.push({ kind: 'displaced', id: binding.id, chord, by: overriding[0].binding.id });
      }
    }
  }

  const rank = { invalid: 0, reserved: 1, duplicate: 2, displaced: 3, unknown: 4 };
  conflicts.sort((left, right) => {
    const kindOrder = rank[left.kind] - rank[right.kind];
    if (kindOrder || left.kind === 'unknown' || right.kind === 'unknown') return kindOrder;
    const leftId = left.kind === 'duplicate' ? left.ids[0] : left.id;
    const rightId = right.kind === 'duplicate' ? right.ids[0] : right.id;
    return indices.get(leftId)! - indices.get(rightId)!;
  });
  return { bindings, conflicts };
}
