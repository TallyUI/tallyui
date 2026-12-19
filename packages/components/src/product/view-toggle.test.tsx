import { useState } from 'react';
import { Platform } from 'react-native';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { CatalogueView } from '@tallyui/pos';
import { ViewToggle } from './view-toggle';

afterEach(() => cleanup());

describe('ViewToggle', () => {
  it('renders Grid then Table radios with the controlled checked value', () => {
    const onChange = vi.fn();
    const { rerender } = render(<ViewToggle value="grid" onChange={onChange} />);
    expect(screen.getByRole('radiogroup').getAttribute('aria-label')).toBe('View');
    expect(screen.getAllByRole('radio').map((radio) => radio.textContent)).toEqual(['Grid', 'Table']);
    expect(screen.getByTestId('view-toggle-grid').getAttribute('aria-checked')).toBe('true');
    expect(screen.getByTestId('view-toggle-table').getAttribute('aria-checked')).toBe('false');
    rerender(<ViewToggle value="table" onChange={onChange} />);
    expect(screen.getByTestId('view-toggle-grid').getAttribute('aria-checked')).toBe('false');
    expect(screen.getByTestId('view-toggle-table').getAttribute('aria-checked')).toBe('true');
  });
  it('reports the other option and ignores the current option', () => {
    const onChange = vi.fn();
    render(<ViewToggle value="grid" onChange={onChange} />);
    fireEvent.click(screen.getByRole('radio', { name: 'Grid' }));
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('radio', { name: 'Table' }));
    expect(onChange.mock.calls).toEqual([['table']]);
  });
  it('roves with the arrow, Home and End keys as one tab stop', () => {
    const onChange = vi.fn();
    function StatefulToggle() {
      const [view, setView] = useState<CatalogueView>('grid');
      return <ViewToggle value={view} onChange={(v) => { onChange(v); setView(v); }} />;
    }
    render(<StatefulToggle />);
    const grid = screen.getByTestId('view-toggle-grid');
    const table = screen.getByTestId('view-toggle-table');
    expect(grid.getAttribute('tabindex')).toBe('0');
    expect(table.getAttribute('tabindex')).toBe('-1');
    expect(fireEvent.keyDown(grid, { key: 'ArrowRight' })).toBe(false);
    expect(table.getAttribute('aria-checked')).toBe('true');
    expect(document.activeElement).toBe(table);
    expect(grid.getAttribute('tabindex')).toBe('-1');
    expect(table.getAttribute('tabindex')).toBe('0');
    expect(onChange).toHaveBeenLastCalledWith('table');
    fireEvent.keyDown(table, { key: 'ArrowRight' });
    expect(grid.getAttribute('aria-checked')).toBe('true');
    expect(document.activeElement).toBe(grid);
    fireEvent.keyDown(grid, { key: 'End' });
    expect(table.getAttribute('aria-checked')).toBe('true');
    expect(document.activeElement).toBe(table);
    fireEvent.keyDown(table, { key: 'Home' });
    expect(grid.getAttribute('aria-checked')).toBe('true');
    expect(document.activeElement).toBe(grid);
    fireEvent.keyDown(grid, { key: 'ArrowLeft' });
    expect(table.getAttribute('aria-checked')).toBe('true');
    expect(document.activeElement).toBe(table);
    fireEvent.keyDown(table, { key: 'ArrowUp' });
    expect(grid.getAttribute('aria-checked')).toBe('true');
    expect(document.activeElement).toBe(grid);
    fireEvent.keyDown(grid, { key: 'ArrowDown' });
    expect(table.getAttribute('aria-checked')).toBe('true');
    expect(document.activeElement).toBe(table);

    cleanup();
    const spy = vi.fn();
    render(<ViewToggle value="grid" onChange={spy} />);
    const controlledGrid = screen.getByTestId('view-toggle-grid');
    fireEvent.keyDown(controlledGrid, { key: 'Home' });
    expect(spy).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(controlledGrid);
    fireEvent.keyDown(controlledGrid, { key: 'a' });
    expect(spy).not.toHaveBeenCalled();
  });
  it('on native leaves both radios focusable and adds no roving keys', () => {
    const os = Platform.OS;
    (Platform as { OS: string }).OS = 'android';
    try {
      const onChange = vi.fn();
      render(<ViewToggle value="grid" onChange={onChange} />);
      const grid = screen.getByTestId('view-toggle-grid');
      const table = screen.getByTestId('view-toggle-table');
      expect(grid.getAttribute('tabindex')).not.toBe('-1');
      expect(table.getAttribute('tabindex')).not.toBe('-1');
      fireEvent.keyDown(grid, { key: 'ArrowRight' });
      fireEvent.keyDown(grid, { key: 'End' });
      expect(onChange).not.toHaveBeenCalled();
      expect(grid.getAttribute('aria-checked')).toBe('true');
    } finally { (Platform as { OS: string }).OS = os; }
  });
  it('uses custom visible and accessible labels', () => {
    render(<ViewToggle value="grid" onChange={vi.fn()} labels={{ grid: 'Tiles', table: 'Rows' }} />);
    expect(screen.getByRole('radio', { name: 'Tiles' }).textContent).toBe('Tiles');
    expect(screen.getByRole('radio', { name: 'Rows' }).textContent).toBe('Rows');
  });
});

describe('ViewToggle variant="icon"', () => {
  it("inks its glyph muted, as v2's IconButton", () => {
    const onChange = vi.fn();
    const { rerender } = render(<ViewToggle variant="icon" value="grid" onChange={onChange} />);
    const table = screen.getByTestId('view-toggle-table').querySelector('svg')?.classList;
    expect(table).toContain('text-muted-foreground');
    expect(table).not.toContain('text-foreground');
    rerender(<ViewToggle variant="icon" value="table" onChange={onChange} />);
    const grid = screen.getByTestId('view-toggle-grid').querySelector('svg')?.classList;
    expect(grid).toContain('text-muted-foreground');
    expect(grid).not.toContain('text-foreground');
  });
  it('draws one button that switches to the other view', () => {
    const onChange = vi.fn();
    const { rerender } = render(<ViewToggle variant="icon" value="grid" onChange={onChange} />);
    expect(screen.getByTestId('view-toggle')).toBeTruthy();
    expect(screen.queryByRole('radiogroup')).toBeNull();
    expect(screen.getByRole('button', { name: 'Switch to table view' })).toBe(screen.getByTestId('view-toggle-table'));
    expect(screen.queryByTestId('view-toggle-grid')).toBeNull();
    fireEvent.click(screen.getByTestId('view-toggle-table'));
    expect(onChange.mock.calls).toEqual([['table']]);
    onChange.mockClear();
    rerender(<ViewToggle variant="icon" value="table" onChange={onChange} />);
    expect(screen.getByRole('button', { name: 'Switch to grid view' })).toBe(screen.getByTestId('view-toggle-grid'));
    expect(screen.queryByTestId('view-toggle-table')).toBeNull();
    fireEvent.click(screen.getByTestId('view-toggle-grid'));
    expect(onChange.mock.calls).toEqual([['grid']]);
  });
  it('uses the label of the view it switches to', () => {
    render(<ViewToggle variant="icon" value="grid" onChange={vi.fn()} labels={{ table: 'Rows' }} />);
    expect(screen.getByRole('button', { name: 'Rows' })).toBeTruthy();
  });
});
