import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Progress, type ProgressProps } from '../ui/progress';

afterEach(cleanup);

const draw = (props: ProgressProps) => {
  render(<Progress testID="bar" {...props} />);
  const root = screen.getByTestId('bar');
  return { root, transform: (root.firstElementChild as HTMLElement).style.transform };
};

describe('Progress', () => {
  it('announces its value and draws it out of 100 by default', () => {
    const { root, transform } = draw({ value: 25 });
    expect(root.getAttribute('aria-valuenow')).toBe('25');
    expect(root.getAttribute('aria-valuemax')).toBe('100');
    expect(transform).toBe('translateX(-75%)');
  });

  it('scales the bar by max', () => {
    const { root, transform } = draw({ value: 3, max: 5 });
    expect(root.getAttribute('aria-valuenow')).toBe('3');
    expect(root.getAttribute('aria-valuemax')).toBe('5');
    expect(transform).toBe('translateX(-40%)');
  });

  it.each([null, undefined])('stays indeterminate for %s', (value) => {
    const { root, transform } = draw({ value });
    expect(root.hasAttribute('aria-valuenow')).toBe(false);
    expect(transform).toBe('translateX(-100%)');
  });

  it.each([[9, '5', 'translateX(-0%)'], [-2, '0', 'translateX(-100%)'], [NaN, '0', 'translateX(-100%)']])(
    'keeps %s within the bar', (value, now, expected) => {
      const { root, transform } = draw({ value, max: 5 });
      expect(root.getAttribute('aria-valuenow')).toBe(now);
      expect(transform).toBe(expected);
    });
});
