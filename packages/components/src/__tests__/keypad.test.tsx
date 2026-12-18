import * as React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { DIGIT_ROWS, Keypad } from '../input/keypad';

// react-native-web atomizes className into hashed classes, so copy it to a data attribute.
vi.mock('react-native', async (importOriginal) => {
  const rn = await importOriginal<typeof import('react-native')>();
  const withClass = (Base: React.ElementType) =>
    React.forwardRef((props: { className?: string }, ref) => <Base ref={ref} {...props} dataSet={{ class: props.className }} />);
  return { ...rn, View: withClass(rn.View), Pressable: withClass(rn.Pressable) };
});
afterEach(cleanup);

it('draws each key as a button by its label with its text, and a press reports its name', () => {
  const onPress = vi.fn();
  render(<Keypad testID="pad" rows={[...DIGIT_ROWS, [{ name: 'clear', label: 'Clear', text: 'C' }, { name: '0', label: '0', span: 2 }]]} onPress={onPress} />);
  expect(screen.getAllByRole('button').map((key) => key.getAttribute('aria-label')))
    .toEqual(['1', '2', '3', '4', '5', '6', '7', '8', '9', 'Clear', '0']);
  expect(screen.getByRole('button', { name: 'Clear' }).textContent).toBe('C');
  fireEvent.click(screen.getByRole('button', { name: '7' }));
  fireEvent.click(screen.getByTestId('pad-key-clear'));
  expect(onPress.mock.calls).toEqual([['7'], ['clear']]);
});

it("a key is filled like v2's, not outlined", () => {
  render(<Keypad testID="pad" rows={DIGIT_ROWS} onPress={() => {}} />);
  const classes = (screen.getByTestId('pad-key-1').getAttribute('data-class') ?? '').split(/\s+/);
  expect(classes).toEqual(expect.arrayContaining(['bg-muted', 'rounded-lg']));
  expect(classes.filter((token) => token.startsWith('border'))).toEqual([]);
  expect(classes).not.toContain('bg-card');
});

it('a cell key is unfilled and lit under the pointer', () => {
  render(<Keypad testID="pad" face="cell" rows={DIGIT_ROWS} onPress={() => {}} />);
  const classes = (screen.getByTestId('pad-key-1').getAttribute('data-class') ?? '').split(/\s+/);
  expect(classes).toEqual(expect.arrayContaining(['web:hover:bg-accent', 'active:bg-accent']));
  expect(classes).not.toContain('bg-muted');
  expect(classes).not.toContain('bg-card');
  expect(classes.filter((token) => token.startsWith('border'))).toEqual([]);
});

it('flush cells sit edge to edge', () => {
  render(<Keypad testID="pad" face="cell" flush rows={DIGIT_ROWS} onPress={() => {}} />);
  const pad = (screen.getByTestId('pad').getAttribute('data-class') ?? '').split(/\s+/);
  expect(pad).not.toContain('gap-2');
  const flushRow = screen.getByTestId('pad-key-1').parentElement!.getAttribute('data-class')!.split(/\s+/);
  expect(flushRow).not.toContain('gap-2');
  const key = (screen.getByTestId('pad-key-1').getAttribute('data-class') ?? '').split(/\s+/);
  expect(key).toContain('h-12');
  expect(key).toContain('web:focus-visible:ring-inset');
  expect(key).toContain('web:focus-visible:ring-2');
  expect(key).not.toContain('px-4');
  expect(key).not.toContain('min-h-11');
  cleanup();
  render(<Keypad testID="pad" face="cell" rows={DIGIT_ROWS} onPress={() => {}} />);
  const padded = (screen.getByTestId('pad-key-1').getAttribute('data-class') ?? '').split(/\s+/);
  expect(padded).toEqual(expect.arrayContaining(['min-h-11', 'px-4']));
  expect(padded).not.toContain('web:focus-visible:ring-inset');
  const paddedRow = screen.getByTestId('pad-key-1').parentElement!.getAttribute('data-class')!.split(/\s+/);
  expect(paddedRow).toContain('gap-2');
});
