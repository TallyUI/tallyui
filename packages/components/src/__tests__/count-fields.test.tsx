import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { denominations } from '@tallyui/pos';
import { DenominationGrid, TenderAmountField } from '../register/count-fields';

afterEach(cleanup);

it('CF1: renders the EUR faces and counts, and adds one piece on a click', () => {
  const onAdd = vi.fn();
  render(<DenominationGrid currency="EUR" pieces={{ 2000: 3 }} onAdd={onAdd} />);

  expect(screen.getAllByTestId(/^den-tile-/)).toHaveLength(denominations.EUR.length);
  for (const face of denominations.EUR) screen.getByTestId(`den-tile-${face}`);
  expect(screen.getByTestId('den-count-2000').textContent).toBe('3');
  expect(screen.getByTestId('den-count-500').textContent).toBe('0');
  fireEvent.click(screen.getByTestId('den-tile-2000'));
  expect(onAdd).toHaveBeenCalledWith(2000, 1);
});

it('CF2: renders the default faces for XTS', () => {
  render(<DenominationGrid currency="XTS" pieces={{}} onAdd={vi.fn()} />);

  expect(screen.getAllByTestId(/^den-tile-/)).toHaveLength(denominations.default.length);
  for (const face of denominations.default) screen.getByTestId(`den-tile-${face}`);
});

it('CF3: labels the tender field, displays its value, and passes edits to the caller', () => {
  const onChangeText = vi.fn();
  render(<TenderAmountField testID="t-external" label="Card counted (€)" value="12" onChangeText={onChangeText} />);

  expect(screen.getByTestId('t-external-label').textContent).toBe('Card counted (€)');
  const input = screen.getByTestId('t-external') as HTMLInputElement;
  expect(input.value).toBe('12');
  expect(input.getAttribute('aria-label')).toBe('Card counted (€)');
  fireEvent.change(input, { target: { value: '22' } });
  expect(onChangeText).toHaveBeenCalledWith('22');
});

it('CF4: USD at 3 columns keys its last face and its empty fillers apart', () => {
  const error = vi.spyOn(console, 'error').mockImplementation(() => {});
  render(<DenominationGrid currency="USD" pieces={{}} onAdd={vi.fn()} />);

  expect(screen.getAllByTestId(/^den-tile-/)).toHaveLength(denominations.USD.length);
  expect(error.mock.calls.filter((args) => args.join(' ').includes('same key'))).toEqual([]);
  error.mockRestore();
});
