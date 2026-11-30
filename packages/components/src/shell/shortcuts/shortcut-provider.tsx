import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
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
const RegistryContext = createContext<((id: ShortcutId, run: RunRef) => () => void) | null>(null);
const StateContext = createContext<{
  bindings: ResolvedShortcut[];
  version: number;
  active: boolean;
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

  const bound = useRef<{ id: ShortcutId; parsed: ParsedChord }[]>([]);
  useEffect(() => {
    bound.current = resolved.bindings.flatMap(({ id, chord }) => {
      const parsed = chord !== null && parseChord(chord);
      return parsed ? [{ id, parsed }] : [];
    });
  }, [resolved]);

  const pending = useRef(new Set<ShortcutId>());
  useEffect(() => {
    if (!active) return;
    const handler = (event: KeyboardEvent) => {
      const match = bound.current.find(({ parsed }) => matchesChord(parsed, event));
      if (!match) return;
      const target = event.target;
      if (target instanceof HTMLElement && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA'
        || (target.hasAttribute('contenteditable') && target.getAttribute('contenteditable') !== 'false'))) {
        if (event.key === 'Dead' || ([...event.key].length === 1 && /[\u0300-\u036f]/.test(event.key.normalize('NFD')))) return;
      }
      const run = registry.current.get(match.id)?.at(-1);
      if (!run) return;
      event.preventDefault();
      if (pending.current.has(match.id)) return;
      const result = run.current();
      if (result && typeof result.then === 'function') {
        pending.current.add(match.id);
        const clear = () => pending.current.delete(match.id);
        Promise.resolve(result).then(clear, clear);
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [active]);

  return (
    <RegistryContext.Provider value={register}>
      <StateContext.Provider value={{ active, bindings: resolved.bindings, version, hasRegistration: id => registry.current.has(id) }}>
        {children}
      </StateContext.Provider>
    </RegistryContext.Provider>
  );
}

export function useShortcut(id: ShortcutId, run: Run, { enabled = true }: UseShortcutOptions = {}): void {
  const register = useContext(RegistryContext);
  const latest = useRef(run);
  useEffect(() => { latest.current = run; }, [run]);
  useEffect(() => {
    if (enabled) return register?.(id, latest);
  }, [enabled, id, register]);
}

export function useShortcuts(): ShortcutListing[] {
  const state = useContext(StateContext);
  return state?.bindings.map(binding => ({
    ...binding, available: state.active && binding.chord !== null && state.hasRegistration(binding.id),
  })) ?? [];
}
