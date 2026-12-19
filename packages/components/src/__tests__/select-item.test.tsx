import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { PortalHost } from '@tallyui/primitives';
import { Select, SelectContent, SelectItem } from '../ui/select';
import { Text } from '../ui/text';

afterEach(() => cleanup());

const ITEMS = [
  { value: 'a', label: 'A' },
  { value: 'b', label: 'B' },
  { value: 'c', label: 'C' },
];

const renderSelect = (value?: { value: string; label: string }) =>
  render(
    <>
      <Select value={value} open>
        <SelectContent>
          {ITEMS.map((item) => (
            <SelectItem key={item.value} value={item.value} label={item.label} testID={`item-${item.value}`}>
              <Text>{item.label}</Text>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <PortalHost />
    </>,
  );

const svgCount = (value: string) => screen.getByTestId(`item-${value}`).querySelectorAll('svg').length;

describe('SelectItem', () => {
  it('S1: draws one check on the chosen item and none on the others', () => {
    renderSelect({ value: 'b', label: 'B' });
    expect(svgCount('a')).toBe(0);
    expect(svgCount('b')).toBe(1);
    expect(svgCount('c')).toBe(0);
  });

  it('S2: keeps each item text and accessible name to its label', () => {
    renderSelect({ value: 'b', label: 'B' });
    for (const item of ITEMS) {
      expect(screen.getByTestId(`item-${item.value}`).textContent).toBe(item.label);
    }
    const chosen = screen.getByRole('option', { name: 'B' });
    expect(chosen.getAttribute('aria-selected')).toBe('true');
    expect(chosen.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
  });

  it('S3: draws no check when nothing is chosen', () => {
    renderSelect();
    for (const item of ITEMS) expect(svgCount(item.value)).toBe(0);
  });
});
