import { TextClassContext } from '@tallyui/primitives';
import { render } from '@testing-library/react';
import type { SvgProps } from 'react-native-svg';
import { expect, it, vi } from 'vitest';
import { IconSetProvider } from '../ui';
import { CopyIcon } from '../ui/icon/copy-icon';

vi.mock('react-native', async (importOriginal) => {
  const rn = await importOriginal<typeof import('react-native')>();
  return { ...rn, Platform: { ...rn.Platform, OS: 'ios' } };
});

vi.mock('uniwind', () => ({
  useResolveClassNames: (className: string) => (className.split(' ').includes('text-muted-foreground') ? { color: '#94a3b8' } : {}),
  useCSSVariable: (name: string) => (name === '--color-foreground' ? '#f1f5f9' : undefined),
}));

it('n1: uses the theme foreground without a provider', () => {
  const { container } = render(<CopyIcon />);
  expect(container.querySelector('svg')?.getAttribute('stroke')).toBe('#f1f5f9');
});

it('n2: uses the colour from the text class', () => {
  const { container } = render(
    <TextClassContext.Provider value="text-sm text-muted-foreground"><CopyIcon /></TextClassContext.Provider>,
  );
  expect(container.querySelector('svg')?.getAttribute('stroke')).toBe('#94a3b8');
});

it('n3: prefers an explicit colour to the text colour', () => {
  const { container } = render(
    <TextClassContext.Provider value="text-sm text-muted-foreground"><CopyIcon color="#123456" /></TextClassContext.Provider>,
  );
  expect(container.querySelector('svg')?.getAttribute('stroke')).toBe('#123456');
});

it('n4: uses the theme foreground when the text class has no colour', () => {
  const { container } = render(<TextClassContext.Provider value="text-sm"><CopyIcon /></TextClassContext.Provider>);
  expect(container.querySelector('svg')?.getAttribute('stroke')).toBe('#f1f5f9');
});

it('n5: passes the theme foreground to a replacement glyph', () => {
  const Fake = (props: SvgProps) => <svg data-glyph="copy" {...(props as object)} />;
  const { container } = render(<IconSetProvider set={{ copy: Fake }}><CopyIcon /></IconSetProvider>);
  expect(container.querySelector('[data-glyph="copy"]')?.getAttribute('color')).toBe('#f1f5f9');
});
