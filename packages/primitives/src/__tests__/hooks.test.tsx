import * as React from 'react';
import { render, renderHook, act } from '@testing-library/react';
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { Dimensions, View } from 'react-native';
import { useControllableState, useRelativePosition } from '../hooks';
import { measureTrigger, useRemeasureOnResize } from '../hooks/measure-trigger';

describe('useControllableState', () => {
  it('works in uncontrolled mode with defaultProp', () => {
    const { result } = renderHook(() =>
      useControllableState({ defaultProp: false })
    );
    expect(result.current[0]).toBe(false);

    act(() => result.current[1](true));
    expect(result.current[0]).toBe(true);
  });

  it('works in controlled mode with prop', () => {
    const onChange = vi.fn();
    const { result } = renderHook(() =>
      useControllableState({ prop: true, onChange })
    );
    expect(result.current[0]).toBe(true);

    act(() => result.current[1](false));
    expect(onChange).toHaveBeenCalledWith(false);
  });

  it('calls onChange when uncontrolled value changes', () => {
    const onChange = vi.fn();
    const { result } = renderHook(() =>
      useControllableState({ defaultProp: 'a', onChange })
    );

    act(() => result.current[1]('b'));
    expect(onChange).toHaveBeenCalledWith('b');
  });

  it('does not call onChange when value stays same', () => {
    const onChange = vi.fn();
    const { result } = renderHook(() =>
      useControllableState({ defaultProp: 'a', onChange })
    );

    act(() => result.current[1]('a'));
    expect(onChange).not.toHaveBeenCalled();
  });

  it('SPL row 1: a press in the task that commits the new rows runs the newest onChange', async () => {
    const calls: string[] = [];
    let showRows!: (rows: string) => void;
    let press!: () => void;
    function Rows() {
      const [rows, setRows] = React.useState('none');
      showRows = setRows;
      const [, setValue] = useControllableState<string>({
        controlled: true,
        prop: undefined,
        onChange: (value) => calls.push(`${rows}:${value}`),
      });
      press = () => setValue('alice');
      return <div data-testid="rows">{rows}</div>;
    }
    const { getByTestId } = render(<Rows />);
    // Microtasks run after the commit and before React's next task; act() would run every effect first.
    const observer = new MutationObserver(() => press());
    observer.observe(getByTestId('rows'), { childList: true, characterData: true, subtree: true });
    const environment = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
    environment.IS_REACT_ACT_ENVIRONMENT = false;
    try {
      showRows('loaded');
      await vi.waitFor(() => expect(calls).toHaveLength(1));
    } finally {
      environment.IS_REACT_ACT_ENVIRONMENT = true;
      observer.disconnect();
    }
    expect(calls).toEqual(['loaded:alice']);
  });

  it('SPL row 3: an uncontrolled change calls the newest onChange once with the new value', () => {
    const older = vi.fn();
    const newest = vi.fn();
    const { result, rerender } = renderHook(
      ({ onChange }) => useControllableState({ defaultProp: 'a', onChange }),
      { initialProps: { onChange: older } }
    );

    act(() => {
      result.current[1]('b');
      rerender({ onChange: newest });
    });
    expect(result.current[0]).toBe('b');
    expect(newest).toHaveBeenCalledExactlyOnceWith('b');
    expect(older).not.toHaveBeenCalled();
  });

  it.each([
    { mode: 'controlled', props: { prop: 'a' } },
    { mode: 'uncontrolled', props: { defaultProp: 'a' } },
  ])('SPL row 4: the $mode setter stays the same across renders', ({ props }) => {
    const { result, rerender } = renderHook(() =>
      useControllableState<string>({ ...props, onChange: () => {} })
    );
    const first = result.current[1];
    rerender();
    expect(result.current[1]).toBe(first);
  });

  it('SPL row 5: renders on the server without a warning', async () => {
    // react-dom has no type declarations in this workspace.
    const { renderToString } = await vi.importActual<{
      renderToString: (element: React.ReactElement) => string;
    }>('react-dom/server');
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    function Value() {
      const [value] = useControllableState({ defaultProp: 'a', onChange: () => {} });
      return <p>{value}</p>;
    }
    try {
      expect(renderToString(<Value />)).toBe('<p>a</p>');
      expect(error).not.toHaveBeenCalled();
      expect(warn).not.toHaveBeenCalled();
    } finally {
      error.mockRestore();
      warn.mockRestore();
    }
  });
});

describe('useRelativePosition', () => {
  // A 1280x720 browser window on a 2560x1440 monitor.
  beforeEach(() => {
    vi.spyOn(Dimensions, 'get').mockImplementation((dim) =>
      dim === 'window'
        ? { width: 1280, height: 720, scale: 1, fontScale: 1 }
        : { width: 2560, height: 1440, scale: 1, fontScale: 1 }
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const args = {
    side: 'bottom' as const,
    align: 'end' as const,
    sideOffset: 4,
    alignOffset: 0,
    avoidCollisions: true,
    contentLayout: { x: 0, y: 0, width: 256, height: 300 },
  };

  it('positions content absolutely beside its trigger', () => {
    const { result } = renderHook(() =>
      useRelativePosition({
        ...args,
        triggerPosition: { pageX: 1000, pageY: 100, width: 80, height: 40 },
      })
    );
    expect(result.current).toMatchObject({
      position: 'absolute',
      top: 144,
      left: 824,
    });
  });

  it('keeps content inside the web window, not the monitor', () => {
    const { result } = renderHook(() =>
      useRelativePosition({
        ...args,
        triggerPosition: { pageX: 1000, pageY: 600, width: 80, height: 40 },
      })
    );
    // Below would end at 944, past the window's 720, so it opens above: 600 - 4 - 300. In the monitor's 1440 it would fit below, at 644.
    expect(result.current).toMatchObject({ position: 'absolute', top: 296 });
  });

  it("one content's position does not change another's", () => {
    const first = renderHook(() =>
      useRelativePosition({
        ...args,
        triggerPosition: { pageX: 1000, pageY: 100, width: 80, height: 40 },
      })
    );
    const second = renderHook(() =>
      useRelativePosition({
        ...args,
        triggerPosition: { pageX: 1000, pageY: 600, width: 80, height: 40 },
      })
    );
    expect(first.result.current).toMatchObject({
      position: 'absolute',
      top: 144,
      left: 824,
    });
    expect(second.result.current).toMatchObject({ top: 296 });
    expect(first.result.current).not.toBe(second.result.current);
  });

  it.each([
    { name: 'opens above when it does not fit below and fits above', pageY: 400, top: 96 },
    { name: 'stays below when it fits exactly', pageY: 376, top: 420 },
    { name: 'opens above when the space above fits exactly', pageY: 400, top: 0,
      overrides: { contentLayout: { ...args.contentLayout, height: 396 } } },
    { name: 'keeps the asked-for side, clamped, when neither side fits', pageY: 200, top: 120,
      overrides: { contentLayout: { ...args.contentLayout, height: 600 } } },
    { name: 'a top overlay opens below when it does not fit above and fits below', pageY: 50, top: 94,
      overrides: { side: 'top' as const } },
    { name: 'a top overlay stays above when it fits', pageY: 400, top: 96, overrides: { side: 'top' as const } },
    { name: 'a top overlay keeps its side, clamped, when neither side fits', pageY: 500, top: 0,
      overrides: { side: 'top' as const, contentLayout: { ...args.contentLayout, height: 600 } } },
    { name: 'never flips with avoidCollisions off', pageY: 600, top: 644, overrides: { avoidCollisions: false } },
  ])('$name', ({ pageY, overrides, top }) => {
    const { result } = renderHook(() => useRelativePosition({
      ...args,
      ...overrides,
      triggerPosition: { pageX: 1000, pageY, width: 80, height: 40 },
    }));
    expect(result.current).toMatchObject({ top });
  });

  it('counts the bottom inset as space it cannot use', () => {
    const triggerPosition = { pageX: 1000, pageY: 340, width: 80, height: 40 };
    const withInsets = renderHook(() => useRelativePosition({
      ...args, triggerPosition, insets: { top: 0, bottom: 100, left: 0, right: 0 },
    }));
    const withoutInsets = renderHook(() => useRelativePosition({ ...args, triggerPosition }));
    expect(withInsets.result.current).toMatchObject({ top: 36 });
    expect(withoutInsets.result.current).toMatchObject({ top: 384 });
  });

  it('counts the top inset as space it cannot use', () => {
    const triggerPosition = { pageX: 1000, pageY: 350, width: 80, height: 40 };
    const withInsets = renderHook(() => useRelativePosition({
      ...args, side: 'top', triggerPosition, insets: { top: 120, bottom: 0, left: 0, right: 0 },
    }));
    const withoutInsets = renderHook(() => useRelativePosition({ ...args, side: 'top', triggerPosition }));
    expect(withInsets.result.current).toMatchObject({ top: 394 });
    expect(withoutInsets.result.current).toMatchObject({ top: 46 });
  });

  it('drops its style when disablePositioningStyle turns true, with nothing else changed', () => {
    const triggerPosition = { pageX: 1000, pageY: 100, width: 80, height: 40 };
    const { result, rerender } = renderHook(
      ({ off }) => useRelativePosition({ ...args, triggerPosition, disablePositioningStyle: off }),
      { initialProps: { off: false } },
    );
    expect(result.current).toMatchObject({ top: 144 });
    rerender({ off: true });
    expect(result.current).toEqual({});
  });

  it('is hidden until the trigger and content are measured', () => {
    const { result } = renderHook(() =>
      useRelativePosition({ ...args, triggerPosition: null })
    );
    expect(result.current).toMatchObject({
      opacity: 0,
      position: 'absolute',
    });
  });
});

describe('measureTrigger', () => {
  it('on web reads the trigger box from measureInWindow, not measure', () => {
    const measure = vi.fn();
    const node = {
      measure,
      measureInWindow: vi.fn((cb: (x: number, y: number, width: number, height: number) => void) =>
        cb(10, 20, 30, 40)
      ),
    } as unknown as View;
    const onMeasure = vi.fn();

    measureTrigger(node, onMeasure);

    expect(onMeasure).toHaveBeenCalledWith({ pageX: 10, pageY: 20, width: 30, height: 40 });
    expect(measure).not.toHaveBeenCalled();
  });
});

describe('useRemeasureOnResize', () => {
  let change: () => void;
  const remove = vi.fn();
  const onMeasure = vi.fn();

  beforeEach(() => {
    remove.mockClear();
    onMeasure.mockClear();
    vi.spyOn(Dimensions, 'addEventListener').mockImplementation((_type, handler) => {
      change = () => handler({ window: Dimensions.get('window'), screen: Dimensions.get('screen') });
      return { remove } as unknown as ReturnType<typeof Dimensions.addEventListener>;
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  function Harness({ open }: { open: boolean }) {
    const ref = React.useRef<View>(null);
    useRemeasureOnResize(open, () => ref.current, onMeasure);
    return <View ref={ref} testID="trigger" />;
  }

  it('H1: does not subscribe while closed', () => {
    render(<Harness open={false} />);
    expect(Dimensions.addEventListener).not.toHaveBeenCalled();
  });

  it('H2: measures the new trigger box on each change while open', () => {
    const { getByTestId, rerender } = render(<Harness open={false} />);
    const measureInWindow = vi.fn()
      .mockImplementationOnce((cb) => cb(10, 20, 30, 40))
      .mockImplementationOnce((cb) => cb(50, 60, 70, 80));
    Object.assign(getByTestId('trigger'), { measureInWindow });
    rerender(<Harness open />);
    expect(Dimensions.addEventListener).toHaveBeenCalledWith('change', expect.any(Function));
    expect(measureInWindow).not.toHaveBeenCalled();

    act(change);
    expect(onMeasure).toHaveBeenCalledWith({ pageX: 10, pageY: 20, width: 30, height: 40 });
    act(change);
    expect(measureInWindow).toHaveBeenCalledTimes(2);
    expect(onMeasure).toHaveBeenLastCalledWith({ pageX: 50, pageY: 60, width: 70, height: 80 });
  });

  it('H3: removes the listener on close and ignores a late change', () => {
    const { getByTestId, rerender } = render(<Harness open />);
    const measureInWindow = vi.fn();
    Object.assign(getByTestId('trigger'), { measureInWindow });
    rerender(<Harness open={false} />);
    expect(remove).toHaveBeenCalledTimes(1);
    act(change);
    expect(measureInWindow).not.toHaveBeenCalled();
  });

  it('H4: removes the listener when unmounted while open', () => {
    const { unmount } = render(<Harness open />);
    unmount();
    expect(remove).toHaveBeenCalledTimes(1);
  });

  it('H5: adds and removes one listener per open', () => {
    const { rerender } = render(<Harness open />);
    rerender(<Harness open />);
    expect(Dimensions.addEventListener).toHaveBeenCalledTimes(1);
    rerender(<Harness open={false} />);
    rerender(<Harness open />);
    expect(Dimensions.addEventListener).toHaveBeenCalledTimes(2);
    rerender(<Harness open={false} />);
    expect(remove).toHaveBeenCalledTimes(2);
  });

  it('H6: measures after the commit that the same resize caused', () => {
    let layoutX = 10;
    let setMoved: (moved: boolean) => void;

    function Mover({ moved }: { moved: boolean }) {
      React.useLayoutEffect(() => {
        layoutX = moved ? 99 : 10;
      }, [moved]);
      return null;
    }

    function Scene() {
      const [moved, updateMoved] = React.useState(false);
      setMoved = updateMoved;
      return (
        <>
          <Mover moved={moved} />
          <Harness open />
        </>
      );
    }

    const { getByTestId } = render(<Scene />);
    Object.assign(getByTestId('trigger'), {
      measureInWindow: vi.fn((cb) => cb(layoutX, 0, 1, 1)),
    });

    act(() => {
      change();
      setMoved(true);
    });
    expect(onMeasure).toHaveBeenLastCalledWith({ pageX: 99, pageY: 0, width: 1, height: 1 });
  });

  it('H7: keeps the last box when the resize hides the trigger', () => {
    const { getByTestId } = render(<Harness open />);
    const measureInWindow = vi.fn()
      .mockImplementationOnce((cb) => cb(0, 0, 0, 0))
      .mockImplementationOnce((cb) => cb(50, 60, 70, 80));
    Object.assign(getByTestId('trigger'), { measureInWindow });

    act(change);
    expect(onMeasure).not.toHaveBeenCalled();
    expect(measureInWindow).toHaveBeenCalledTimes(1);
    act(change);
    expect(onMeasure).toHaveBeenCalledTimes(1);
    expect(onMeasure).toHaveBeenCalledWith({ pageX: 50, pageY: 60, width: 70, height: 80 });
  });
});
