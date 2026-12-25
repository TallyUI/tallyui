import * as React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Text } from 'react-native';
import { TextClassContext } from '@tallyui/primitives';
import { ToggleGroup, ToggleGroupItem } from '../ui/toggle-group';

// react-native-web atomizes className into hashed classes, so copy it to a data attribute.
vi.mock('react-native', async (importOriginal) => {
  const rn = await importOriginal<typeof import('react-native')>();
  const withClass = (Base: React.ElementType) =>
    React.forwardRef((props: { className?: string }, ref) => <Base ref={ref} {...props} dataSet={{ class: props.className }} />);
  return { ...rn, Pressable: withClass(rn.Pressable), View: withClass(rn.View) };
});
afterEach(() => cleanup());

it('marks the selected item of a single group pressed, and moves it on press', () => {
  render(<ToggleGroup type="single" defaultValue="b"><ToggleGroupItem value="a" testID="a"><Text>A</Text></ToggleGroupItem><ToggleGroupItem value="b" testID="b"><Text>B</Text></ToggleGroupItem></ToggleGroup>);
  expect(classes('b')).toContain('bg-muted');
  expect(classes('a')).not.toContain('bg-muted');
  fireEvent.click(screen.getByTestId('a'));
  expect(classes('a')).toContain('bg-muted');
  expect(classes('b')).not.toContain('bg-muted');
});

it('marks every selected item of a multiple group pressed', () => {
  render(<ToggleGroup type="multiple" defaultValue={['a', 'c']}><ToggleGroupItem value="a" testID="a"><Text>A</Text></ToggleGroupItem><ToggleGroupItem value="b" testID="b"><Text>B</Text></ToggleGroupItem><ToggleGroupItem value="c" testID="c"><Text>C</Text></ToggleGroupItem></ToggleGroup>);
  expect(classes('a')).toContain('bg-muted');
  expect(classes('c')).toContain('bg-muted');
  expect(classes('b')).not.toContain('bg-muted');
});

function Probe({ id }: { id: string }) {
  const value = React.useContext(TextClassContext);
  return <span data-testid={id} data-text={value} />;
}

const items = ['a', 'b', 'c'].map(value => (
  <ToggleGroupItem key={value} value={value} testID={value}>
    <Text>{value}</Text><Probe id={`probe-${value}`} />
  </ToggleGroupItem>
));

function renderGroup(attached?: boolean) {
  render(<ToggleGroup testID="group" type="single" defaultValue="b" attached={attached}>{items}</ToggleGroup>);
}

function classes(id: string) {
  return screen.getByTestId(id).getAttribute('data-class')?.split(' ');
}

it('joins attached items inside a rounded, clipped group border', () => {
  renderGroup(true);
  const group = classes('group');
  expect(group).toEqual(expect.arrayContaining(['rounded-lg', 'border', 'border-border', 'bg-card', 'gap-0', 'overflow-hidden']));
  expect(group).not.toContain('border-input');
  expect(group).not.toContain('gap-1');
});

it('keeps the default group spaced and its items rounded', () => {
  renderGroup();
  expect(classes('group')).toContain('gap-1');
  expect(classes('group')).not.toContain('border-input');
  expect(classes('a')).toContain('rounded-md');
  expect(classes('a')).not.toContain('rounded-none');
});

it('adds dividers only after the first attached item', () => {
  renderGroup(true);
  expect(classes('a')).toContain('rounded-none');
  expect(classes('a')).not.toContain('border-l');
  expect(classes('b')).toContain('border-l');
  expect(classes('c')).toContain('border-l');
});

it('marks the attached selection with the selected fill and selected text in one weight, and moves the fill on press', () => {
  renderGroup(true);
  expect(classes('b')).toContain('bg-selected');
  expect(classes('b')).not.toContain('bg-accent');
  expect(classes('b')).not.toContain('bg-muted');
  expect(classes('a')).not.toContain('bg-selected');
  // The selected fill stays under the mouse on web; the unpressed item keeps its hover.
  expect(classes('b')).toContain('web:hover:bg-selected');
  expect(classes('a')).not.toContain('web:hover:bg-selected');
  const text = (id: string) => screen.getByTestId(id).getAttribute('data-text')?.split(' ');
  // v2's SegmentedControl keeps one weight in both states: selection never changes weight.
  expect(text('probe-b')).toEqual(expect.arrayContaining(['text-selected-foreground', 'font-medium']));
  expect(text('probe-b')).not.toContain('font-semibold');
  expect(text('probe-b')).not.toContain('text-muted-foreground');
  expect(text('probe-a')).toEqual(expect.arrayContaining(['text-muted-foreground', 'font-medium']));
  expect(text('probe-a')).not.toContain('font-semibold');
  expect(text('probe-a')).not.toContain('text-selected-foreground');
  fireEvent.click(screen.getByTestId('a'));
  expect(classes('a')).toContain('bg-selected');
  expect(classes('b')).not.toContain('bg-selected');
});

it('(G1) stretches attached items into equal halves with flex-1', () => {
  renderGroup(true);
  for (const id of ['a', 'b', 'c']) expect(classes(id)).toContain('flex-1');
});

it('(G2) gives the non-attached pressed item a muted fill and accent foreground', () => {
  renderGroup();
  expect(classes('b')).toEqual(expect.arrayContaining(['bg-muted', 'text-accent-foreground']));
  expect(classes('b')).not.toContain('bg-accent');
  expect(classes('b')).not.toContain('bg-selected');
  expect(classes('a')).not.toContain('flex-1');
  expect(screen.getByTestId('probe-b').getAttribute('data-text')).not.toContain('text-selected-foreground');
});

it('(G3) draws the attached focus ring inset, where the clipped group cannot cut it off', () => {
  renderGroup(true);
  expect(classes('b')).toEqual(expect.arrayContaining(['web:focus-visible:ring-inset', 'web:focus-visible:ring-offset-0']));
  cleanup();
  renderGroup();
  expect(classes('b')).not.toContain('web:focus-visible:ring-inset');
  expect(classes('b')).toContain('web:focus-visible:ring-offset-2');
});

it('keeps the default selection muted without semibold text', () => {
  renderGroup();
  expect(classes('b')).toContain('bg-muted');
  expect(screen.getByTestId('probe-b').getAttribute('data-text')).not.toContain('font-semibold');
});

it('ignores false and null children when placing attached dividers', () => {
  render(<ToggleGroup testID="group" type="single" defaultValue="b" attached>
    {false}{null}{items[0]}{items[1]}
  </ToggleGroup>);
  expect(classes('a')).not.toContain('border-l');
  expect(classes('b')).toContain('border-l');
});

it('(G4) gives an unselected attached item the accent hover, never the selected one', () => {
  renderGroup(true);
  expect(classes('a')).toContain('web:hover:bg-accent');
  expect(classes('c')).toContain('web:hover:bg-accent');
  expect(classes('b')).not.toContain('web:hover:bg-accent');
  expect(classes('b')).toContain('web:hover:bg-selected');
  expect(classes('b')).toContain('border-border');
});

it('(T5) applies the toggle sizes to non-attached items', () => {
  renderGroup();
  expect(classes('group')).not.toContain('min-h-ctl');
  expect(classes('a')).toContain('h-11');
  expect(classes('a')).not.toContain('h-auto');
  cleanup();
  for (const [size, height, padding] of [
    ['sm', 'h-9', 'px-2.5'],
    ['default', 'h-11', 'px-3'],
    ['lg', 'h-14', 'px-6'],
  ] as const) {
    render(<ToggleGroup type="single" defaultValue="b" size={size}>{items}</ToggleGroup>);
    for (const id of ['a', 'b', 'c']) expect(classes(id)).toEqual(expect.arrayContaining([height, padding]));
    cleanup();
  }
});

it('(G5) (T6) attached group is at least 44 px tall without fixed item heights', () => {
  for (const size of [undefined, 'sm', 'lg'] as const) {
    render(<ToggleGroup testID="group" type="single" defaultValue="b" attached size={size}>{items}</ToggleGroup>);
    expect(classes('group')).toContain('min-h-ctl');
    for (const id of ['a', 'b', 'c']) {
      expect(classes(id)).toContain('h-auto');
      expect(classes(id)).toContain('py-1.5');
      for (const height of ['h-9', 'h-10', 'h-11', 'h-14']) expect(classes(id)).not.toContain(height);
    }
    cleanup();
  }
});

it('(G6) attached labels are text-base, non-attached stay text-sm', () => {
  renderGroup(true);
  for (const id of ['probe-a', 'probe-b']) {
    const text = screen.getByTestId(id).getAttribute('data-text')?.split(' ');
    expect(text).toContain('text-base');
    expect(text).not.toContain('text-sm');
  }
  cleanup();
  renderGroup();
  const text = screen.getByTestId('probe-a').getAttribute('data-text')?.split(' ');
  expect(text).toContain('text-sm');
  expect(text).not.toContain('text-base');
});
