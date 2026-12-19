import { createElement, Fragment, type ReactNode } from 'react';
import { Text } from 'react-native';
import { expect, it } from 'vitest';
import { draws } from '../lib/draws';

it.each<[ReactNode, boolean]>([
  [null, false],
  [undefined, false],
  [true, false],
  [false, false],
  ['', false],
  [0, false],
  [NaN, false],
  ['a', true],
  [1, true],
  [-1, true],
  [createElement(Text, null, 'x'), true],
  [[], false],
  [[[]], false],
  [[null, false, ''], false],
  [[0], false],
  [createElement(Fragment), false],
  [createElement(Fragment, null, null), false],
  [createElement(Fragment, null, false), false],
  [createElement(Fragment, null, ''), false],
  [createElement(Fragment, null, false, null, ''), false],
  [createElement(Fragment, null, createElement(Fragment), []), false],
  [createElement(Fragment, null, 0, ''), false],
  [['a'], true],
  [[['a']], true],
  [[null, createElement(Text, { key: 'x' }, 'x')], true],
  [createElement(Fragment, null, 'a'), true],
  [createElement(Fragment, null, false, createElement(Fragment, null, createElement(Text, null, 'x'))), true],
  [createElement(Text), true],
  [createElement(() => null), true],
])('draws(%j) returns %s', (value, expected) => {
  expect(draws(value)).toBe(expected);
});
