import { describe, expect, it } from 'vitest';
import { isReservedChord, matchesChord, parseChord } from '../shell/shortcuts/chords';
import { DEFAULT_SHORTCUTS } from '../shell/shortcuts/defaults';
import { resolveBindings } from '../shell/shortcuts/resolve-bindings';

describe('chords', () => {
  it.each([
    ['Alt+F', 'KeyF', 'Alt+F'], ['Shift+Alt+f', 'KeyF', 'Alt+Shift+F'],
    ['Ctrl+Alt+Shift+Meta+1', 'Digit1', 'Ctrl+Alt+Shift+Meta+1'],
    ['Alt+ArrowLeft', 'ArrowLeft', 'Alt+ArrowLeft'], ['Alt+Slash', 'Slash', 'Alt+Slash'],
    ['Alt+KeyF', 'KeyF', 'Alt+F'], ['Meta+Digit2', 'Digit2', 'Meta+2'],
  ])('K1 parses %s as %s with normalized chord %s', (raw, code, chord) => {
    expect(parseChord(raw)).toEqual({
      ctrl: raw.includes('Ctrl+'), alt: raw.includes('Alt+'), shift: raw.includes('Shift+'),
      meta: raw.includes('Meta+'), code, chord,
    });
  });

  it.each(['alt+F', 'F', 'Shift+F', 'Alt', 'Alt+Alt+F', 'Alt+', 'Alt+ctrl', 'Alt+%',
    'f+Alt', '+F', 'Alt++', 'Alt+Meta'])('K1 refuses %j', raw => {
    expect(parseChord(raw)).toBeNull();
  });

  it.each([
    ['Ctrl+W', true], ['Meta+T', true], ['Ctrl+Shift+T', true], ['Meta+Q', true],
    ['Alt+Tab', true], ['Ctrl+Tab', true], ['Ctrl+Alt+R', true], ['Meta+L', true], ['Ctrl+N', true],
    ['Alt+W', false], ['Alt+N', false], ['Ctrl+F', false],
  ] as const)('K2 checks whether %s is reserved', (raw, reserved) => {
    expect(isReservedChord(parseChord(raw)!)).toBe(reserved);
  });

  it('K3 matches only the exact code and modifiers', () => {
    const parsed = parseChord('Alt+F')!;
    const event = { code: 'KeyF', ctrlKey: false, altKey: true, shiftKey: false, metaKey: false };
    expect(matchesChord(parsed, event)).toBe(true);
    for (const change of [{ shiftKey: true }, { code: 'KeyG' }, { ctrlKey: true }, { altKey: false }, { metaKey: true }]) {
      expect(matchesChord(parsed, { ...event, ...change })).toBe(false);
    }
  });
});

describe('shortcut bindings', () => {
  it('K4 supplies the eight distinct, usable WCPOS chords in order', () => {
    expect(DEFAULT_SHORTCUTS.map(def => [def.id, def.chord])).toEqual([
      ['sale.search', 'Alt+F'], ['sale.checkout', 'Alt+P'], ['cart.new', 'Alt+N'],
      ['cart.prev', 'Alt+ArrowLeft'], ['cart.next', 'Alt+ArrowRight'], ['cart.discount', 'Alt+D'],
      ['cart.void', 'Alt+V'], ['shortcuts.help', 'Alt+Slash'],
    ]);
    const chords = DEFAULT_SHORTCUTS.map(def => parseChord(def.chord!)!);
    for (const parsed of chords) {
      expect(parsed).not.toBeNull();
      expect(isReservedChord(parsed)).toBe(false);
    }
    expect(new Set(chords.map(parsed => parsed.chord)).size).toBe(8);
  });

  it('K5 returns normalized defaults in order without conflicts', () => {
    const definitions = DEFAULT_SHORTCUTS.map(def => ({ ...def, chord: def.id === 'sale.search' ? 'Alt+f' : def.chord }));
    expect(resolveBindings(definitions)).toEqual({ bindings: DEFAULT_SHORTCUTS, conflicts: [] });
  });

  it('K6 rebinds to a free chord and unbinds with null', () => {
    const { bindings, conflicts } = resolveBindings(DEFAULT_SHORTCUTS, { 'sale.search': 'Alt+S', 'cart.void': null });
    expect(bindings[0].chord).toBe('Alt+S');
    expect(bindings[6].chord).toBeNull();
    expect(conflicts).toEqual([]);
  });

  it('K7 lets an override displace a default', () => {
    const { bindings, conflicts } = resolveBindings(DEFAULT_SHORTCUTS, { 'sale.search': 'Alt+P' });
    expect(bindings[0].chord).toBe('Alt+P');
    expect(bindings[1].chord).toBeNull();
    expect(conflicts).toEqual([{ kind: 'displaced', id: 'sale.checkout', chord: 'Alt+P', by: 'sale.search' }]);
  });

  it('K8 leaves both competing overrides unbound', () => {
    const { bindings, conflicts } = resolveBindings(DEFAULT_SHORTCUTS, { 'cart.new': 'Alt+S', 'sale.search': 'Alt+s' });
    expect(bindings[0].chord).toBeNull();
    expect(bindings[2].chord).toBeNull();
    expect(conflicts).toEqual([{ kind: 'duplicate', chord: 'Alt+S', ids: ['sale.search', 'cart.new'] }]);
  });

  it('K9 displaces a default even when the competing overrides cannot bind', () => {
    const { bindings, conflicts } = resolveBindings(DEFAULT_SHORTCUTS, { 'sale.search': 'Alt+P', 'cart.new': 'Alt+P' });
    expect(bindings.slice(0, 3).map(binding => binding.chord)).toEqual([null, null, null]);
    expect(conflicts).toEqual([
      { kind: 'duplicate', chord: 'Alt+P', ids: ['sale.search', 'cart.new'] },
      { kind: 'displaced', id: 'sale.checkout', chord: 'Alt+P', by: 'sale.search' },
    ]);
  });

  it.each([['Ctrl+W', 'reserved', 'Ctrl+W'], ['Ctrl+w', 'reserved', 'Ctrl+W'], ['F', 'invalid', 'F']])(
    'K10 falls back to the default after refusing %s', (raw, kind, chord) => {
      expect(resolveBindings(DEFAULT_SHORTCUTS, { 'sale.search': raw })).toEqual({
        bindings: DEFAULT_SHORTCUTS, conflicts: [{ kind, id: 'sale.search', chord }],
      });
    },
  );

  it('K10 validates the fallback as a default', () => {
    const definition = { id: 'acme:hold', label: 'Hold', chord: 'F' } as const;
    expect(resolveBindings([definition], { 'acme:hold': 'Ctrl+w' })).toEqual({
      bindings: [{ ...definition, chord: null }], conflicts: [
        { kind: 'invalid', id: 'acme:hold', chord: 'F' }, { kind: 'reserved', id: 'acme:hold', chord: 'Ctrl+W' },
      ],
    });
  });

  it('K11 binds free consumer defaults and refuses duplicate or reserved defaults', () => {
    const hold = { id: 'acme:hold', label: 'Hold', chord: 'Alt+H' } as const;
    const definitions = [...DEFAULT_SHORTCUTS, hold];
    expect(resolveBindings(definitions)).toEqual({ bindings: definitions, conflicts: [] });
    const duplicate = resolveBindings([...DEFAULT_SHORTCUTS, { ...hold, chord: 'Alt+F' }]);
    expect(duplicate.bindings[0].chord).toBeNull();
    expect(duplicate.bindings.at(-1)?.chord).toBeNull();
    expect(duplicate.conflicts).toEqual([{ kind: 'duplicate', chord: 'Alt+F', ids: ['sale.search', hold.id] }]);
    const reserved = resolveBindings([...DEFAULT_SHORTCUTS, { ...hold, chord: 'Ctrl+W' }]);
    expect(reserved.bindings.at(-1)?.chord).toBeNull();
    expect(reserved.conflicts).toEqual([{ kind: 'reserved', id: hold.id, chord: 'Ctrl+W' }]);
  });

  it('K12 reports an unknown override without changing bindings', () => {
    expect(resolveBindings(DEFAULT_SHORTCUTS, { 'acme:gone': 'Alt+G' })).toEqual({
      bindings: DEFAULT_SHORTCUTS, conflicts: [{ kind: 'unknown', id: 'acme:gone', chord: 'Alt+G' }],
    });
  });

  it('K12 ignores inherited and undefined overrides but reports unknown nulls', () => {
    const overrides = Object.assign(Object.create({ 'sale.search': null, 'acme:inherited': null }), {
      'sale.checkout': undefined, 'acme:absent': undefined, 'acme:gone': null,
    });
    expect(resolveBindings(DEFAULT_SHORTCUTS, overrides)).toEqual({
      bindings: DEFAULT_SHORTCUTS, conflicts: [{ kind: 'unknown', id: 'acme:gone', chord: null }],
    });
  });

  it('K13 sorts by kind, then definition order, retaining unknown key order', () => {
    const { conflicts } = resolveBindings(DEFAULT_SHORTCUTS, {
      'cart.new': 'Alt+P', 'cart.prev': 'Alt+F', 'cart.next': 'Alt+F', 'cart.discount': 'Alt+P',
      'cart.void': 'Ctrl+W', 'acme:z': null, 'acme:a': 'Alt+A',
    });
    expect(conflicts).toEqual([
      { kind: 'reserved', id: 'cart.void', chord: 'Ctrl+W' },
      { kind: 'duplicate', chord: 'Alt+P', ids: ['cart.new', 'cart.discount'] },
      { kind: 'duplicate', chord: 'Alt+F', ids: ['cart.prev', 'cart.next'] },
      { kind: 'displaced', id: 'sale.search', chord: 'Alt+F', by: 'cart.prev' },
      { kind: 'displaced', id: 'sale.checkout', chord: 'Alt+P', by: 'cart.new' },
      { kind: 'unknown', id: 'acme:z', chord: null }, { kind: 'unknown', id: 'acme:a', chord: 'Alt+A' },
    ]);
  });

  it('K14 keeps the first definition and accepts an override equal to its default', () => {
    const definitions = [...DEFAULT_SHORTCUTS, { ...DEFAULT_SHORTCUTS[0], label: 'Ignored', chord: 'Alt+G' }];
    expect(resolveBindings(definitions, { 'sale.search': 'Alt+F' })).toEqual({ bindings: DEFAULT_SHORTCUTS, conflicts: [] });
    expect(resolveBindings(definitions)).toEqual({ bindings: DEFAULT_SHORTCUTS, conflicts: [] });
  });

  it('K15 produces equal results without mutating inputs', () => {
    const definitions = Object.freeze(DEFAULT_SHORTCUTS.map(def => Object.freeze({ ...def })));
    const overrides = Object.freeze({ 'sale.search': 'Alt+p', 'cart.void': null });
    expect(resolveBindings(definitions, overrides)).toEqual(resolveBindings(definitions, overrides));
  });
});
