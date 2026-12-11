import { renderHook, act } from '@testing-library/react';
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { Dimensions, type View } from 'react-native';
import { useControllableState, useRelativePosition } from '../hooks';
import { measureTrigger } from '../hooks/measure-trigger';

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
