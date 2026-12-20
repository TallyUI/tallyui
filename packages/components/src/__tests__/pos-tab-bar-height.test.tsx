import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { Text } from 'react-native';
import { POSLayout } from '../layout/pos-layout';

// Preserve classes before react-native-web atomizes them.
vi.mock('react-native', async (importOriginal) => {
  const rn = await importOriginal<typeof import('react-native')>();
  const withClass = (Base: React.ElementType) =>
    React.forwardRef((props: { className?: string }, ref) =>
      <Base ref={ref} {...props} dataSet={{ class: props.className }} />);
  return {
    ...rn,
    View: withClass(rn.View),
    Pressable: withClass(rn.Pressable),
  };
});

afterEach(cleanup);

describe('POSLayout phone tab bar height', () => {
  beforeEach(async () => {
    await act(async () => {
      render(<POSLayout layout="stacked" tabBar="bottom" browseSlot={<Text>P</Text>} cartSlot={<Text>C</Text>} />);
    });
  });

  it('each tab pads 4 px, not 8 px', () => {
    for (const id of ['pos-tab-products', 'pos-tab-cart']) {
      const tokens = screen.getByTestId(id).getAttribute('data-class')?.split(/\s+/);
      expect(tokens).toContain('py-1');
      expect(tokens).not.toContain('py-2');
    }
  });

  it("each tab icon is v2's 18 px", () => {
    for (const id of ['pos-tab-products', 'pos-tab-cart']) {
      const svg = screen.getByTestId(id).querySelector('svg');
      expect(svg?.getAttribute('width')).toBe('18');
      expect(svg?.getAttribute('height')).toBe('18');
    }
  });

  it("the tablist keeps v2's 8 px", () => {
    expect(screen.getByRole('tablist').getAttribute('data-class')?.split(/\s+/)).toContain('py-2');
  });
});
