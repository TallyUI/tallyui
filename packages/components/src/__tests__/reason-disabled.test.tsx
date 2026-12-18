import { expect, it } from 'vitest';
import { clearReasonDisabled, markReasonDisabled, reasonDisabledProps } from '../lib/reason-disabled';

it('RD1: the control carries its reason, description and stable web ref', () => {
  expect(reasonDisabledProps('Why', 'h1')).toEqual({
    ref: markReasonDisabled,
    'aria-disabled': true,
    accessibilityHint: 'Why',
    'aria-describedby': 'h1',
  });
});

it('RD2: the web node is aria-disabled with the default cursor', () => {
  const div = document.createElement('div');
  markReasonDisabled(div);
  expect(div.getAttribute('aria-disabled')).toBe('true');
  expect(div.style.cursor).toBe('default');
});

it('RD3: the ref accepts null and non-HTMLElement nodes', () => {
  expect(() => markReasonDisabled(null)).not.toThrow();
  expect(() => markReasonDisabled({})).not.toThrow();
});

it('RD4: clearing a marked node removes aria-disabled and the inline cursor and accepts null and non-HTMLElement nodes', () => {
  const div = document.createElement('div');
  markReasonDisabled(div);
  clearReasonDisabled(div);
  expect(div.hasAttribute('aria-disabled')).toBe(false);
  expect(div.style.cursor).toBe('');
  expect(() => clearReasonDisabled(null)).not.toThrow();
  expect(() => clearReasonDisabled({})).not.toThrow();
});
