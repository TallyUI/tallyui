import * as React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { RegisterPicker, type RegisterPickerRegister } from '../register/register-picker';

vi.mock('react-native', async (importOriginal) => {
  const rn = await importOriginal<typeof import('react-native')>();
  const withClass = (Base: React.ElementType) => React.forwardRef((props: { className?: string }, ref) =>
    <Base {...props} ref={ref} dataSet={{ class: props.className }} />);
  return { ...rn, View: withClass(rn.View) };
});

afterEach(() => cleanup());

it('lists every register and picks on tap', () => {
  const onPick = vi.fn();
  render(
    <RegisterPicker
      registers={[
        { id: 'front', name: 'Front' },
        { id: 'back', name: 'Back office' },
      ]}
      onPick={onPick}
    />,
  );
  expect(screen.getByText('Front')).toBeTruthy();
  expect(screen.getByText('Back office')).toBeTruthy();
  for (const id of ['front', 'back']) {
    expect(screen.getByTestId(`register-picker-row-${id}`).querySelectorAll('svg polyline')).toHaveLength(1);
  }
  fireEvent.click(screen.getByTestId('register-picker-row-back'));
  expect(onPick).toHaveBeenCalledWith('back');
});

it('says so when there are no registers to choose', () => {
  render(<RegisterPicker registers={[]} onPick={vi.fn()} />);
  expect(screen.getByTestId('register-picker-empty')).toBeTruthy();
});

const openedAt = '2026-12-11T15:12:00Z';
const closedAt = '2026-12-10T22:00:00Z';
const time = new Date(openedAt).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
const date = new Date(closedAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });

it.each<[Partial<RegisterPickerRegister>, string, string?]>([
  [{ status: 'open', openedAt, actor: 'Brenda' }, `Open since ${time} · Brenda`, 'bg-success'],
  [{ status: 'open', openedAt: Date.parse(openedAt) }, `Open since ${time}`],
  [{ status: 'open', actor: 'Brenda' }, 'Open · Brenda'],
  [{ status: 'counting', actor: 'Sam' }, 'Counting · Sam', 'bg-warning'],
  [{ status: 'closed', actor: 'Sam', lastClosure: { number: 41, closedAt } }, `Closed · last closure #41, ${date}`, 'bg-muted-foreground'],
  [{ status: 'closed', lastClosure: { number: 41 } }, 'Closed · last closure #41'],
  [{ status: 'closed' }, 'Closed'],
  [{}, 'Not opened'],
])('renders %j as %s', (state, expected, tone) => {
  render(<RegisterPicker registers={[{ id: 'front', name: 'Front', ...state }]} onPick={vi.fn()} />);
  expect(screen.getByTestId('register-picker-row-front-status').textContent).toBe(expected);
  if (tone) expect(screen.getByTestId('register-picker-row-front-dot').getAttribute('data-class')).toContain(tone);
  if (!state.status) expect(screen.queryByTestId('register-picker-row-front-dot')).toBeNull();
});
