import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { SchemaComparison } from './schema-comparison';

describe('SchemaComparison', () => {
  it('makes the scrolling content box a focusable, named region', () => {
    const container = document.createElement('div');
    container.innerHTML = renderToStaticMarkup(<SchemaComparison />);
    const regions = container.querySelectorAll('[role="region"]');
    expect(regions).toHaveLength(1);
    const region = regions[0];
    expect(region.getAttribute('tabindex')).toBe('0');
    expect(region.getAttribute('aria-label')).toBe('WooCommerce raw API shape');
    expect(region.querySelector('pre')).not.toBeNull();
  });
});
