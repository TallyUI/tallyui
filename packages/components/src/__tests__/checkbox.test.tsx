import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { Checkbox } from '../ui/checkbox';

it('indeterminate shows a minus, reads mixed and checks on press', () => {
  const fn = vi.fn();
  render(<Checkbox indeterminate checked={false} onCheckedChange={fn} testID="c" />);
  const checkbox = screen.getByTestId('c');
  expect(checkbox.textContent).toBe('−');
  expect(checkbox.getAttribute('aria-checked')).toBe('mixed');
  fireEvent.click(checkbox);
  expect(fn).toHaveBeenCalledWith(true);
});
