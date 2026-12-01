import { describe, expect, it } from 'vitest';
import { ICON_SETS, ICON_SET_IDS, ICON_SETTINGS, hugeiconsIconSet, phosphorIconSet, resolveIconSet, tablerIconSet } from '../ui';

describe('icon set registry', () => {
  it('lists the built-in sets in display order after Match theme', () => {
    expect(ICON_SET_IDS).toEqual(['tabler', 'hugeicons', 'phosphor']);
    expect(ICON_SETS.tabler).toBe(tablerIconSet);
    expect(ICON_SETS.hugeicons).toBe(hugeiconsIconSet);
    expect(ICON_SETS.phosphor).toBe(phosphorIconSet);
    expect(ICON_SETTINGS[0]).toBe('auto');
  });

  it('keeps an explicit set and resolves other values to the theme set', () => {
    expect(resolveIconSet('hugeicons')).toBe('hugeicons');
    for (const value of ['auto', undefined, 'retired', 42]) expect(resolveIconSet(value)).toBe('tabler');
  });
});
