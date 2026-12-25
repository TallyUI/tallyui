import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Platform } from 'react-native';
import { matchesChord, parseChord, type ParsedChord, type ShortcutDefinition, type ShortcutId } from './chords';
import { DEFAULT_SHORTCUTS } from './defaults';
import { resolveBindings, type ResolvedShortcut, type ShortcutConflict, type ShortcutOverrides } from './resolve-bindings';

export interface ShortcutProviderProps {
  /** The screen's focus signal (e.g. React Navigation's useIsFocused()); TallyUI does not own navigation. Default true. */
  enabled?: boolean;
  /** Controlled overrides, as for resolveBindings. The app persists them; TallyUI stores nothing. */
  bindings?: ShortcutOverrides;
  /** Consumer actions with namespaced ids, appended after DEFAULT_SHORTCUTS. */
  actions?: readonly ShortcutDefinition[];
  /** Called once for each conflict that appears in a resolution where the previous resolution did not have it. */
  onConflict?: (conflict: ShortcutConflict) => void;
  children?: ReactNode;
}

export interface UseShortcutOptions { enabled?: boolean }
export interface ShortcutListing extends ResolvedShortcut { available: boolean }

type Run = () => void | Promise<unknown>;
type RunRef = { current: Run };
/** #1545 ruling (c): in a text field the field keeps the keys it edits or moves with, whatever the modifiers (Option+Arrow included). */
const FIELD_EDITING_KEYS: ReadonlySet<string> = new Set([
  'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown', 'Backspace', 'Delete',
]);
/** A text field also keeps Ctrl/Meta+A/C/V/X/Z/Y (select all, copy, paste, cut, undo, redo), whatever an app binds. */
const FIELD_COMMAND_KEYS: ReadonlySet<string> = new Set(['a', 'c', 'v', 'x', 'z', 'y']);
/** Chords match on the physical key, so a non-Latin layout's Ctrl+V (key 'м', code 'KeyV') stays with the field too. */
const FIELD_COMMAND_CODES: ReadonlySet<string> = new Set(['KeyA', 'KeyC', 'KeyV', 'KeyX', 'KeyZ', 'KeyY']);
const RegistryContext = createContext<{ register: (id: ShortcutId, run: RunRef) => () => void; block: () => () => void; run: (id: ShortcutId) => boolean } | null>(null);
const StateContext = createContext<{
  bindings: ResolvedShortcut[];
  version: number;
  active: boolean;
  blocked: boolean;
  hasRegistration: (id: ShortcutId) => boolean;
} | null>(null);

export function ShortcutProvider({ enabled, actions, bindings, onConflict, children }: ShortcutProviderProps) {
  const active = enabled !== false && Platform.OS === 'web' && typeof window !== 'undefined';
  const resolved = useMemo(() => resolveBindings([...DEFAULT_SHORTCUTS, ...(actions ?? [])], bindings), [actions, bindings]);
  const latestConflict = useRef(onConflict);
  const previous = useRef(new Set<string>());
  useEffect(() => { latestConflict.current = onConflict; }, [onConflict]);
  useEffect(() => {
    const keys = new Set<string>();
    for (const conflict of resolved.conflicts) {
      const key = JSON.stringify(conflict);
      keys.add(key);
      if (!previous.current.has(key)) latestConflict.current?.(conflict);
    }
    previous.current = keys;
  }, [resolved]);

  const registry = useRef(new Map<ShortcutId, RunRef[]>());
  const blocks = useRef(0);
  const [version, setVersion] = useState(0);
  const register = useCallback((id: ShortcutId, run: RunRef) => {
    const stack = registry.current.get(id) ?? [];
    stack.push(run);
    registry.current.set(id, stack);
    setVersion(value => value + 1);
    return () => {
      stack.splice(stack.indexOf(run), 1);
      if (!stack.length) registry.current.delete(id);
      setVersion(value => value + 1);
    };
  }, []);

  const block = useCallback(() => {
    let released = false;
    blocks.current++; setVersion(value => value + 1);
    return () => {
      if (released) return;
      released = true;
      blocks.current--; setVersion(value => value + 1);
    };
  }, []);
  const activeRef = useRef(active);
  useLayoutEffect(() => { activeRef.current = active; }, [active]);
  const pending = useRef(new Set<ShortcutId>());
  const run = useCallback((id: ShortcutId) => {
    const registration = registry.current.get(id)?.at(-1);
    if (!activeRef.current || blocks.current > 0 || !registration) return false;
    if (pending.current.has(id)) return true;
    const result = registration.current();
    if (result && typeof result.then === 'function') {
      pending.current.add(id);
      const clear = () => pending.current.delete(id);
      Promise.resolve(result).then(clear, clear);
    }
    return true;
  }, []);
  const controls = useMemo(() => ({ register, block, run }), [register, block, run]);

  const bound = useRef<{ id: ShortcutId; parsed: ParsedChord }[]>([]);
  useLayoutEffect(() => {
    bound.current = resolved.bindings.flatMap(({ id, chord }) => {
      const parsed = chord !== null && parseChord(chord);
      return parsed ? [{ id, parsed }] : [];
    });
  }, [resolved]);

  useEffect(() => {
    if (!active) return;
    const handler = (event: KeyboardEvent) => {
      // IME composition owns its keys (react-native-web's TextInput skips them the same way).
      if (event.isComposing || event.keyCode === 229) return;
      if (blocks.current > 0) return;
      if (event.repeat) return;
      const match = bound.current.find(({ parsed }) => matchesChord(parsed, event));
      if (!match) return;
      const target = event.target;
      if (target instanceof HTMLElement && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA'
        || (target.hasAttribute('contenteditable') && target.getAttribute('contenteditable') !== 'false'))) {
        // AltGr types a character into the field, so no chord takes it (Windows reports it as Ctrl+Alt; an Option key reported as AltGraph has no Ctrl and still runs Alt chords).
        if (event.ctrlKey && event.getModifierState?.('AltGraph')) return;
        if (event.key === 'Dead' || ([...event.key].length === 1 && /[\u0300-\u036f]/.test(event.key.normalize('NFD')))) return;
        if (FIELD_EDITING_KEYS.has(event.key)) return;
        if ((event.ctrlKey || event.metaKey) && (FIELD_COMMAND_KEYS.has(event.key.toLowerCase()) || FIELD_COMMAND_CODES.has(event.code))) return;
      }
      if (!registry.current.has(match.id)) return;
      event.preventDefault();
      run(match.id);
    };
    // Capture phase: react-native-web's TextInput stops keydown propagation, so a bubble listener never hears a chord
    // pressed in a field (#1545 ruling (c): Alt+P checks out from the search box). Never stopPropagation: scanners still see every key.
    window.addEventListener('keydown', handler, true);
    return () => window.removeEventListener('keydown', handler, true);
  }, [active, run]);

  return (
    <RegistryContext.Provider value={controls}>
      <StateContext.Provider value={{ active, blocked: blocks.current > 0, bindings: resolved.bindings, version, hasRegistration: id => registry.current.has(id) }}>
        {children}
      </StateContext.Provider>
    </RegistryContext.Provider>
  );
}

export function useRunShortcut(): (id: ShortcutId) => boolean {
  return useContext(RegistryContext)?.run ?? (() => false);
}

export function useShortcut(id: ShortcutId, run: Run, { enabled = true }: UseShortcutOptions = {}): void {
  const register = useContext(RegistryContext)?.register;
  const latest = useRef(run);
  // A chord can land after commit and before passive effects run (#3243).
  useLayoutEffect(() => { latest.current = run; }, [run]);
  useLayoutEffect(() => {
    if (enabled) return register?.(id, latest);
  }, [enabled, id, register]);
}

/** Silences every chord of the enclosing ShortcutProvider while `active` and mounted. TallyUI's Dialog, AlertDialog, line popover, tender pane, the phone nav drawer, pickers (Popover, Select, Combobox, DropdownMenu, ContextMenu contents) and inline price/discount forms call it; call it from an overlay of your own. */
export function useShortcutBlock(active = true): void {
  const block = useContext(RegistryContext)?.block;
  useLayoutEffect(() => active ? block?.() : undefined, [active, block]);
}

export function useShortcuts(): ShortcutListing[] {
  const state = useContext(StateContext);
  return state?.bindings.map(binding => ({
    ...binding, available: state.active && !state.blocked && binding.chord !== null && state.hasRegistration(binding.id),
  })) ?? [];
}
