// Ported from WCPOS v2 packages/components/src/panels/index.tsx (the resize handle and its bar) and
// packages/core/src/screens/main/pos/columns/pos-columns.tsx (products beside cart); MIT, WCPOS.
import { useRef, useState, type JSX, type ReactNode } from 'react';
import { PanResponder, Platform, View, type AccessibilityActionEvent, type LayoutChangeEvent, type PanResponderInstance,
  type ViewProps } from 'react-native';
import { cn } from '@tallyui/theme';
import { useT } from '../i18n';

// The handle is one page gutter wide (v2 panels/index.tsx: GUTTER_UNITS * spacing unit, 12 at Regular), the bar centred in it.
const HANDLE = 12;
// One arrow key or accessibility action moves the split by 5 % of the panes' width.
const STEP = 0.05;

export interface ResizableSplitProps extends Omit<ViewProps, 'children'> {
  /** The first pane: the left one in 'row', the right one in 'row-reverse'. */
  start: ReactNode;
  end: ReactNode;
  /** Default 'row'. 'row-reverse' draws `start` on the right; `ratio` is still `start`'s share. */
  direction?: 'row' | 'row-reverse';
  /** Controlled: `start`'s share of the width left after the handle, 0..1. */
  ratio?: number;
  /** Uncontrolled initial share. Default 0.5. Ignored when `ratio` is given. */
  defaultRatio?: number;
  /** Called once when a drag ends, once per key step and once per accessibility action, with the new clamped
   *  share. Never called while a drag moves. */
  onRatioChange?: (ratio: number) => void;
  /** Smallest widths in px. Default 0. */
  minStart?: number;
  minEnd?: number;
  /** The handle's accessible name. Default t('common.resize_panes'). */
  handleLabel?: string;
  /** Put no padding or gap on the root: the drag measures the root's width, so padding there skews the ratio and the
   *  min clamps. Pad inside the panes instead. */
  className?: string;
  /** Default 'resizable-split'. The panes are `${testID}-start` and `${testID}-end`, the handle is
   *  `${testID}-handle` and its bar is `${testID}-bar`. */
  testID?: string;
}

/** `value` clamped so each pane keeps its smallest width; [0, 1] only before the width is known. When both
 *  smallest widths cannot fit, the panes split in proportion to them. */
function clampRatio(value: number, avail: number, minStart: number, minEnd: number): number {
  if (avail <= 0) return Math.min(1, Math.max(0, value));
  const lo = minStart / avail;
  const hi = 1 - minEnd / avail;
  if (lo > hi) return minStart / (minStart + minEnd);
  return Math.min(hi, Math.max(lo, value));
}

type KeyEvent = { nativeEvent: KeyboardEvent; preventDefault: () => void };

/** Two panes side by side with v2's draggable handle between them. The host keeps the ratio: it is reported
 *  through `onRatioChange` and taken back through `ratio`. */
export function ResizableSplit({
  start,
  end,
  direction = 'row',
  ratio,
  defaultRatio,
  onRatioChange,
  minStart = 0,
  minEnd = 0,
  handleLabel,
  className,
  testID = 'resizable-split',
  style,
  onLayout,
  ...viewProps
}: ResizableSplitProps): JSX.Element {
  const t = useT();
  const label = handleLabel ?? t('common.resize_panes');
  const web = Platform.OS === 'web';
  const [width, setWidth] = useState(0);
  const [internal, setInternal] = useState(defaultRatio ?? 0.5);
  const [live, setLive] = useState({ value: 0, dragging: false });
  const [hovered, setHovered] = useState(false);
  const avail = width - HANDLE;
  const sign = direction === 'row-reverse' ? -1 : 1;
  const clamp = (value: number) => clampRatio(value, avail, minStart, minEnd);
  const r = clamp(live.dragging ? live.value : ratio ?? internal);
  const report = (value: number) => {
    if (ratio === undefined) setInternal(value);
    onRatioChange?.(value);
  };
  // The pan handlers are created once: they read the width, the drag's base and the latest report through this ref.
  const drag = useRef({ avail, sign, r, clamp, report, base: 0, live: 0 });
  Object.assign(drag.current, { avail, sign, r, clamp, report });
  // Reads only the ref and the state setter, so the handlers' first-render copy stays right.
  const finish = () => {
    const { live: value, base } = drag.current;
    if (value !== base) drag.current.report(value);
    setLive({ value: 0, dragging: false });
  };
  // Created once; its handlers read drag.current, so they never hold a stale render's width or limits.
  const pan = useRef<PanResponderInstance | null>(null);
  pan.current ??= PanResponder.create({
    onStartShouldSetPanResponder: () => drag.current.avail > 0,
    onMoveShouldSetPanResponder: () => drag.current.avail > 0,
    onPanResponderGrant: () => {
      // PanResponder zeroes dx at grant (react-native Libraries/Interaction/PanResponder.js onResponderGrant;
      // react-native-web vendor PanResponder index.js:330), so the drag starts from the share shown now.
      const base = drag.current.r;
      Object.assign(drag.current, { base, live: base });
      setLive({ value: base, dragging: true });
    },
    onPanResponderMove: (_, { dx }) => {
      const { base, sign: towards, avail: span } = drag.current;
      drag.current.live = drag.current.clamp(base + (towards * dx) / span);
      setLive({ value: drag.current.live, dragging: true });
    },
    onPanResponderRelease: finish,
    // Once the handle has the drag, a text selection, a scroll parent or a neighbour cannot take it.
    onPanResponderTerminationRequest: () => false,
    onPanResponderTerminate: finish,
  });
  // The arrow keys move the handle, so in 'row-reverse' ArrowRight shrinks `start`; Home and End go to the limits.
  const onKeyDown = web ? (event: KeyEvent) => {
    const { key } = event.nativeEvent;
    const next = key === 'ArrowRight' ? r + sign * STEP : key === 'ArrowLeft' ? r - sign * STEP
      : key === 'Home' ? 0 : key === 'End' ? 1 : undefined;
    if (next === undefined) return;
    event.preventDefault();
    report(clamp(next));
  } : undefined;
  const onAccessibilityAction = ({ nativeEvent: { actionName } }: AccessibilityActionEvent) => {
    if (actionName === 'increment') report(clamp(r + STEP));
    else if (actionName === 'decrement') report(clamp(r - STEP));
  };
  const now = Math.round(r * 100);
  const pane = (share: number) => ({ flexGrow: share, flexShrink: 1, flexBasis: 0, minWidth: 0 });
  const dragging = live.dragging;
  // TallyUI has no pointer-type hook: web stands in for v2's fine pointer, so the dots hide at rest there only.
  const dots = dragging ? 'bg-primary-foreground opacity-100' : hovered ? 'bg-background opacity-100'
    : web ? 'bg-muted-foreground opacity-0' : 'bg-muted-foreground opacity-60';
  return (
    // A host style cannot override the direction. While a drag runs the root is select-none, so a web drag selects no pane text (#2033, e2e E-sel).
    <View testID={testID} {...viewProps} className={cn('flex-1', dragging && 'web:select-none', className)} style={[style, { flexDirection: direction }]}
      onLayout={(event: LayoutChangeEvent) => { setWidth(event.nativeEvent.layout.width); onLayout?.(event); }}>
      <View testID={`${testID}-start`} style={pane(r)}>{start}</View>
      <View testID={`${testID}-handle`} {...pan.current.panHandlers} focusable tabIndex={0}
        role={web ? 'separator' : undefined} aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={now}
        accessibilityRole="adjustable" accessibilityLabel={label} accessibilityValue={{ min: 0, max: 100, now }}
        accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]} onAccessibilityAction={onAccessibilityAction}
        onPointerEnter={() => { if (web) setHovered(true); }} onPointerLeave={() => setHovered(false)}
        className="w-3 items-center justify-center self-stretch web:cursor-ew-resize"
        {...{ onKeyDown, 'aria-orientation': 'vertical' } /* RN's View types lack both; react-native-web passes them to the div. */}>
        <View testID={`${testID}-bar`} className={cn('web:transition-colors h-12 w-1 items-center justify-center rounded-full',
          dragging ? 'bg-primary' : hovered ? 'bg-muted-foreground' : 'bg-border')}>
          <View className="items-center gap-1">
            {[0, 1, 2].map((dot) => <View key={dot} className={cn('size-1 rounded-full', dots)} />)}
          </View>
        </View>
      </View>
      <View testID={`${testID}-end`} style={pane(1 - r)}>{end}</View>
    </View>
  );
}
