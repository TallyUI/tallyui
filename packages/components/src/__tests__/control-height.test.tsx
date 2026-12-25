import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { PortalHost } from '@tallyui/primitives';
import { OrderFilterBar } from '../order/order-filter-bar';
import { DateRangeMenu } from '../reports/date-range-menu';
import { Button } from '../ui/button';
import { Combobox, ComboboxInput, ComboboxTrigger } from '../ui/combobox';
import { IconButton } from '../ui/icon-button';
import { Input } from '../ui/input';
import { Select, SelectTrigger } from '../ui/select';
import { renderedClasses } from './fiber';

afterEach(() => cleanup());

it('H1: Button defaults to 44 px and keeps its small and large heights', () => {
  render(<>
    <Button testID="default" />
    <Button testID="sm" size="sm" />
    <Button testID="lg" size="lg" />
  </>);
  const classes = renderedClasses(screen.getByTestId('default'));
  expect(classes).toContain('h-11');
  expect(classes).not.toContain('h-10');
  expect(renderedClasses(screen.getByTestId('sm'))).toContain('h-9');
  expect(renderedClasses(screen.getByTestId('lg'))).toContain('h-14');
});

it('H2: Button in icon size is 44 px square', () => {
  render(<Button testID="icon" size="icon" />);
  expect(renderedClasses(screen.getByTestId('icon'))).toEqual(expect.arrayContaining(['h-11', 'w-11']));
});

it('H3: IconButton defaults to 44 px square and keeps its small and large sizes', () => {
  render(<>
    <IconButton testID="default" />
    <IconButton testID="md" size="md" />
    <IconButton testID="sm" size="sm" />
    <IconButton testID="lg" size="lg" />
  </>);
  for (const id of ['default', 'md']) {
    expect(renderedClasses(screen.getByTestId(id))).toEqual(expect.arrayContaining(['h-11', 'w-11']));
  }
  expect(renderedClasses(screen.getByTestId('sm'))).toEqual(expect.arrayContaining(['h-8', 'w-8']));
  expect(renderedClasses(screen.getByTestId('lg'))).toEqual(expect.arrayContaining(['h-12', 'w-12']));
});

it('H4: Input, Select and Combobox fields are 44 px tall', () => {
  render(<>
    <Input testID="input"><Input.Field /></Input>
    <Select><SelectTrigger testID="select" /></Select>
    <Combobox><ComboboxTrigger testID="combobox"><ComboboxInput /></ComboboxTrigger></Combobox>
  </>);
  for (const id of ['input', 'select', 'combobox']) {
    const classes = renderedClasses(screen.getByTestId(id));
    expect(classes).toContain('h-11');
    expect(classes).not.toContain('h-10');
  }
});

it('H5: a caller can override the default height of Button and Input', () => {
  render(<>
    <Button testID="button" className="h-14" />
    <Input testID="input" className="h-14"><Input.Field /></Input>
  </>);
  for (const id of ['button', 'input']) {
    const classes = renderedClasses(screen.getByTestId(id));
    expect(classes).toContain('h-14');
    expect(classes).not.toContain('h-11');
  }
});

it('H6: the order filter and reports date menus have 44 px Done buttons', () => {
  const now = () => new Date('2026-11-11T12:00:00Z');
  const today = { from: '2026-11-11', to: '2026-11-11' };
  render(<>
    <OrderFilterBar fields={['dateRange']} value={{}} onChange={vi.fn()} timezone="UTC" now={now} />
    <DateRangeMenu value={{ preset: 'today', range: today }} onChange={vi.fn()} timezone="UTC" now={now} />
    <PortalHost />
  </>);
  fireEvent.click(screen.getByTestId('order-filter-date'));
  expect(renderedClasses(screen.getByTestId('order-filter-date-done'))).toContain('h-11');
  fireEvent.click(screen.getByTestId('order-filter-date-done'));
  fireEvent.click(screen.getByTestId('reports-period'));
  expect(renderedClasses(screen.getByTestId('reports-period-apply'))).toContain('h-11');
});
