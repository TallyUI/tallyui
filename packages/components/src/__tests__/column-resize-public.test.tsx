import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { PanResponder, Text, View, type GestureResponderEvent,
  type PanResponderCallbacks, type PanResponderGestureState } from 'react-native';
import { ColumnResizeHandle, useColumnWidths, type ColumnResizeHandleProps, type ColumnWidthRange,
  type ColumnWidths } from '../index';

const ids = ['a', 'b', 'c'];
type Drag = ColumnResizeHandleProps['onDragChange'];

// P7: an app can pass what the hook returns as a prop, and write a range and the handle's props itself.
function Head({ id, columnWidths, onDragChange }: { id: string; columnWidths: ColumnWidths; onDragChange?: Drag }) {
  const range: ColumnWidthRange | null = columnWidths.range(id);
  const handle: ColumnResizeHandleProps = {
    label: `Resize ${id} column`, range, onResize: (width) => columnWidths.resize(id, width), onDragChange, testID: `resize-${id}`,
  };
  return (
    <View testID={`head-${id}`} onLayout={columnWidths.onHeadLayout(id)} style={columnWidths.style(id, 1)}>
      <Text>{id}</Text>
      <Text testID={`range-${id}`}>{JSON.stringify(range)}</Text>
      {id !== 'c' ? <ColumnResizeHandle {...handle} /> : null}
    </View>
  );
}
function Table({ onDragChange }: { onDragChange?: Drag }) {
  const columnWidths = useColumnWidths(ids);
  return <View>{ids.map((id) => <Head key={id} id={id} columnWidths={columnWidths} onDragChange={onDragChange} />)}</View>;
}

const head = (id: string) => screen.getByTestId(`head-${id}`);
const range = (id: string): ColumnWidthRange | null => JSON.parse(screen.getByTestId(`range-${id}`).textContent!);
const press = (key: string) => !fireEvent.keyDown(screen.getByTestId('resize-a'), { key });
function layout() {
  act(() => {
    for (const id of ids) {
      const node = head(id) as HTMLElement & { __reactLayoutHandler: (event: unknown) => void };
      node.__reactLayoutHandler({ nativeEvent: { layout: { width: 200 } } });
    }
  });
}
// The first PanResponder made is the handle of column a.
const configs: PanResponderCallbacks[] = [];
const event = {} as GestureResponderEvent;
const gesture = (dx: number) => ({ dx }) as PanResponderGestureState;
const grant = () => act(() => configs[0].onPanResponderGrant!(event, gesture(0)));
const move = (dx: number) => act(() => configs[0].onPanResponderMove!(event, gesture(dx)));
const release = (dx: number) => act(() => configs[0].onPanResponderRelease!(event, gesture(dx)));
const drag = (dx: number) => { grant(); move(dx); release(dx); };

beforeEach(() => {
  configs.length = 0;
  const real = PanResponder.create.bind(PanResponder);
  vi.spyOn(PanResponder, 'create').mockImplementation((config) => { configs.push(config); return real(config); });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it('P1: before any layout the range is null and an arrow key changes nothing', () => {
  render(<Table />);
  expect(range('a')).toBeNull();
  expect(press('ArrowRight')).toBe(false);
  for (const id of ids) expect(head(id).style.width).toBe('');
});

it('P2: a drag widens its column and freezes the other one', () => {
  render(<Table />); layout(); drag(50);
  expect(head('a').style.width).toBe('250px');
  expect(head('b').style.width).toBe('200px');
});

it('P3: a column stops at 64 px and at what the last column can give', () => {
  render(<Table />); layout();
  expect(range('a')).toEqual({ now: 200, min: 64, max: 336 });
  grant(); move(-500);
  expect(head('a').style.width).toBe('64px');
  move(500);
  expect(head('a').style.width).toBe('336px');
  release(500);
});

it('P4: the arrow keys move the edge by 16 px', () => {
  render(<Table />); layout();
  expect(press('ArrowRight')).toBe(true);
  expect(head('a').style.width).toBe('216px');
  press('ArrowLeft'); press('ArrowLeft');
  expect(head('a').style.width).toBe('184px');
});

it('P5: the last column has no range and keeps flex with a minimum of 64 px', () => {
  render(<Table />); layout(); drag(50);
  expect(range('c')).toBeNull();
  expect(head('c').style.width).toBe('');
  expect(head('c').style.flexGrow).toBe('1');
  expect(head('c').style.minWidth).toBe('64px');
});

it('P6: onDragChange tells the start and the end of a drag, and the handle going away during one', () => {
  const onDragChange = vi.fn();
  const view = render(<Table onDragChange={onDragChange} />); layout();
  grant();
  expect(onDragChange.mock.calls).toEqual([[true]]);
  move(50); release(50);
  expect(onDragChange.mock.calls).toEqual([[true], [false]]);
  grant(); view.unmount();
  expect(onDragChange.mock.calls).toEqual([[true], [false], [true], [false]]);
});

it('P7: an app can write a range and the handle\'s props itself', () => {
  const written: ColumnWidthRange = { now: 100, min: 64, max: 120 };
  const onResize = vi.fn();
  const props: ColumnResizeHandleProps = { label: 'Resize Name column', range: written, onResize, testID: 'resize-a' };
  render(<ColumnResizeHandle {...props} />);
  press('ArrowRight');
  expect(onResize).toHaveBeenCalledWith(116);
});
