import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Platform } from 'react-native';
import { afterEach, expect, it, vi } from 'vitest';
import { DEFAULT_SHORTCUTS, ShortcutProvider, useShortcut, useShortcuts, type ShortcutId } from '../shell/shortcuts';

afterEach(cleanup);

function Action({ id = 'sale.search', run, enabled }: { id?: ShortcutId; run: () => void | Promise<unknown>; enabled?: boolean }) {
  useShortcut(id, run, { enabled });
  return null;
}

function Listings() {
  return <output>{JSON.stringify(useShortcuts())}</output>;
}

const listings = () => JSON.parse(screen.getByRole('status').textContent!);
const alt = (code = 'KeyF', key = 'f', target: HTMLElement = document.body) => fireEvent.keyDown(target, { code, key, altKey: true });

it('P1 runs search from an input without hiding the press from scanner listeners', () => {
  const run = vi.fn();
  render(<ShortcutProvider><Action run={run} /><input /></ShortcutProvider>);
  const atDocument = vi.fn();
  const atWindow = vi.fn();
  document.addEventListener('keydown', atDocument);
  window.addEventListener('keydown', atWindow);
  try {
    expect(alt('KeyF', 'f', screen.getByRole('textbox'))).toBe(false);
    expect(run).toHaveBeenCalledTimes(1);
    expect(atDocument).toHaveBeenCalledTimes(1);
    expect(atWindow).toHaveBeenCalledTimes(1);
  } finally {
    document.removeEventListener('keydown', atDocument);
    window.removeEventListener('keydown', atWindow);
  }
});

it('P2 leaves an unbound chord alone', () => {
  const run = vi.fn();
  render(<ShortcutProvider><Action run={run} /></ShortcutProvider>);
  expect(alt('KeyG', 'g')).toBe(true);
  expect(run).not.toHaveBeenCalled();
});

it('P3 unregisters unmounted or disabled actions and registers them again when enabled', () => {
  const run = vi.fn();
  const { rerender } = render(<ShortcutProvider><Action run={run} /></ShortcutProvider>);
  rerender(<ShortcutProvider />);
  expect(alt()).toBe(true);
  rerender(<ShortcutProvider><Action run={run} enabled={false} /></ShortcutProvider>);
  expect(alt()).toBe(true);
  expect(run).not.toHaveBeenCalled();
  rerender(<ShortcutProvider><Action run={run} enabled /></ShortcutProvider>);
  expect(alt()).toBe(false);
  expect(run).toHaveBeenCalledTimes(1);
  rerender(<ShortcutProvider><Action run={run} enabled={false} /></ShortcutProvider>);
  expect(alt()).toBe(true);
  expect(run).toHaveBeenCalledTimes(1);
});

it('P4 only listens while the provider is enabled', () => {
  const run = vi.fn();
  const add = vi.spyOn(window, 'addEventListener');
  const view = (enabled: boolean) => <ShortcutProvider enabled={enabled}><Action run={run} /></ShortcutProvider>;
  try {
    const { rerender } = render(view(false));
    expect(add.mock.calls.filter(([type]) => type === 'keydown')).toHaveLength(0);
    expect(alt()).toBe(true);
    expect(run).not.toHaveBeenCalled();
    rerender(view(true));
    expect(add.mock.calls.filter(([type]) => type === 'keydown')).toHaveLength(1);
    expect(alt()).toBe(false);
    rerender(view(false));
    expect(alt()).toBe(true);
    expect(run).toHaveBeenCalledTimes(1);
  } finally {
    add.mockRestore();
  }
});

it('P5 replaces an override with the default on rerender', () => {
  const run = vi.fn();
  const action = <Action run={run} />;
  const { rerender } = render(<ShortcutProvider bindings={{ 'sale.search': 'Alt+S' }}>{action}</ShortcutProvider>);
  expect(alt('KeyS', 's')).toBe(false);
  expect(alt()).toBe(true);
  expect(run).toHaveBeenCalledTimes(1);
  rerender(<ShortcutProvider bindings={{}}>{action}</ShortcutProvider>);
  expect(alt('KeyS', 's')).toBe(true);
  expect(alt()).toBe(false);
  expect(run).toHaveBeenCalledTimes(2);
});

it('P6 reports only conflicts absent from the previous resolution', () => {
  const first = vi.fn();
  const next = vi.fn();
  const { rerender } = render(<ShortcutProvider bindings={{ 'sale.search': 'Alt+P' }} onConflict={first} />);
  expect(first.mock.calls).toEqual([[{ kind: 'displaced', id: 'sale.checkout', chord: 'Alt+P', by: 'sale.search' }]]);
  rerender(<ShortcutProvider bindings={{ 'sale.search': 'Alt+P' }} onConflict={next} />);
  expect(next).not.toHaveBeenCalled();
  rerender(<ShortcutProvider bindings={{ 'sale.search': 'Alt+P', 'cart.void': 'Ctrl+W' }} onConflict={next} />);
  expect(next.mock.calls).toEqual([[{ kind: 'reserved', id: 'cart.void', chord: 'Ctrl+W' }]]);
  expect(first).toHaveBeenCalledTimes(1);
});

it('P7 leaves a reserved override alone and runs the default', () => {
  const run = vi.fn();
  render(<ShortcutProvider bindings={{ 'sale.search': 'Ctrl+W' }}><Action run={run} /></ShortcutProvider>);
  expect(fireEvent.keyDown(document.body, { code: 'KeyW', key: 'w', ctrlKey: true })).toBe(true);
  expect(run).not.toHaveBeenCalled();
  expect(alt()).toBe(false);
  expect(run).toHaveBeenCalledTimes(1);
});

it.each(['resolve', 'reject'] as const)('P8 prevents a pending second press until %s', async outcome => {
  let settle!: () => void;
  const pending = new Promise<void>((resolve, reject) => { settle = outcome === 'resolve' ? resolve : reject; });
  void pending.catch(() => {});
  const run = vi.fn(() => pending);
  render(<ShortcutProvider><Action run={run} /></ShortcutProvider>);
  expect(alt()).toBe(false);
  expect(alt()).toBe(false);
  expect(run).toHaveBeenCalledTimes(1);
  await act(async () => settle());
  expect(alt()).toBe(false);
  expect(run).toHaveBeenCalledTimes(2);
});

it('P9 preserves accented typing in fields but matches physical keys elsewhere', () => {
  const newCart = vi.fn();
  const search = vi.fn();
  render(<ShortcutProvider><input /><Action id="cart.new" run={newCart} /><Action run={search} /></ShortcutProvider>);
  const input = screen.getByRole('textbox');
  input.focus();
  expect(alt('KeyN', 'Dead', input)).toBe(true);
  expect(alt('KeyN', 'ñ', input)).toBe(true);
  expect(newCart).not.toHaveBeenCalled();
  expect(alt('KeyN', 'Dead')).toBe(false);
  expect(newCart).toHaveBeenCalledTimes(1);
  expect(alt('KeyF', 'ƒ', input)).toBe(false);
  expect(search).toHaveBeenCalledTimes(1);
});

it('P10 lists resolved shortcuts in order and updates availability with registration', () => {
  const run = vi.fn();
  const { rerender } = render(<ShortcutProvider><Action run={run} /><Listings /></ShortcutProvider>);
  expect(listings()).toHaveLength(8);
  expect(listings()).toEqual(DEFAULT_SHORTCUTS.map(row => ({ ...row, available: row.id === 'sale.search' })));
  rerender(<ShortcutProvider><Listings /></ShortcutProvider>);
  expect(listings()).toEqual(DEFAULT_SHORTCUTS.map(row => ({ ...row, available: false })));
  const hold = { id: 'acme:hold', label: 'Hold', chord: 'Alt+H' } as const;
  rerender(<ShortcutProvider actions={[hold]} bindings={{ 'cart.void': null }}><Action id="cart.void" run={run} /><Listings /></ShortcutProvider>);
  expect(listings()).toEqual([
    ...DEFAULT_SHORTCUTS.map(row => ({ ...row, chord: row.id === 'cart.void' ? null : row.chord, available: false })),
    { ...hold, available: false },
  ]);
});

it('P11 adds no native listener and marks all native shortcuts unavailable', () => {
  Object.assign(Platform, { OS: 'ios' });
  const add = vi.spyOn(window, 'addEventListener');
  try {
    const run = vi.fn();
    render(<ShortcutProvider><Action run={run} /><Listings /></ShortcutProvider>);
    expect(add.mock.calls.filter(([type]) => type === 'keydown')).toHaveLength(0);
    expect(alt()).toBe(true);
    expect(run).not.toHaveBeenCalled();
    expect(listings()).toEqual(DEFAULT_SHORTCUTS.map(row => ({ ...row, available: false })));
  } finally {
    Object.assign(Platform, { OS: 'web' });
    add.mockRestore();
  }
});

it('P12 leaves shortcuts inert and the listing empty without a provider', () => {
  const run = vi.fn();
  render(<><Action run={run} /><Listings /></>);
  expect(alt()).toBe(true);
  expect(run).not.toHaveBeenCalled();
  expect(listings()).toEqual([]);
});

it('P13 calls the newest run function', () => {
  const old = vi.fn();
  const latest = vi.fn();
  const { rerender } = render(<ShortcutProvider><Action run={old} /></ShortcutProvider>);
  rerender(<ShortcutProvider><Action run={latest} /></ShortcutProvider>);
  expect(alt()).toBe(false);
  expect(old).not.toHaveBeenCalled();
  expect(latest).toHaveBeenCalledTimes(1);
});

it('P14 restores the earlier registration after the later one unmounts', () => {
  const earlier = vi.fn();
  const later = vi.fn();
  const { rerender } = render(<ShortcutProvider><Action run={earlier} /><Action run={later} /></ShortcutProvider>);
  expect(alt()).toBe(false);
  expect(earlier).not.toHaveBeenCalled();
  expect(later).toHaveBeenCalledTimes(1);
  rerender(<ShortcutProvider><Action run={earlier} /></ShortcutProvider>);
  expect(alt()).toBe(false);
  expect(earlier).toHaveBeenCalledTimes(1);
  expect(later).toHaveBeenCalledTimes(1);
});

// #1545 ruling (c): the field keeps the keys it edits or moves with, whatever the modifiers.
it.each([
  'ArrowRight', 'ArrowLeft', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown', 'Backspace', 'Delete',
])('K3 leaves Alt+%s to a focused field', key => {
  const run = vi.fn();
  render(<ShortcutProvider bindings={{ 'cart.next': `Alt+${key}` }}><input /><Action id="cart.next" run={run} /></ShortcutProvider>);
  const input = screen.getByRole('textbox');
  input.focus();
  expect(alt(key, key, input)).toBe(true);
  expect(run).not.toHaveBeenCalled();
  expect(alt(key, key)).toBe(false);
  expect(run).toHaveBeenCalledTimes(1);
});

it('K5 runs next cart with Alt+ArrowRight outside a field and prevents it', () => {
  const run = vi.fn();
  render(<ShortcutProvider><input /><Action id="cart.next" run={run} /></ShortcutProvider>);
  expect(alt('ArrowRight', 'ArrowRight')).toBe(false);
  expect(run).toHaveBeenCalledTimes(1);
});

it.each([
  ['isComposing', { isComposing: true }], ['keyCode 229', { keyCode: 229 }],
] as const)('K9 leaves Alt+P to an IME composition (%s)', (_name, extra) => {
  const run = vi.fn();
  render(<ShortcutProvider><input /><Action id="sale.checkout" run={run} /></ShortcutProvider>);
  const input = screen.getByRole('textbox');
  input.focus();
  expect(fireEvent.keyDown(input, { code: 'KeyP', key: 'p', altKey: true, ...extra })).toBe(true);
  expect(run).not.toHaveBeenCalled();
});

it.each([
  ['Ctrl+V', 'Ctrl+V', 'v', 'KeyV', { ctrlKey: true }], ['Meta+V', 'Meta+V', 'v', 'KeyV', { metaKey: true }],
  ['Meta+Z', 'Meta+Z', 'z', 'KeyZ', { metaKey: true }], ['Ctrl+A', 'Ctrl+A', 'a', 'KeyA', { ctrlKey: true }],
  ['Meta+C', 'Meta+C', 'c', 'KeyC', { metaKey: true }], ['Ctrl+X', 'Ctrl+X', 'x', 'KeyX', { ctrlKey: true }],
  ['Ctrl+Y', 'Ctrl+Y', 'y', 'KeyY', { ctrlKey: true }],
  ['Ctrl+Shift+Z', 'Ctrl+Shift+Z', 'Z', 'KeyZ', { ctrlKey: true, shiftKey: true }],
  ['Ctrl+I (Dvorak copy)', 'Ctrl+I', 'c', 'KeyI', { ctrlKey: true }],
  ['Ctrl+Shift+I (Dvorak Shift+C)', 'Ctrl+Shift+I', 'C', 'KeyI', { ctrlKey: true, shiftKey: true }],
] as const)('K10 leaves %s to a focused field even when bound', (_label, chord, key, code, modifier) => {
  const run = vi.fn();
  render(<ShortcutProvider bindings={{ 'cart.next': chord }}><input /><Action id="cart.next" run={run} /></ShortcutProvider>);
  const input = screen.getByRole('textbox');
  input.focus();
  const press = { key, code, ...modifier };
  expect(fireEvent.keyDown(input, press)).toBe(true);
  expect(run).not.toHaveBeenCalled();
  expect(fireEvent.keyDown(document.body, press)).toBe(false);
  expect(run).toHaveBeenCalledTimes(1);
});

it('K12 leaves a non-Latin Ctrl+V to a focused field', () => {
  const run = vi.fn();
  render(<ShortcutProvider bindings={{ 'cart.next': 'Ctrl+V' }}><input /><Action id="cart.next" run={run} /></ShortcutProvider>);
  const input = screen.getByRole('textbox');
  input.focus();
  expect(fireEvent.keyDown(input, { key: 'м', code: 'KeyV', ctrlKey: true })).toBe(true);
  expect(run).not.toHaveBeenCalled();
});

it('K13 leaves AltGr characters to a focused field', () => {
  const run = vi.fn();
  render(<ShortcutProvider bindings={{ 'cart.next': 'Ctrl+Alt+E' }}><input /><Action id="cart.next" run={run} /></ShortcutProvider>);
  const input = screen.getByRole('textbox');
  input.focus();
  const altGr = { key: '€', code: 'KeyE', ctrlKey: true, altKey: true, modifierAltGraph: true };
  expect(fireEvent.keyDown(input, altGr)).toBe(true);
  expect(run).not.toHaveBeenCalled();
  expect(fireEvent.keyDown(input, { key: 'e', code: 'KeyE', ctrlKey: true, altKey: true })).toBe(false);
  expect(run).toHaveBeenCalledTimes(1);
});

it('K14 still runs Alt+P from a field when Option is reported as AltGraph without Ctrl', () => {
  const run = vi.fn();
  render(<ShortcutProvider><input /><Action id="sale.checkout" run={run} /></ShortcutProvider>);
  const input = screen.getByRole('textbox');
  input.focus();
  expect(fireEvent.keyDown(input, { key: 'π', code: 'KeyP', altKey: true, modifierAltGraph: true })).toBe(false);
  expect(run).toHaveBeenCalledTimes(1);
});

it('P15 ignores a repeated Alt+P without preventing it', () => {
  const run = vi.fn();
  render(<ShortcutProvider><Action id="sale.checkout" run={run} /></ShortcutProvider>);
  const chord = { code: 'KeyP', key: 'p', altKey: true };
  expect(fireEvent.keyDown(window, { ...chord, repeat: true })).toBe(true);
  expect(run).not.toHaveBeenCalled();
  expect(fireEvent.keyDown(window, { ...chord, repeat: false })).toBe(false);
  expect(run).toHaveBeenCalledTimes(1);
});
