import { cleanup, render, screen } from '@testing-library/react';
import * as React from 'react';
import { afterEach, expect, it } from 'vitest';
import { fiberPath, findFiber, ownClassName, renderedClasses, renderedClassName, renderedProp } from './fiber';

afterEach(cleanup);

function Box(_props: { className: string }) {
  return <div data-testid="box" />;
}

it('F1 reads the latest className across rerenders of the same node', () => {
  const { rerender } = render(<Box className="a" />);
  const box = screen.getByTestId('box');
  expect(renderedClassName(box)).toBe('a');
  for (const c of ['b', 'c', 'd']) {
    rerender(<Box className={c} />);
    expect(renderedClassName(box)).toBe(c);
  }
});

function Inner() {
  return <span data-testid="leaf" />;
}
const MemoInner = React.memo(Inner);

function Outer(_props: { className: string }) {
  return <MemoInner />;
}

it('F2 reads the latest outer className through a memoized child', () => {
  const { rerender } = render(<Outer className="a" />);
  const leaf = screen.getByTestId('leaf');
  for (const c of ['b', 'c', 'd']) {
    rerender(<Outer className={c} />);
    expect(renderedClassName(leaf)).toBe(c);
  }
});

it('F3 distinguishes host props, own classes and ancestor classes', () => {
  function Panel(_props: { className: string }) {
    return <div data-testid="panel" className="host"><Box className="box" /><Inner /></div>;
  }
  render(<Panel className="one  two" />);
  const panel = screen.getByTestId('panel');
  const leaf = screen.getByTestId('leaf');
  expect(renderedProp(panel, 'className', { skipHost: false })).toBe('host');
  expect(renderedProp(panel, 'className', { skipHost: true })).toBe('one  two');
  expect(ownClassName(panel)).toBe('one  two');
  expect(ownClassName(leaf)).toBe('');
  expect(renderedClasses(leaf)).toEqual(['one', 'two']);
  expect(findFiber(leaf, (fiber) => fiber.type === 'div')?.stateNode).toBe(panel);
  expect(findFiber(leaf, (fiber) => fiber.type === Box)).toBeUndefined();
});

it('F4 rejects a node without a React fiber', () => {
  expect(() => fiberPath(document.createElement('div'))).toThrow('fiberPath: node has no React fiber');
});
