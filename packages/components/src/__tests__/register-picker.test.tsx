import * as React from 'react';
import { ScrollView } from 'react-native';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../i18n';
import { RegisterPicker, type RegisterPickerRegister } from '../register/register-picker';
import { ScaleProvider } from '../scale/scale-provider';
import { Button } from '../ui/button';
import { findFiber } from './fiber';

let dimensions = { width: 0, height: 0, scale: 1, fontScale: 1 };
vi.mock('react-native', async (importOriginal) => {
  const rn = await importOriginal<typeof import('react-native')>();
  const withClass = (Base: React.ElementType) => React.forwardRef((props: { className?: string }, ref) =>
    <Base {...props} ref={ref} dataSet={{ class: props.className }} />);
  return { ...rn, useWindowDimensions: () => dimensions, View: withClass(rn.View), Text: withClass(rn.Text), Pressable: withClass(rn.Pressable) };
});

afterEach(() => { cleanup(); dimensions = { width: 0, height: 0, scale: 1, fontScale: 1 }; });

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

it("RP-C: each row's chevron is v2's default icon, 4.5 spacing units (18 Regular, 22.5 Spacious)", () => {
  const registers = [{ id: 'front', name: 'Front' }, { id: 'back', name: 'Back office' }];
  for (const [scale, width] of [[undefined, '18'], ['spacious', '22.5']] as const) {
    const picker = <RegisterPicker registers={registers} onPick={vi.fn()} />;
    render(scale ? <ScaleProvider scale={scale}>{picker}</ScaleProvider> : picker);
    for (const { id } of registers) {
      const row = screen.getByTestId(`register-picker-row-${id}`);
      expect(row.querySelector('svg')?.getAttribute('width')).toBe(width);
    }
    cleanup();
  }
});

it('draws flush, with no card or title, and asks which register this is', () => {
  const registers = [{ id: 'front', name: 'Front' }, { id: 'back', name: 'Back office' }];
  render(<RegisterPicker registers={registers} onPick={vi.fn()} />);
  expect(screen.queryByText('Choose a register')).toBeNull();
  expect(screen.queryByText('Choose register')).toBeNull();
  const prompt = screen.getByTestId('register-picker-prompt');
  expect(prompt.textContent).toBe('Which register is this device at?');
  const row = screen.getByTestId('register-picker-row-front');
  expect(prompt.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  const classes = screen.getByTestId('register-picker').getAttribute('data-class') ?? '';
  expect(classes).not.toMatch(/(?:^|\s)(?:rounded|border|shadow)(?:-|\s|$)/);
});

it('RP1 renders the muted prompt at base size with pt-3', () => {
  render(<RegisterPicker registers={[{ id: 'front', name: 'Front' }]} onPick={vi.fn()} />);
  const classes = screen.getByTestId('register-picker-prompt').getAttribute('data-class') ?? '';
  expect(classes.split(' ')).toContain('pt-3');
  expect(classes.split(' ')).toContain('text-muted-foreground');
  expect(classes).not.toMatch(/(?:^|\s)text-sm(?:\s|$)/);
  expect(classes).not.toMatch(/(?:^|\s)pt-2(?:\s|$)/);
});

it('forwards className to its root View', () => {
  render(<RegisterPicker registers={[{ id: 'front', name: 'Front' }]} onPick={vi.fn()} className="flex-1" />);
  expect(screen.getByTestId('register-picker').getAttribute('data-class')?.split(' ')).toContain('flex-1');
});

it('gives the scroll area no zero flex-basis when the host passes no className', () => {
  // The docs example renders the picker with no className.
  render(<RegisterPicker registers={[]} unreachable onPick={vi.fn()} />);
  expect(screen.getByTestId('register-picker').getAttribute('data-class')).toBeNull();
  const node = screen.getByTestId('register-picker').firstElementChild!;
  const scrollView = findFiber(node, (fiber) => fiber.type === ScrollView);
  expect(scrollView).toBeDefined();
  const classes = (scrollView?.memoizedProps?.className as string).split(' ');
  expect(classes).not.toContain('flex-1');
  expect(classes).toContain('flex-grow');
});

it('centres the unreachable gate card in the picker', () => {
  render(<RegisterPicker registers={[]} unreachable onPick={vi.fn()} />);
  const node = screen.getByTestId('register-picker').firstElementChild!;
  const scrollView = findFiber(node, (fiber) => fiber.type === ScrollView);
  expect(scrollView).toBeDefined();
  expect(scrollView?.memoizedProps?.className).toBe('flex-grow');
  expect(scrollView?.memoizedProps?.contentContainerClassName).toBe('flex-grow justify-center');
});

it('centres the no-registers empty state in the picker', () => {
  render(<RegisterPicker registers={[]} onPick={vi.fn()} />);
  const node = screen.getByTestId('register-picker').firstElementChild!;
  const scrollView = findFiber(node, (fiber) => fiber.type === ScrollView);
  expect(scrollView).toBeDefined();
  expect(scrollView?.memoizedProps?.className).toBe('flex-grow');
  expect(scrollView?.memoizedProps?.contentContainerClassName).toBe('flex-grow justify-center');
});

it('keeps the register rows top-aligned', () => {
  const registers = [{ id: 'front', name: 'Front' }, { id: 'back', name: 'Back office' }];
  render(<RegisterPicker registers={registers} onPick={vi.fn()} />);
  const node = screen.getByTestId('register-picker').firstElementChild!;
  const scrollView = findFiber(node, (fiber) => fiber.type === ScrollView);
  expect(scrollView).toBeDefined();
  expect(scrollView?.memoizedProps?.className).toBe('flex-grow');
  expect(scrollView?.memoizedProps?.contentContainerClassName).toBeUndefined();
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

it('draws the register name in medium weight', () => {
  render(<RegisterPicker registers={[{ id: 'front', name: 'Front' }]} onPick={vi.fn()} />);
  expect(screen.getByText('Front').getAttribute('data-class')).toContain('font-medium');
});

it('draws the status line at body size in foreground ink', () => {
  const registers: RegisterPickerRegister[] = [
    { id: 'front', name: 'Front', status: 'open' },
    { id: 'back', name: 'Back office' },
  ];
  render(<RegisterPicker registers={registers} onPick={vi.fn()} />);
  const status = screen.getByTestId('register-picker-row-front-status');
  const dot = status.querySelector('[aria-hidden]')?.getAttribute('data-class')?.split(' ');
  expect(dot).toContain('size-2');
  expect(dot).not.toContain('size-1.5');
  const label = status.lastElementChild?.getAttribute('data-class')?.split(' ');
  expect(label).toEqual(expect.arrayContaining(['text-sm', 'text-foreground']));
  expect(label).not.toContain('text-xs');
  expect(screen.getByText('Not opened').getAttribute('data-class')?.split(' ')).toEqual(expect.arrayContaining(['text-sm', 'text-foreground']));
});

it('says so when there are no registers to choose', () => {
  render(<RegisterPicker registers={[]} onPick={vi.fn()} />);
  expect(screen.getByTestId('register-picker-empty')).toBeTruthy();
  expect(screen.getByTestId('register-picker-empty').textContent).toBe('No registers are set up for this store yet.');
});

it('draws the empty list as a card with the register glyph', () => {
  render(<RegisterPicker registers={[]} onPick={vi.fn()} />);
  expect(screen.getByTestId('register-picker-empty').querySelectorAll('svg')).toHaveLength(1);
  expect(screen.getByTestId('register-picker-empty-title').textContent).toBe('No registers are set up for this store yet.');
});

it('draws the unreachable gate card instead of the rows', () => {
  const registers = [{ id: 'front', name: 'Front' }, { id: 'back', name: 'Back office' }];
  const onRetry = vi.fn();
  const onOpenGuide = vi.fn();
  render(<RegisterPicker registers={registers} onPick={vi.fn()} unreachable switchHint onRetry={onRetry} onOpenGuide={onOpenGuide} />);
  expect(screen.getByTestId('register-picker-unreachable-title').textContent).toBe("Can't reach this store's registers");
  expect(screen.getByTestId('register-picker-unreachable-description').textContent).toBe('Check the connection, then try again.');
  expect(screen.queryByTestId('register-picker-prompt')).toBeNull();
  expect(screen.queryAllByTestId(/^register-picker-row-/)).toHaveLength(0);
  expect(screen.queryByTestId('register-picker-switch-hint')).toBeNull();
  expect(screen.queryByTestId('register-picker-empty')).toBeNull();
  const retry = screen.getByTestId('register-picker-unreachable-retry');
  expect(retry.textContent).toBe('Try again');
  fireEvent.click(retry);
  expect(onRetry).toHaveBeenCalledTimes(1);
  const guide = screen.getByTestId('register-picker-unreachable-guide');
  expect(guide.getAttribute('role')).toBe('link');
  expect(guide.textContent).toBe('Register guide');
  expect(guide.querySelector('svg')).toBeTruthy();
  fireEvent.click(guide);
  expect(onOpenGuide).toHaveBeenCalledTimes(1);
});

it('leaves out the retry and guide controls it has no callback for', () => {
  render(<RegisterPicker registers={[]} onPick={vi.fn()} unreachable />);
  expect(screen.getByTestId('register-picker-unreachable')).toBeTruthy();
  expect(screen.queryByTestId('register-picker-unreachable-retry')).toBeNull();
  expect(screen.queryByTestId('register-picker-unreachable-guide')).toBeNull();
});

const openedAt = '2026-12-11T15:12:00Z';
const closedAt = '2026-12-10T22:00:00Z';
const time = new Date(openedAt).toLocaleTimeString('en', { hour: 'numeric', minute: '2-digit' });
const date = new Date(closedAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
const closedTime = new Date(closedAt).toLocaleTimeString('en', { hour: 'numeric', minute: '2-digit' });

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
  [{ status: 'closed', actor: 'Sam', lastClosure: { number: 41, closedAt } }, `Closed · last closure #41, ${date}, ${closedTime}`, 'bg-muted-foreground'],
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

it('formats the last closure date in the app language', () => {
  const registers: RegisterPickerRegister[] = [{ id: 'front', name: 'Front', status: 'closed', lastClosure: { number: 41, closedAt } }];
  render(<I18nProvider locale="de"><RegisterPicker registers={registers} onPick={vi.fn()} /></I18nProvider>);
  const options = { day: 'numeric', month: 'short' } as const;
  const label = screen.getByTestId('register-picker-row-front-status').textContent;
  expect(label).toContain(`Closed · last closure #41, ${new Intl.DateTimeFormat('de', options).format(new Date(closedAt))},`);
  expect(label).not.toContain(new Intl.DateTimeFormat('en', options).format(new Date(closedAt)));
  expect(label?.endsWith(`, ${new Date(closedAt).toLocaleTimeString('de', { hour: 'numeric', minute: '2-digit' })}`)).toBe(true);
});

it('the open-since time follows the app language', () => {
  const registers: RegisterPickerRegister[] = [{ id: 'front', name: 'Front', status: 'open', openedAt }];
  render(<I18nProvider locale="de"><RegisterPicker registers={registers} onPick={vi.fn()} /></I18nProvider>);
  const label = screen.getByTestId('register-picker-row-front-status').textContent;
  expect(label).toBe(`Open since ${new Date(openedAt).toLocaleTimeString('de', { hour: 'numeric', minute: '2-digit' })}`);
});

it('the status line follows the locale', () => {
  render(
    <I18nProvider locale="fr" resources={{ fr: { 'register.status_counting': 'Comptage', 'register.status_line': '{detail} – {status}' } }}>
      <RegisterPicker registers={[{ id: 'front', name: 'Front', status: 'counting', actor: 'Sam' }]} onPick={vi.fn()} />
    </I18nProvider>,
  );
  expect(screen.getByTestId('register-picker-row-front-status').textContent).toBe('Sam – Comptage');
});

function finePointer() {
  window.matchMedia = vi.fn((media: string) => ({
    media, matches: media === '(pointer: fine)' || media === '(hover: hover)',
    addEventListener: vi.fn(), removeEventListener: vi.fn(),
  }) as unknown as MediaQueryList);
}

describe('unreachable gate control heights', () => {
  it('RG1: under a coarse pointer Try again is min-h-11 and Register guide is h-11', () => {
    render(<RegisterPicker registers={[]} onPick={vi.fn()} unreachable onRetry={vi.fn()} onOpenGuide={vi.fn()} />);
    const retry = screen.getByTestId('register-picker-unreachable-retry');
    const guide = screen.getByTestId('register-picker-unreachable-guide');
    const retryClass = findFiber(retry, (f) => f.type === Button)?.memoizedProps?.className;
    const guideClass = findFiber(guide, (f) => f.type === Button)?.memoizedProps?.className;
    expect(retryClass).toMatch(/\bmin-h-11\b/);
    expect(guideClass).toMatch(/\bh-11\b/);
    expect(guideClass).not.toContain('h-auto');
    expect(guideClass).not.toMatch(/\bpy-0\b/);
  });

  it('RG2: under a fine pointer Try again keeps Button sm height and Register guide is text height', () => {
    const matchMedia = window.matchMedia;
    try {
      finePointer();
      render(<RegisterPicker registers={[]} onPick={vi.fn()} unreachable onRetry={vi.fn()} onOpenGuide={vi.fn()} />);
      const retry = screen.getByTestId('register-picker-unreachable-retry');
      const guide = screen.getByTestId('register-picker-unreachable-guide');
      const retryClass = findFiber(retry, (f) => f.type === Button)?.memoizedProps?.className;
      const guideClass = findFiber(guide, (f) => f.type === Button)?.memoizedProps?.className;
      if (retryClass !== undefined) expect(retryClass).not.toMatch(/\bmin-h-11\b/);
      expect(guideClass).toContain('h-auto');
      expect(guideClass).toMatch(/\bpy-0\b/);
      expect(guideClass).not.toMatch(/\bh-11\b/);
    } finally {
      window.matchMedia = matchMedia;
    }
  });
});

it.each([[1280, 800], [390, 844]])("R5 a register of a store in another currency says so and cannot be chosen, the others can (%i x %i)", (width, height) => {
  dimensions = { width, height, scale: 1, fontScale: 1 };
  const onPick = vi.fn();
  render(<RegisterPicker onPick={onPick} registers={[
    { id: 'other', name: 'Paris', status: 'open', actor: 'Ana', currencyMismatch: 'other' },
    { id: 'unknown', name: 'Lyon', status: 'closed', lastClosure: { number: 4 }, currencyMismatch: 'unknown' },
    { id: 'front', name: 'Front', status: 'closed', lastClosure: { number: 4 } },
  ]} />);
  const row = (id: string) => screen.getByTestId(`register-picker-row-${id}`);
  expect(row('other').textContent).toBe("ParisAnother store's currency");
  expect(row('other').querySelector('svg')).toBeNull();
  expect(row('other').getAttribute('aria-disabled')).toBe('true');
  fireEvent.click(row('other'));
  expect(onPick).not.toHaveBeenCalled();
  expect(row('unknown').textContent).toBe(row('front').textContent?.replace('Front', 'Lyon'));
  for (const id of ['unknown', 'front']) {
    expect(row(id).querySelector('svg')).not.toBeNull();
    expect(row(id).getAttribute('aria-disabled')).toBeNull();
    fireEvent.click(row(id));
    expect(onPick).toHaveBeenLastCalledWith(id);
  }
});
