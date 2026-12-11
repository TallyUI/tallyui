import * as React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { Text } from 'react-native';
import { SettingsGroup } from '../settings/settings-group';

// react-native-web atomizes className into hashed classes, so copy it to a data attribute (as printing-settings.test.tsx).
vi.mock('react-native', async (importOriginal) => {
  const rn = await importOriginal<typeof import('react-native')>();
  const withClass = (Base: React.ElementType) =>
    React.forwardRef((props: { className?: string }, ref) => <Base ref={ref} {...props} dataSet={{ class: props.className }} />);
  return { ...rn, View: withClass(rn.View) };
});

const card = () => document.querySelector('[data-class~="border-border"]');

describe('SettingsGroup', () => {
  it('renders title', () => {
    render(<SettingsGroup title="General"><Text>child</Text></SettingsGroup>);
    expect(screen.getByText('General')).toBeDefined();
  });

  it('renders description', () => {
    render(<SettingsGroup title="General" description="Basic settings"><Text>child</Text></SettingsGroup>);
    expect(screen.getByText('Basic settings')).toBeDefined();
  });

  it('renders children', () => {
    render(<SettingsGroup title="General"><Text>Setting Row</Text></SettingsGroup>);
    expect(screen.getByText('Setting Row')).toBeDefined();
  });

  it('with no children, draws the header and no card', () => {
    render(<SettingsGroup title="Printers">{null}</SettingsGroup>);
    expect(screen.getByText('Printers')).toBeDefined();
    expect(card()).toBeNull();
  });

  it('with children, draws the card', () => {
    render(<SettingsGroup title="Printers"><Text>row</Text></SettingsGroup>);
    expect(card()).not.toBeNull();
  });

  it('(SG1) flat draws the children with no card', () => {
    render(<SettingsGroup title="General" variant="flat"><Text>row</Text></SettingsGroup>);
    expect(card()).toBeNull();
    expect(screen.getByText('row')).toBeDefined();
  });

  it('(SG2) flat header has no side padding', () => {
    const { rerender } = render(<SettingsGroup title="General" variant="flat">{null}</SettingsGroup>);
    expect(screen.getByText('General').parentElement?.getAttribute('data-class')).not.toContain('px-4');
    rerender(<SettingsGroup title="General" variant="card">{null}</SettingsGroup>);
    expect(screen.getByText('General').parentElement?.getAttribute('data-class')).toContain('px-4');
  });

  it('(SG3) an empty description draws nothing', () => {
    render(<SettingsGroup title="General" description="">{null}</SettingsGroup>);
    expect(screen.getByText('General').parentElement?.childElementCount).toBe(1);
  });
});
