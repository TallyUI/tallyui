import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { Checkbox } from '../ui/checkbox';

// jsdom drops NativeWind classes; this mirrors the checkbox's (a Pressable) as its data-class.
vi.mock('react-native', async (importOriginal) => {
  const rn = await importOriginal<typeof import('react-native')>();
  return { ...rn, Pressable: (props: React.ComponentProps<typeof rn.Pressable>) => <rn.Pressable {...props}
    {...(props.testID === 'c' && { dataSet: { class: props.className ?? '' } })} /> };
});

const matchMedia = window.matchMedia;

// jsdom has no matchMedia, which usePointer reads as a coarse pointer; this stub is a mouse.
function finePointer() {
  window.matchMedia = vi.fn((media: string) => ({
    media, matches: media === '(pointer: fine)' || media === '(hover: hover)',
    addEventListener: vi.fn(), removeEventListener: vi.fn(),
  }) as unknown as MediaQueryList);
}

afterEach(() => {
  cleanup();
  window.matchMedia = matchMedia;
});

it('indeterminate shows a minus, reads mixed and checks on press', () => {
  const fn = vi.fn();
  render(<Checkbox indeterminate checked={false} onCheckedChange={fn} testID="c" />);
  const checkbox = screen.getByTestId('c');
  expect(checkbox.textContent).toBe('−');
  expect(checkbox.getAttribute('aria-checked')).toBe('mixed');
  fireEvent.click(checkbox);
  expect(fn).toHaveBeenCalledWith(true);
});

it('renders a square 44 target band under a coarse pointer', () => {
  render(<Checkbox checked={false} onCheckedChange={() => {}} testID="c" />);
  const band = screen.getByTestId('min-target-band');
  expect(screen.getByTestId('c').contains(band)).toBe(true);
  const style = (band.firstElementChild as HTMLElement).style;
  expect(style.minWidth).toBe('44px');
  expect(style.minHeight).toBe('44px');
});

it('renders no band under a fine pointer', () => {
  finePointer();
  render(<Checkbox checked={false} onCheckedChange={() => {}} testID="c" />);
  expect(screen.queryByTestId('min-target-band')).toBeNull();
});

it('an indeterminate box is filled', () => {
  render(<Checkbox indeterminate checked={false} onCheckedChange={() => {}} testID="c" />);
  expect(screen.getByTestId('c').dataset.class?.split(' ')).toContain('bg-primary');
});
