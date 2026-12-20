import * as React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { TFunction } from 'i18next';
import { afterEach, expect, it, vi } from 'vitest';
import { decimalRows } from '../input/decimal-entry';
import { DIGIT_ROWS, Keypad } from '../input/keypad';
import { ScaleProvider } from '../scale';
import { BackspaceIcon } from '../ui/icon/backspace-icon';

const dimensions = { width: 1280, height: 800, scale: 1, fontScale: 1 };
const innerHeight = window.innerHeight;

// react-native-web atomizes className into hashed classes, so copy it to a data attribute.
vi.mock('react-native', async (importOriginal) => {
  const rn = await importOriginal<typeof import('react-native')>();
  const withClass = (Base: React.ElementType) =>
    React.forwardRef((props: { className?: string }, ref) => <Base ref={ref} {...props} dataSet={{ class: props.className }} />);
  return { ...rn, View: withClass(rn.View), Pressable: withClass(rn.Pressable), useWindowDimensions: () => dimensions };
});
afterEach(() => {
  cleanup();
  Object.assign(dimensions, { width: 1280, height: 800 });
  Object.defineProperty(window, 'innerHeight', { configurable: true, writable: true, value: innerHeight });
});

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

it('draws an 18 px backspace icon with the button label and reports its name on press', () => {
  const onPress = vi.fn();
  render(<Keypad rows={[[{ name: 'backspace', label: 'Delete last digit', icon: BackspaceIcon }]]} onPress={onPress} />);
  const key = screen.getByRole('button', { name: 'Delete last digit' });
  expect(key.querySelector('svg')?.getAttribute('width')).toBe('18');
  expect(key.textContent).toBe('');
  fireEvent.click(key);
  expect(onPress.mock.calls).toEqual([['backspace']]);
});

it('draws the decimal keypad’s backspace cell as an svg', () => {
  const t = ((key: string) => key) as unknown as TFunction;
  render(<Keypad face="cell" rows={decimalRows(t, 2)} onPress={() => {}} />);
  const key = screen.getByRole('button', { name: 'common.backspace' });
  expect(key.querySelector('svg')).toBeTruthy();
  expect(key.textContent).not.toContain('⌫');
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

it.each([[1280, 800], [1280, 720], [1024, 768]])('K64-1: filled keys are tile height at %i x %i', (width, height) => {
  Object.assign(dimensions, { width, height });
  Object.defineProperty(window, 'innerHeight', { configurable: true, writable: true, value: height });
  render(<Keypad testID="pad" rows={DIGIT_ROWS} onPress={() => {}} />);
  expect(getComputedStyle(screen.getByTestId('pad-key-1')).height).toBe('64px');
  render(<Keypad testID="span" rows={[DIGIT_ROWS[0], [{ name: '0', label: '0', span: 2 }]]} onPress={() => {}} />);
  expect(getComputedStyle(screen.getByTestId('span-key-0')).height).toBe('64px');
});

it.each([[360, 640], [360, 740]])('K64-2: phone keys keep the 44 px floor at %i x %i', (width, height) => {
  Object.assign(dimensions, { width, height });
  Object.defineProperty(window, 'innerHeight', { configurable: true, writable: true, value: height });
  render(<Keypad testID="pad" rows={DIGIT_ROWS} onPress={() => {}} />);
  const key = screen.getByTestId('pad-key-1');
  expect(getComputedStyle(key).height).toBe('');
  expect(key.getAttribute('data-class')).toContain('min-h-11');
});

it('K64-3: a landscape phone at 844 x 390 keeps automatic key height', () => {
  Object.assign(dimensions, { width: 844, height: 390 });
  Object.defineProperty(window, 'innerHeight', { configurable: true, writable: true, value: 390 });
  render(<Keypad testID="pad" rows={DIGIT_ROWS} onPress={() => {}} />);
  expect(getComputedStyle(screen.getByTestId('pad-key-1')).height).toBe('');
});

it('K64-4: cell and flush cell keys keep their own heights on a wide window', () => {
  Object.defineProperty(window, 'innerHeight', { configurable: true, writable: true, value: dimensions.height });
  render(<Keypad testID="pad" face="cell" rows={DIGIT_ROWS} onPress={() => {}} />);
  expect(getComputedStyle(screen.getByTestId('pad-key-1')).height).toBe('');
  render(<Keypad testID="flush" face="cell" flush rows={DIGIT_ROWS} onPress={() => {}} />);
  const key = screen.getByTestId('flush-key-1');
  expect(getComputedStyle(key).height).not.toBe('64px');
  expect(key.style.height).toBe('');
  expect(key.getAttribute('data-class')).toContain('h-12');
});

it.each([['compact', '56px'], ['spacious', '80px']] as const)('K64-5: filled keys use the %s tile height', (scale, height) => {
  Object.defineProperty(window, 'innerHeight', { configurable: true, writable: true, value: dimensions.height });
  render(<ScaleProvider scale={scale}>
    <Keypad testID="pad" rows={DIGIT_ROWS} onPress={() => {}} />
  </ScaleProvider>);
  expect(getComputedStyle(screen.getByTestId('pad-key-1')).height).toBe(height);
});

const fourRows = [...DIGIT_ROWS, [{ name: '0', label: '0' }]];

it.each([['KF-1', 1280, 800], ['KF-2', 390, 844]] as const)('%s: shrink lets four rows grow at %i x %i', (_, width, height) => {
  Object.assign(dimensions, { width, height });
  Object.defineProperty(window, 'innerHeight', { configurable: true, writable: true, value: height });
  render(<Keypad testID="pad" fit="shrink" rows={fourRows} onPress={() => {}} />);
  const pad = screen.getByTestId('pad');
  expect(pad.getAttribute('data-class')!.split(/\s+/)).toContain('grow');
  expect(pad.style.maxHeight).toBe('280px');
  expect(pad.children).toHaveLength(4);
  for (const row of Array.from(pad.children)) {
    const classes = row.getAttribute('data-class')!.split(/\s+/);
    expect(classes).toEqual(expect.arrayContaining(['min-h-11', 'grow']));
    expect(classes).not.toContain('flex-1');
  }
  const key = screen.getByTestId('pad-key-1');
  expect(key.style.height).toBe('');
  expect(key.getAttribute('data-class')).toContain('min-h-11');
});

it.each([['compact', '245px'], ['spacious', '350px']] as const)('KF-3: shrink uses the %s tile and gap', (scale, maxHeight) => {
  render(<ScaleProvider scale={scale}>
    <Keypad testID="pad" fit="shrink" rows={fourRows} onPress={() => {}} />
  </ScaleProvider>);
  expect(screen.getByTestId('pad').style.maxHeight).toBe(maxHeight);
});

it.each([{ face: 'cell' }, { flush: true }] as const)('KF-4: shrink is ignored for %o', (props) => {
  render(<Keypad testID="plain" {...props} rows={fourRows} onPress={() => {}} />);
  render(<Keypad testID="pad" {...props} fit="shrink" rows={fourRows} onPress={() => {}} />);
  const plain = screen.getByTestId('plain');
  const pad = screen.getByTestId('pad');
  expect(pad.style.maxHeight).toBe('');
  expect(pad.getAttribute('data-class')).toBe(plain.getAttribute('data-class'));
  expect(Array.from(pad.children, (row) => row.getAttribute('data-class')))
    .toEqual(Array.from(plain.children, (row) => row.getAttribute('data-class')));
});
