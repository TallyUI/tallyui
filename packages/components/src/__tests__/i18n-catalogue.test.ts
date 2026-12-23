// @vitest-environment node
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath, URL } from 'node:url';
import { describe, expect, it } from 'vitest';
import catalogue from '../i18n/locales/en/components.json';

// ADR-102 points 6 and 7: a key missing from the English catalogue fails the build, so a cashier never sees a raw key.
const src = fileURLToPath(new URL('../', import.meta.url));
// Demo screens also call t() with catalogue keys (#2532).
const demo = fileURLToPath(new URL('../../../../apps/demo/app/', import.meta.url));
const keys = new Set(Object.keys(catalogue));
const values = catalogue as Record<string, string>;
const isKey = (literal: string) => keys.has(literal) || keys.has(`${literal}_one`) || keys.has(`${literal}_other`);

// Key-shaped literals in the source that are ids, not translation keys.
const NOT_KEYS = new Set([
  'cart.columns', // settings id (cart/cart-columns-form.tsx)
  'cart.discount', // keyboard shortcut id (shell/shortcuts/defaults.ts)
  'cart.new', // keyboard shortcut id
  'cart.next', // keyboard shortcut id
  'cart.prev', // keyboard shortcut id
  'cart.void', // keyboard shortcut id
  'sale.checkout', // keyboard shortcut id
  'sale.search', // keyboard shortcut id
  'shortcuts.help', // keyboard shortcut id
  'register.exact', // variance id, mapped through t by varianceWord (register/register-count.tsx)
  'register.over', // variance id, mapped through t by varianceWord
  'register.short', // variance id, mapped through t by varianceWord
  'ui.font', // display-setting id (settings/display-settings.tsx)
  'ui.icons', // display-setting id
  'ui.scale', // display-setting id
  'ui.theme', // display-setting id
]);

// Template-literal t() keys, exactly as written in the source, and every key each one can expand to.
const TEMPLATE_KEYS: Record<string, string[]> = {
  'order_edit.${key}': ['order_edit.billing', 'order_edit.shipping'],
  'order_edit.locked_${locked}': [
    'order_edit.locked_offline',
    'order_edit.locked_storage',
    'order_edit.locked_held',
    'order_edit.locked_reopen',
  ],
  'printer_form.width_${width}': [
    'printer_form.width_32',
    'printer_form.width_42',
    'printer_form.width_48',
    'printer_form.width_64',
  ],
};

function sourceFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return ['__tests__', 'node_modules'].includes(entry.name) ? [] : sourceFiles(path);
    return /\.tsx?$/.test(entry.name) && !entry.name.includes('.test.') ? [path] : [];
  });
}

function matches(pattern: RegExp, group: number, root = src): { value: string; where: string }[] {
  return sourceFiles(root).flatMap((path) => {
    const text = readFileSync(path, 'utf8');
    return [...text.matchAll(pattern)].map((match) => ({
      value: match[group] ?? '',
      where: `${relative(root, path)}:${text.slice(0, match.index).split('\n').length}`,
    }));
  });
}

describe('English catalogue', () => {
  it('every key-shaped literal in the component source is a catalogue key or a named id', () => {
    const found = matches(/(['"])([a-z][a-z0-9_]*(?:\.[a-z0-9_]+)+)\1/g, 2);
    const failures = found
      .filter(({ value }) => !isKey(value) && !NOT_KEYS.has(value))
      .map(({ value, where }) => `${value} (${where})`);
    expect(failures).toEqual([]);

    const seen = new Set(found.map(({ value }) => value));
    expect([...NOT_KEYS].filter((id) => !seen.has(id))).toEqual([]);
    expect([...NOT_KEYS].filter((id) => isKey(id))).toEqual([]);
  });

  it('every t() key in the demo app is a catalogue key', () => {
    const found = matches(/\bt\(\s*(['"])([^'"]+)\1/g, 2, demo);
    expect(found.length).toBeGreaterThan(0);
    const failures = found
      .filter(({ value }) => !isKey(value))
      .map(({ value, where }) => `${value} (apps/demo/app/${where})`);
    expect(failures).toEqual([]);

    // We can't check demo template literals, so write each key as a quoted string.
    const templates = matches(/\bt\(\s*`([^`]*)`/g, 1, demo);
    expect(templates.map(({ value, where }) => `${value} (${where})`)).toEqual([]);
  });

  it('template-literal t() keys expand only to catalogue keys', () => {
    const found = matches(/\bt\(\s*`([^`]*)`/g, 1);
    const unknown = found
      .filter(({ value }) => !(value in TEMPLATE_KEYS))
      .map(({ value, where }) => `${value} (${where}): add it to TEMPLATE_KEYS with its expansions`);
    expect(unknown).toEqual([]);

    const seen = new Set(found.map(({ value }) => value));
    expect(Object.keys(TEMPLATE_KEYS).filter((template) => !seen.has(template))).toEqual([]);
    expect(
      Object.values(TEMPLATE_KEYS)
        .flat()
        .filter((key) => !keys.has(key)),
    ).toEqual([]);
  });

  it("plural keys follow v2's shape", () => {
    const all = [...keys];
    const one = all.filter((key) => key.endsWith('_one'));
    const other = all.filter((key) => key.endsWith('_other'));
    expect(one.filter((key) => !keys.has(`${key.slice(0, -'_one'.length)}_other`))).toEqual([]);
    expect(other.filter((key) => !keys.has(`${key.slice(0, -'_other'.length)}_one`))).toEqual([]);
    // English uses only the CLDR categories one and other.
    expect(all.filter((key) => /_(zero|two|few|many)$/.test(key))).toEqual([]);
    // CLDR one also covers 21, 31 and so on in other languages, so the number must stay in the string.
    expect([...one, ...other].filter((key) => !values[key]?.includes('{count}'))).toEqual([]);
  });
});
