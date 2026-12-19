import { renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useIsPhone } from '../lib/use-is-phone';

const innerHeight = window.innerHeight;
function setInnerHeight(value: number) {
  Object.defineProperty(window, 'innerHeight', { configurable: true, writable: true, value });
}

const dimensions = { width: 1280, height: 800, scale: 1, fontScale: 1 };
vi.mock('react-native', async (importOriginal) => ({
  ...await importOriginal<typeof import('react-native')>(),
  useWindowDimensions: () => dimensions,
}));

afterEach(() => setInnerHeight(innerHeight));

it.each([
  [767, 800, 800, true],
  [768, 800, 800, false],
  [1024, 800, 479, true],
  [1024, 800, 480, false],
  [1024, 300, 768, false],
  [1024, 800, 400, true],
] as const)('BP: %ix%i (layout height %i) is phone=%s', (width, visualHeight, layoutHeight, expectedPhone) => {
  Object.assign(dimensions, { width, height: visualHeight });
  setInnerHeight(layoutHeight);
  const { result } = renderHook(useIsPhone);
  expect(result.current).toBe(expectedPhone);
});
