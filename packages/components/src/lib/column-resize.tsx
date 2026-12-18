import { useEffect, useRef, useState } from 'react';
import { PanResponder, Platform, View, type AccessibilityActionEvent, type LayoutChangeEvent, type PanResponderInstance } from 'react-native';
import { cn } from '@tallyui/theme';

// v2's docs give no minimum; 64 fits a head's px-3 padding (24), a short label and its 14 px sort chevron.
const MIN_COLUMN_WIDTH = 64;
// v2's gutter, as in ResizableSplit's HANDLE.
const HANDLE_WIDTH = 12;
// One arrow key or accessibility action moves the edge 16 px.
const KEY_STEP = 16;

export function useColumnWidths(ids: readonly string[]) {
  const [measured, setMeasured] = useState<Record<string, number>>({});
  const [widths, setWidths] = useState<Record<string, number>>({});
  const last = ids[ids.length - 1];
  // TableHead and TableCell carry flex-1 (a 0% web basis); an explicit basis makes the browser use the width.
  // When the table narrows, frozen columns may shrink to the minimum, and the last column keeps that minimum.
  const style = (id: string, flex: number) => id !== last && typeof widths[id] === 'number'
    ? { width: widths[id], flexGrow: 0, flexShrink: 1, flexBasis: widths[id], minWidth: MIN_COLUMN_WIDTH } : id === last ? { flex, minWidth: MIN_COLUMN_WIDTH } : { flex };
  const onHeadLayout = (id: string) => (event: LayoutChangeEvent) => {
    const { width } = event.nativeEvent.layout;
    setMeasured((prev) => prev[id] === width ? prev : { ...prev, [id]: width });
  };
  const range = (id: string) => {
    if (id === last || !measured[id] || !measured[last]) return null;
    const now = widths[id] ?? measured[id];
    // When the last column is below its minimum, widening must not shrink this column.
    return { now, min: MIN_COLUMN_WIDTH, max: Math.max(MIN_COLUMN_WIDTH, now, now + measured[last] - MIN_COLUMN_WIDTH) };
  };
  const resize = (id: string, width: number) => setWidths((prev) => {
    const next: Record<string, number> = {};
    for (const column of ids) {
      const value = column === id ? width : prev[column] ?? measured[column];
      if (column !== last && typeof value === 'number') next[column] = value;
    }
    return next;
  });
  return { widths, style, onHeadLayout, range, resize };
}

type Range = { now: number; min: number; max: number };
const clamp = (width: number, min: number, max: number) => Math.min(max, Math.max(min, width));

export function ColumnResizeHandle({ label, range, onResize, onDragChange, testID }: {
  label: string; range: Range | null; onResize: (width: number) => void; onDragChange?: (dragging: boolean) => void; testID: string;
}) {
  const web = Platform.OS === 'web';
  const [dragging, setDragging] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const drag = useRef({ range, onResize, onDragChange, active: false, base: 0, min: 0, max: 0 });
  Object.assign(drag.current, { range, onResize, onDragChange });
  useEffect(() => () => {
    if (drag.current.active) drag.current.onDragChange?.(false);
  }, []);
  const finish = () => { drag.current.active = false; setDragging(false); drag.current.onDragChange?.(false); };
  const pan = useRef<PanResponderInstance | null>(null);
  pan.current ??= PanResponder.create({
    onStartShouldSetPanResponder: () => drag.current.range !== null,
    onMoveShouldSetPanResponder: () => drag.current.range !== null,
    onPanResponderGrant: () => {
      const current = drag.current.range!;
      Object.assign(drag.current, { active: true, base: current.now, min: current.min, max: current.max });
      setDragging(true);
      drag.current.onDragChange?.(true);
    },
    onPanResponderMove: (_, { dx }) => {
      const { base, min, max } = drag.current;
      drag.current.onResize(clamp(base + dx, min, max));
    },
    onPanResponderRelease: finish,
    onPanResponderTerminate: finish,
    onPanResponderTerminationRequest: () => false,
  });
  const step = (delta: number) => { if (range) onResize(clamp(range.now + delta, range.min, range.max)); };
  const onKeyDown = web ? (event: { nativeEvent: KeyboardEvent; preventDefault: () => void }) => {
    setFocused(true);
    const { key } = event.nativeEvent;
    if (!range || (key !== 'ArrowRight' && key !== 'ArrowLeft')) return;
    event.preventDefault();
    step(key === 'ArrowRight' ? KEY_STEP : -KEY_STEP);
  } : undefined;
  const onAccessibilityAction = ({ nativeEvent: { actionName } }: AccessibilityActionEvent) => {
    if (actionName === 'increment') step(KEY_STEP);
    if (actionName === 'decrement') step(-KEY_STEP);
  };
  const value = range ? { min: range.min, max: Math.round(range.max), now: Math.round(range.now) } : undefined;
  return (
    <View testID={testID} {...pan.current.panHandlers} focusable tabIndex={0} role={web ? 'separator' : undefined}
      aria-label={label} aria-valuemin={value?.min} aria-valuemax={value?.max} aria-valuenow={value?.now}
      accessibilityRole="adjustable" accessibilityLabel={label} accessibilityValue={value}
      accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]} onAccessibilityAction={onAccessibilityAction}
      onPointerEnter={() => { if (web) setHovered(true); }} onPointerLeave={() => setHovered(false)}
      onFocus={(event: { target: unknown }) => {
        // A mouse press focuses the handle too, so on the web only keyboard focus (:focus-visible) shows the bar.
        setFocused(web ? (event.target as Element).matches(':focus-visible') : true);
      }} onBlur={() => setFocused(false)}
      style={{ width: HANDLE_WIDTH }} className="absolute bottom-0 right-0 top-0 w-3 items-center justify-center web:cursor-col-resize"
      {...{ onKeyDown, 'aria-orientation': 'vertical' } /* RN's View types lack both; react-native-web passes them to the div. */}>
      {/* v2's headers draw no divider at rest, so web shows the bar only on hover, keyboard focus or drag. Native has no hover and keeps the bar. */}
      <View testID={testID + '-bar'} className={cn('h-4 w-px', dragging ? 'bg-primary' : hovered || focused || !web ? 'bg-border' : 'bg-transparent')} />
    </View>
  );
}
