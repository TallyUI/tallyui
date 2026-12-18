import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { PosterWords } from '../product/poster-words';
import { renderedClasses, renderedClassName } from './fiber';

afterEach(cleanup);

it('PW1: the blur, fade and plateau precede the words with a 48 px reach', () => {
  render(<PosterWords scrim testID="words"><span data-testid="child">Tee</span></PosterWords>);
  const words = screen.getByTestId('words');
  expect(Array.from(words.children, (node) => node.getAttribute('data-testid'))).toEqual([
    'words-blur', 'words-fade', 'words-plateau', 'child',
  ]);
  expect(words.style.paddingTop).toBe('48px');
  expect(screen.getByTestId('words-fade').style.height).toBe('48px');
  const plateau = screen.getByTestId('words-plateau');
  expect(plateau.style.top).toBe('48px');
  expect(plateau.style.opacity).toBe('0.92');
  expect(renderedClasses(words)).toContain('pb-2.5');
  expect(renderedClasses(words)).not.toContain('p-2.5');
});

it('PW2: without a scrim only the words remain with padding on all sides', () => {
  render(<PosterWords scrim={false} testID="words"><span>Tee</span></PosterWords>);
  const words = screen.getByTestId('words');
  expect(words.textContent).toBe('Tee');
  expect(screen.queryByTestId('words-blur')).toBeNull();
  expect(screen.queryByTestId('words-fade')).toBeNull();
  expect(screen.queryByTestId('words-plateau')).toBeNull();
  expect(words.style.paddingTop).toBe('');
  expect(renderedClasses(words)).toContain('p-2.5');
});

it('PW3: the plateau uses card colour and the words have no flat translucent panel', () => {
  render(<PosterWords scrim testID="words"><span>Tee</span></PosterWords>);
  expect(renderedClasses(screen.getByTestId('words-plateau'))).toContain('bg-card');
  const words = screen.getByTestId('words');
  for (const node of [words, ...Array.from(words.querySelectorAll('*'))]) {
    expect(renderedClassName(node) ?? '').not.toContain('bg-card/80');
  }
});
