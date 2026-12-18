import * as React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { I18nProvider } from '../i18n';
import { RegisterPicker, type RegisterPickerRegister } from '../register/register-picker';

vi.mock('react-native', async (importOriginal) => {
  const rn = await importOriginal<typeof import('react-native')>();
  const withClass = (Base: React.ElementType) => React.forwardRef((props: { className?: string }, ref) =>
    <Base {...props} ref={ref} dataSet={{ class: props.className }} />);
  return { ...rn, View: withClass(rn.View), Pressable: withClass(rn.Pressable) };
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

it('draws flush, with no card or title, and asks which register this is', () => {
  const registers = [{ id: 'front', name: 'Front' }, { id: 'back', name: 'Back office' }];
  render(<RegisterPicker registers={registers} onPick={vi.fn()} />);
  expect(screen.queryByText('Choose a register')).toBeNull();
  const prompt = screen.getByTestId('register-picker-prompt');
  expect(prompt.textContent).toBe('Which register is this device at?');
  const row = screen.getByTestId('register-picker-row-front');
  expect(prompt.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  const classes = screen.getByTestId('register-picker').getAttribute('data-class') ?? '';
  expect(classes).not.toMatch(/(?:^|\s)(?:rounded|border|shadow)(?:-|\s|$)/);
});

it('forwards className to its root View', () => {
  render(<RegisterPicker registers={[{ id: 'front', name: 'Front' }]} onPick={vi.fn()} className="flex-1" />);
  expect(screen.getByTestId('register-picker').getAttribute('data-class')?.split(' ')).toContain('flex-1');
});

it('shows the switch footnote under the rows only when asked', () => {
  const registers = [{ id: 'front', name: 'Front' }, { id: 'back', name: 'Back office' }];
  const { rerender } = render(<RegisterPicker registers={registers} onPick={vi.fn()} />);
  expect(screen.queryByTestId('register-picker-switch-hint')).toBeNull();
  rerender(<RegisterPicker registers={registers} onPick={vi.fn()} switchHint />);
  const hint = screen.getByTestId('register-picker-switch-hint');
  expect(hint.textContent).toBe('Change it later from your avatar · Switch register.');
  const row = screen.getByTestId('register-picker-row-back');
  expect(row.compareDocumentPosition(hint) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

it('has no prompt or footnote when there are no registers', () => {
  render(<RegisterPicker registers={[]} onPick={vi.fn()} switchHint />);
  expect(screen.queryByTestId('register-picker-prompt')).toBeNull();
  expect(screen.queryByTestId('register-picker-switch-hint')).toBeNull();
  expect(screen.getByTestId('register-picker-empty').textContent).toBe('No registers are set up for this store yet.');
});

it('draws each register as a flush list row', () => {
  const registers: RegisterPickerRegister[] = [
    { id: 'front', name: 'Front', status: 'open' },
    { id: 'back', name: 'Back office' },
  ];
  render(<RegisterPicker registers={registers} onPick={vi.fn()} />);
  for (const { id, name } of registers) {
    const row = screen.getByTestId(`register-picker-row-${id}`);
    const classes = row.getAttribute('data-class')?.split(' ');
    expect(row.getAttribute('role')).toBe('button');
    expect(classes).toEqual(expect.arrayContaining(['border-b', 'min-h-14']));
    expect(classes).not.toContain('rounded-md');
    expect(row.lastElementChild?.querySelector('svg polyline')).toBeTruthy();
    expect(row.firstElementChild?.contains(screen.getByText(name))).toBe(true);
    expect(row.firstElementChild?.contains(screen.getByTestId(`register-picker-row-${id}-status`))).toBe(true);
  }
});

it('says so when there are no registers to choose', () => {
  render(<RegisterPicker registers={[]} onPick={vi.fn()} />);
  expect(screen.getByTestId('register-picker-empty')).toBeTruthy();
  expect(screen.getByTestId('register-picker-empty').textContent).toBe('No registers are set up for this store yet.');
});

const openedAt = '2026-12-11T15:12:00Z';
const closedAt = '2026-12-10T22:00:00Z';
const time = new Date(openedAt).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
const date = new Date(closedAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });

it.each<[Partial<RegisterPickerRegister>, string, string?]>([
  [{ status: 'open', openedAt, actor: 'Brenda' }, `Open since ${time} · Brenda`, 'bg-success'],
  [{ status: 'open', openedAt: Date.parse(openedAt) }, `Open since ${time}`],
  [{ status: 'open', actor: 'Brenda' }, 'Open · Brenda'],
  [{ status: 'open', openedAt: '', actor: 'Brenda' }, 'Open · Brenda', 'bg-success'],
  [{ status: 'open', openedAt: 'not a date' }, 'Open'],
  [{ status: 'open', openedAt: 0 }, 'Open'],
  [{ status: 'open', actor: '' }, 'Open'],
  [{ status: 'counting', actor: 'Sam' }, 'Counting · Sam', 'bg-warning'],
  [{ status: 'counting' }, 'Counting'],
  [{ status: 'closed', actor: 'Sam', lastClosure: { number: 41, closedAt } }, `Closed · last closure #41, ${date}`, 'bg-muted-foreground'],
  [{ status: 'closed', lastClosure: { number: 41 } }, 'Closed · last closure #41'],
  [{ status: 'closed', lastClosure: { number: 41, closedAt: '' } }, 'Closed · last closure #41'],
  [{ status: 'closed', lastClosure: { number: '' } }, 'Closed'],
  [{ status: 'closed', lastClosure: { number: 0 } }, 'Closed · last closure #0'],
  [{ status: 'closed' }, 'Closed'],
  [{}, 'Not opened'],
  [{ status: 'superseded' as RegisterPickerRegister['status'] }, 'Not opened'],
])('renders %j as %s', (state, expected, tone) => {
  render(<RegisterPicker registers={[{ id: 'front', name: 'Front', ...state }]} onPick={vi.fn()} />);
  expect(screen.getByTestId('register-picker-row-front-status').textContent).toBe(expected);
  if (tone) expect(screen.getByTestId('register-picker-row-front-status').querySelector('[aria-hidden]')?.getAttribute('data-class')).toContain(tone);
  if (!state.status || !['open', 'counting', 'closed'].includes(state.status)) {
    expect(screen.getByTestId('register-picker-row-front').querySelector('[data-class*="rounded-full"]')).toBeNull();
  }
});

it('the status line follows the locale', () => {
  render(
    <I18nProvider locale="fr" resources={{ fr: { 'register.status_counting': 'Comptage', 'register.status_line': '{detail} – {status}' } }}>
      <RegisterPicker registers={[{ id: 'front', name: 'Front', status: 'counting', actor: 'Sam' }]} onPick={vi.fn()} />
    </I18nProvider>,
  );
  expect(screen.getByTestId('register-picker-row-front-status').textContent).toBe('Sam – Comptage');
});
