import * as React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { Text } from 'react-native';
import { SettingsLayout } from '../layout/settings-layout';

// react-native-web atomizes className into hashed classes, so copy it to a data attribute.
vi.mock('react-native', async (importOriginal) => {
  const rn = await importOriginal<typeof import('react-native')>();
  const withClass = (Base: React.ElementType) =>
    React.forwardRef((props: { className?: string }, ref) => <Base ref={ref} {...props} dataSet={{ class: props.className }} />);
  return { ...rn, Pressable: withClass(rn.Pressable), View: withClass(rn.View), Text: withClass(rn.Text) };
});

afterEach(cleanup);

it('SN1: split mode draws the section list 224 px wide (w-56), never w-64', () => {
  render(<SettingsLayout layout="split" navSlot={<Text>Nav Menu</Text>} contentSlot={<Text>Content</Text>} />);
  const classes = screen.getByText('Nav Menu').parentElement!.getAttribute('data-class')?.split(' ');
  expect(classes).toContain('w-56');
  expect(classes).toContain('shrink-0');
  expect(classes).toContain('border-r');
  expect(classes).toContain('border-border');
  expect(classes).not.toContain('w-64');
});

it('SN2: the content column keeps flex-1 beside the list', () => {
  render(<SettingsLayout layout="split" navSlot={<Text>Nav Menu</Text>} contentSlot={<Text>Content</Text>} />);
  const nav = screen.getByText('Nav Menu').parentElement!;
  const content = screen.getByText('Content').parentElement!;
  expect(content.getAttribute('data-class')?.split(' ')).toContain('flex-1');
  expect(nav.nextElementSibling).toBe(content);
});
