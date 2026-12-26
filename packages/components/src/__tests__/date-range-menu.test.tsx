import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PortalHost } from '@tallyui/primitives';
import { DateRangeMenu, type DateRangeMenuProps } from '../reports/date-range-menu';
import { renderedClasses } from './fiber';

const tablet = { width: 1024, height: 768, scale: 1, fontScale: 1 };
let dimensions = tablet;
vi.mock('react-native', async (importOriginal) => {
  const rn = await importOriginal<typeof import('react-native')>();
  return { ...rn, useWindowDimensions: () => dimensions,
    Text: (props: React.ComponentProps<typeof rn.Text>) => <rn.Text {...props} {...{ dataSet: { class: props.className ?? '' } }} /> };
});
afterEach(() => { cleanup(); dimensions = tablet; });

// 09:00 on Wednesday 11 November in Auckland, still the 10th in UTC.
const now = () => new Date('2026-11-10T20:00:00Z');
const today = { preset: 'today' as const, range: { from: '2026-11-11', to: '2026-11-11' } };
const press = (testID: string) => fireEvent.click(screen.getByTestId(testID));
const classes = (el: Element) => el.getAttribute('data-class')?.split(' ') ?? [];
const textBase = (el: Element) => {
  expect(classes(el)).toContain('text-base');
  expect(classes(el)).not.toContain('text-sm');
};

function open(value: DateRangeMenuProps['value'] = today) {
  const onChange = vi.fn();
  render(<><DateRangeMenu value={value} onChange={onChange} timezone="Pacific/Auckland" now={now} /><PortalHost /></>);
  press('reports-period');
  return onChange;
}

describe('DateRangeMenu', () => {
  it('TOGGLE-ARIA-PRESSED: preset rows and phone pills switch from Today to Yesterday', () => {
    for (const size of [tablet, { ...tablet, width: 1280, height: 800 }, { ...tablet, width: 390, height: 844 }]) {
      dimensions = size;
      const onChange = open(today);
      expect(screen.getByTestId('reports-period-today').getAttribute('aria-pressed')).toBe('true');
      expect(screen.getByTestId('reports-period-yesterday').getAttribute('aria-pressed')).toBe('false');
      expect(screen.getByTestId('reports-period-today').getAttribute('aria-selected')).toBeNull();
      expect(screen.getByTestId('reports-period-yesterday').getAttribute('aria-selected')).toBeNull();
      press('reports-period-yesterday');
      cleanup();
      open(onChange.mock.calls[0][0]);
      expect(screen.getByTestId('reports-period-today').getAttribute('aria-pressed')).toBe('false');
      expect(screen.getByTestId('reports-period-yesterday').getAttribute('aria-pressed')).toBe('true');
      expect(screen.getByTestId('reports-period-today').getAttribute('aria-selected')).toBeNull();
      expect(screen.getByTestId('reports-period-yesterday').getAttribute('aria-selected')).toBeNull();
      cleanup();
    }
  });

  it('REPORTS-PERIOD-TEXT-BASE: the trigger, rows, hint, Done and phone pills are text-base (14 px), as v2', () => {
    render(<><DateRangeMenu value={today} onChange={vi.fn()} timezone="Pacific/Auckland" now={now} /><PortalHost /></>);
    const trigger = screen.getByTestId('reports-period-preset').parentElement;
    expect(trigger).toBe(screen.getByTestId('reports-period-range').parentElement);
    textBase(trigger!);
    press('reports-period');
    textBase(within(screen.getByTestId('reports-period-yesterday')).getByText('Yesterday', { exact: true }));
    textBase(screen.getByText('Tap a day, or two days for a range.', { exact: true }));
    textBase(within(screen.getByTestId('reports-period-apply')).getByText('Done', { exact: true }));

    cleanup();
    dimensions = { width: 390, height: 844, scale: 1, fontScale: 1 };
    open();
    const pills = within(screen.getByTestId('reports-period-presets'));
    textBase(within(pills.getByTestId('reports-period-yesterday')).getByText('Yesterday', { exact: true }));
  });

  it('DATE-PRESET-SELECTED-SIZE-TEST: the selected preset row and pill are text-base, as v2', () => {
    open(today);
    const row = screen.getByTestId('reports-period-today');
    expect(row.getAttribute('aria-pressed')).toBe('true');
    expect(row.getAttribute('aria-selected')).toBeNull();
    textBase(within(row).getByText('Today', { exact: true }));

    cleanup();
    dimensions = { width: 390, height: 844, scale: 1, fontScale: 1 };
    open();
    const pills = within(screen.getByTestId('reports-period-presets'));
    const pill = pills.getByTestId('reports-period-today');
    expect(pill.getAttribute('aria-pressed')).toBe('true');
    expect(pill.getAttribute('aria-selected')).toBeNull();
    textBase(within(pill).getByText('Today', { exact: true }));
  });

  it('PE4: the selected phone preset draws its edge in the selected fill colour', () => {
    dimensions = { width: 390, height: 844, scale: 1, fontScale: 1 };
    open();
    const pills = within(screen.getByTestId('reports-period-presets'));
    const selected = renderedClasses(pills.getByTestId('reports-period-today'));
    const unselected = renderedClasses(pills.getByTestId('reports-period-yesterday'));
    expect(selected).toContain('border-selected');
    expect(selected).toContain('bg-selected');
    expect(selected).not.toContain('border-primary/30');
    expect(unselected).toContain('border-border');
    expect(unselected).toContain('bg-card');
  });

  it("PI2: the selected phone preset's label is text-selected-foreground, an unselected one text-foreground", () => {
    dimensions = { width: 390, height: 844, scale: 1, fontScale: 1 };
    open();
    const selected = classes(within(screen.getByTestId('reports-period-today')).getByText('Today'));
    const unselected = classes(within(screen.getByTestId('reports-period-yesterday')).getByText('Yesterday'));
    expect(selected).toContain('text-selected-foreground');
    expect(unselected).toContain('text-foreground');
    expect(unselected).not.toContain('text-selected-foreground');
  });

  it('DP1: groups all six phone presets in the row without a heading', () => {
    dimensions = { ...tablet, width: 360, height: 640 };
    open();
    const body = within(screen.getByTestId('reports-period-body'));
    const row = within(body.getByTestId('reports-period-presets'));
    for (const preset of ['today', 'yesterday', 'thisWeek', 'lastWeek', 'thisMonth', 'lastMonth']) {
      expect(row.getByTestId(`reports-period-${preset}`)).toBeTruthy();
    }
    expect(screen.queryByText('Date Range')).toBeNull();
  });

  it('DP2: marks today selected and applies this week from the phone row', () => {
    dimensions = { ...tablet, width: 360, height: 640 };
    const onChange = open();
    const row = within(screen.getByTestId('reports-period-presets'));
    expect(row.getByTestId('reports-period-today').getAttribute('aria-pressed')).toBe('true');
    expect(row.getByTestId('reports-period-today').getAttribute('aria-selected')).toBeNull();
    fireEvent.click(row.getByTestId('reports-period-thisWeek'));
    expect(onChange).toHaveBeenCalledExactlyOnceWith({ preset: 'thisWeek', range: { from: '2026-11-09', to: '2026-11-11' } });
    expect(screen.queryByTestId('reports-period-menu')).toBeNull();
  });

  it('DP3: keeps the heading and omits the chip row on tablets', () => {
    open();
    expect(screen.queryByTestId('reports-period-presets')).toBeNull();
    expect(screen.getByText('Date Range')).toBeTruthy();
  });

  it('DC1: caps the phone menu at 92% of the window height', () => {
    dimensions = { ...tablet, width: 360, height: 640 };
    open();
    const menu = screen.getByTestId('reports-period-menu');
    expect(menu.style.maxHeight).toBe('');
    expect(renderedClasses(menu)).toContain('max-h-[92%]');
  });

  it('DC2: keeps Done in the menu but outside the scrollable presets and calendar', () => {
    dimensions = { ...tablet, width: 360, height: 640 };
    open();
    const menu = within(screen.getByTestId('reports-period-menu'));
    const body = within(menu.getByTestId('reports-period-body'));
    expect(body.getByTestId('reports-period-today')).toBeTruthy();
    expect(body.getByTestId('reports-period-calendar')).toBeTruthy();
    expect(body.queryByTestId('reports-period-apply')).toBeNull();
    expect(menu.getByTestId('reports-period-apply')).toBeTruthy();
  });

  it('DC3: caps the tablet menu at 706px', () => {
    open();
    expect(screen.getByTestId('reports-period-menu').style.maxHeight).toBe('706px');
  });

  it('reports a preset row at once with its range in store time, and closes', () => {
    const onChange = open();
    expect(screen.getByTestId('reports-period-today').getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByTestId('reports-period-today').getAttribute('aria-selected')).toBeNull();
    press('reports-period-thisWeek');
    expect(onChange).toHaveBeenCalledExactlyOnceWith({ preset: 'thisWeek', range: { from: '2026-11-09', to: '2026-11-11' } });
    expect(screen.queryByTestId('reports-period-menu')).toBeNull();
  });

  it('reports two day taps as a custom range only on Done', () => {
    const onChange = open();
    press('reports-period-calendar-day-2026-11-06');
    press('reports-period-calendar-day-2026-11-03');
    expect(onChange).not.toHaveBeenCalled();
    press('reports-period-apply');
    expect(onChange).toHaveBeenCalledExactlyOnceWith({ preset: 'custom', range: { from: '2026-11-03', to: '2026-11-06' } });
    expect(screen.queryByTestId('reports-period-menu')).toBeNull();
  });

  it('reports the preset a picked range equals on Done', () => {
    const onChange = open();
    press('reports-period-calendar-day-2026-11-10');
    press('reports-period-apply');
    expect(onChange).toHaveBeenCalledExactlyOnceWith({ preset: 'yesterday', range: { from: '2026-11-10', to: '2026-11-10' } });
  });

  it('splits the custom trigger into its bold name and muted range', () => {
    const onChange = vi.fn<(value: DateRangeMenuProps['value']) => void>();
    const menu = (value: DateRangeMenuProps['value']) =>
      <><DateRangeMenu value={value} onChange={onChange} timezone="Pacific/Auckland" now={now} /><PortalHost /></>;
    const { rerender } = render(menu(today));
    press('reports-period');
    press('reports-period-calendar-day-2026-11-06');
    press('reports-period-calendar-day-2026-11-03');
    press('reports-period-apply');
    rerender(menu(onChange.mock.calls[0][0]));
    expect(screen.getByTestId('reports-period-preset').textContent).toBe('Custom range');
    expect(screen.getByTestId('reports-period-range').textContent).toMatch(/^ · /);
  });

  it('drops an abandoned draft: closing without Done and reopening shows the value again', () => {
    const onChange = open();
    press('reports-period-calendar-day-2026-11-03');
    press('reports-period');
    expect(screen.queryByTestId('reports-period-menu')).toBeNull();
    press('reports-period');
    expect(screen.getByTestId('reports-period-calendar-day-2026-11-11').getAttribute('aria-selected')).toBe('true');
    expect(screen.getByTestId('reports-period-calendar-day-2026-11-03').getAttribute('aria-selected')).toBe('false');
    press('reports-period-apply');
    expect(onChange).toHaveBeenCalledExactlyOnceWith(today);
  });

  it('labels the trigger with the preset or Custom range and its dates', () => {
    render(<DateRangeMenu value={{ preset: 'custom', range: { from: '2026-10-28', to: '2026-11-03' } }} onChange={vi.fn()}
      timezone="Pacific/Auckland" now={now} />);
    expect(screen.getByTestId('reports-period').textContent).toBe('Custom range · 28 Oct – 3 Nov');
    cleanup();
    render(<DateRangeMenu value={{ preset: 'thisWeek', range: { from: '2026-11-09', to: '2026-11-11' } }} onChange={vi.fn()}
      timezone="Pacific/Auckland" now={now} />);
    expect(screen.getByTestId('reports-period').textContent).toBe('This Week · 9–11 Nov');
  });
});
