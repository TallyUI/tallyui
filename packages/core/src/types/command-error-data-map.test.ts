// @vitest-environment node
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

it('lists every exported refusal data interface in the command error maps', () => {
  const source = readFileSync(new URL('./commands.ts', import.meta.url), 'utf8');
  const names = Array.from(source.matchAll(/export interface (\w+Data)\b/g), match => match[1]);
  const maps = source.slice(source.indexOf('export interface RegisterErrorDataMap'),
    source.indexOf('\n}', source.indexOf('export interface CommandErrorDataMap')));
  expect(names.length).toBeGreaterThanOrEqual(14);
  for (const name of names) expect(maps).toMatch(new RegExp(`\\b${name}\\b`));
});
