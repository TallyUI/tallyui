export type BuiltInShortcutId =
  | 'sale.search' | 'sale.checkout' | 'cart.new' | 'cart.prev' | 'cart.next'
  | 'cart.discount' | 'cart.void' | 'shortcuts.help';
/** Consumer (app or extension) ids are namespaced with a colon, e.g. 'vendure:hold-order'. */
export type ShortcutId = BuiltInShortcutId | `${string}:${string}`;

export interface ShortcutDefinition {
  id: ShortcutId;
  label: string;
  chord: string | null;
}

export interface ParsedChord {
  ctrl: boolean;
  alt: boolean;
  shift: boolean;
  meta: boolean;
  code: string;
  chord: string;
}

const modifiers = ['Ctrl', 'Alt', 'Shift', 'Meta'];

export function parseChord(chord: string): ParsedChord | null {
  const tokens = chord.split('+');
  const key = tokens.pop();
  if (!key || modifiers.includes(key)) return null;
  const held = new Set(tokens);
  if (held.size !== tokens.length || tokens.some(token => !modifiers.includes(token))) return null;
  const ctrl = held.has('Ctrl');
  const alt = held.has('Alt');
  const meta = held.has('Meta');
  if (!ctrl && !alt && !meta) return null;

  let code = key;
  if (/^[a-zA-Z]$/.test(key)) code = `Key${key.toUpperCase()}`;
  else if (/^[0-9]$/.test(key)) code = `Digit${key}`;
  else if (!/^[A-Z][A-Za-z0-9]+$/.test(key)) return null;

  const displayKey = code.replace(/^Key([A-Z])$|^Digit([0-9])$/, '$1$2');
  const normalized = [...modifiers.filter(modifier => held.has(modifier)), displayKey].join('+');
  return { ctrl, alt, shift: held.has('Shift'), meta, code, chord: normalized };
}

export function isReservedChord(parsed: ParsedChord): boolean {
  return parsed.code === 'Tab' || ((parsed.ctrl || parsed.meta) && /^Key[WTRLNQ]$/.test(parsed.code));
}

export function matchesChord(
  parsed: ParsedChord,
  event: Pick<KeyboardEvent, 'code' | 'ctrlKey' | 'altKey' | 'shiftKey' | 'metaKey'>,
): boolean {
  return event.code === parsed.code && event.ctrlKey === parsed.ctrl && event.altKey === parsed.alt
    && event.shiftKey === parsed.shift && event.metaKey === parsed.meta;
}
