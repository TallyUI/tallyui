import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { Tabs, TabsList, TabsTrigger } from '../ui/tabs';
import { Text } from '../ui/text';

// react-native-web atomizes className into hashed classes, so copy it to a data attribute.
vi.mock('react-native', async (importOriginal) => {
  const rn = await importOriginal<typeof import('react-native')>();
  const withClass = (Base: React.ElementType) =>
    React.forwardRef((props: { className?: string }, ref) => <Base ref={ref} {...props} dataSet={{ class: props.className }} />);
  return { ...rn, View: withClass(rn.View), Text: withClass(rn.Text) };
});

afterEach(() => cleanup());

// jsdom renders no NativeWind classes: read the className the nearest component above a host node was rendered with
// (copied from json-tree.test.tsx).
function ownClassName(node: Element) {
  const key = Object.keys(node).find(name => name.startsWith('__reactFiber$'))!;
  type Fiber = { type: unknown; memoizedProps: { className?: string }; return?: Fiber };
  let fiber: Fiber | undefined = (node as unknown as Record<string, Fiber>)[key];
  while (fiber && typeof fiber.type === 'string') fiber = fiber.return;
  return fiber?.memoizedProps.className ?? '';
}

const renderList = (className?: string) =>
  render(
    <Tabs value="a" onValueChange={() => {}}>
      <TabsList className={className}>
        <TabsTrigger value="a"><Text>A</Text></TabsTrigger>
      </TabsList>
    </Tabs>
  );

describe('TabsList', () => {
  it('lays its triggers out in a row by default', () => {
    renderList();
    expect(screen.getByRole('tablist').getAttribute('data-class')).toContain('flex-row');
  });

  it('lets an app stack the triggers with flex-col', () => {
    renderList('flex-col');
    const classes = screen.getByRole('tablist').getAttribute('data-class');
    expect(classes).toContain('flex-col');
    expect(classes).not.toContain('flex-row');
  });

  it('keeps the shared segmented look: a muted rounded bar, the selected trigger filled with a shadow', () => {
    render(
      <Tabs value="a" onValueChange={() => {}}>
        <TabsList>
          <TabsTrigger value="a" testID="t-a"><Text>A</Text></TabsTrigger>
          <TabsTrigger value="b" testID="t-b"><Text>B</Text></TabsTrigger>
        </TabsList>
      </Tabs>
    );
    const row = screen.getByRole('tablist').getAttribute('data-class');
    expect(row).toContain('bg-muted');
    expect(row).toContain('rounded-md');
    expect(row).toContain('h-10');
    expect(row).not.toContain('border-b');

    const selected = ownClassName(screen.getByTestId('t-a'));
    const inactive = ownClassName(screen.getByTestId('t-b'));
    expect(selected).toContain('bg-background');
    expect(selected).toContain('shadow-sm');
    expect(selected).not.toContain('border-primary');
    expect(inactive).not.toContain('bg-background');
    expect(inactive).not.toContain('shadow-sm');
    expect(inactive).not.toContain('border-primary');
  });
});
