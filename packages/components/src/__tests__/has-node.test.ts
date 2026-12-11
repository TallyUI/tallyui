import { createElement, type ReactNode } from 'react';
import { Text } from 'react-native';
import { expect, it } from 'vitest';
import { hasNode } from '../lib/has-node';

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
])('hasNode(%j) returns %s', (value, expected) => {
  expect(hasNode(value)).toBe(expected);
});
