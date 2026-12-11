import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { DocsTable } from './docs-table';

describe('DocsTable', () => {
  it('wraps the table in a focusable, labelled region with the fumadocs classes', () => {
    const container = document.createElement('div');
    container.innerHTML = renderToStaticMarkup(
      <DocsTable>
        {'\n'}
        <thead>
          {'\n'}
          <tr>
            {'\n'}
            <th>Prop</th>
            {'\n'}
            <th><code>Type</code></th>
            {'\n'}
            <th>Default</th>
          </tr>
        </thead>
        {'\n'}
        <tbody>
          <tr><td>size</td><td>number</td><td>1</td></tr>
        </tbody>
      </DocsTable>,
    );
    const wrapper = container.querySelector('div');
    expect(container.querySelector('table')?.parentElement).toBe(wrapper);
    expect(wrapper?.getAttribute('tabindex')).toBe('0');
    expect(wrapper?.getAttribute('role')).toBe('region');
    expect(wrapper?.getAttribute('aria-label')).toBe('Table: Prop, Type, Default');
    expect(wrapper?.className).toBe('relative overflow-auto prose-no-margin my-6');
  });

  it('falls back to "Table" when there is no header row', () => {
    const container = document.createElement('div');
    container.innerHTML = renderToStaticMarkup(
      <DocsTable>
        <tbody><tr><td>size</td></tr></tbody>
      </DocsTable>,
    );
    expect(container.querySelector('[role="region"]')?.getAttribute('aria-label')).toBe('Table');
  });

  it('passes table props through', () => {
    const container = document.createElement('div');
    container.innerHTML = renderToStaticMarkup(<DocsTable className="x" />);
    const table = container.querySelector('table');
    expect(table?.className).toBe('x');
    expect(table?.parentElement?.classList.contains('x')).toBe(false);
  });
});
