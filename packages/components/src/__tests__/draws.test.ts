import { createElement, type ReactNode } from 'react';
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
  [[], true],
  [['a'], true],
])('draws(%j) returns %s', (value, expected) => {
  expect(draws(value)).toBe(expected);
});
