import * as React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { Text } from 'react-native';
import { SettingsGroup } from '../settings/settings-group';
import { SettingsRow } from '../settings/settings-row';

// react-native-web atomizes className into hashed classes, so copy it to a data attribute (as printing-settings.test.tsx).
vi.mock('react-native', async (importOriginal) => {
  const rn = await importOriginal<typeof import('react-native')>();
  const withClass = (Base: React.ElementType) =>
    React.forwardRef((props: { className?: string }, ref) => <Base ref={ref} {...props} dataSet={{ class: props.className }} />);
  return { ...rn, View: withClass(rn.View), Text: withClass(rn.Text) };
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

  it('renders a muted status without a description', () => {
    render(<SettingsGroup title="Scale" status="Current scale: Auto">{null}</SettingsGroup>);
    const classes = screen.getByText('Current scale: Auto').getAttribute('data-class')?.split(' ');
    expect(classes).toContain('mt-2');
    expect(classes).toContain('text-muted-foreground');
  });

  it('renders only the title and description when status is absent', () => {
    render(<SettingsGroup title="General" description="Basic settings">{null}</SettingsGroup>);
    const header = screen.getByText('General').parentElement;
    expect(header?.childElementCount).toBe(2);
    expect(header?.querySelectorAll('[data-class~="text-xs"]')).toHaveLength(1);
  });

  it('merges statusClassName after the default status classes', () => {
    render(<SettingsGroup title="Scale" status="Current scale: Auto" statusClassName="text-sm">{null}</SettingsGroup>);
    expect(screen.getByText('Current scale: Auto').getAttribute('data-class')?.split(' ')).toContain('text-sm');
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

  it.each([[], <></>].map(children => ({ children })))('(SG1) draws the title without a card for $children', ({ children }) => {
    render(<SettingsGroup title="General">{children}</SettingsGroup>);
    expect(screen.getByText('General')).toBeDefined();
    expect(card()).toBeNull();
  });

  it('(SG2) keeps the title when the card disappears and returns', () => {
    const { rerender } = render(<SettingsGroup title="General"><Text>child</Text></SettingsGroup>);
    const title = screen.getByText('General');
    expect(card()).not.toBeNull();
    rerender(<SettingsGroup title="General">{[]}</SettingsGroup>);
    expect(card()).toBeNull();
    expect(screen.getByText('General')).toBe(title);
    rerender(<SettingsGroup title="General"><Text>child</Text></SettingsGroup>);
    expect(card()).not.toBeNull();
    expect(screen.getByText('General')).toBe(title);
  });

  it.each([[], <></>].map(children => ({ children })))('(SG4) flat draws the title and no wrapper for $children', ({ children }) => {
    render(<SettingsGroup title="General" variant="flat">{children}</SettingsGroup>);
    expect(screen.getByText('General').parentElement?.parentElement?.childElementCount).toBe(1);
  });

  it('(SG5) flat keeps the title when the rows disappear and return', () => {
    const { rerender } = render(<SettingsGroup title="General" variant="flat"><Text>row</Text></SettingsGroup>);
    const title = screen.getByText('General');
    const root = title.parentElement?.parentElement;
    expect(root?.childElementCount).toBe(2);
    rerender(<SettingsGroup title="General" variant="flat">{[]}</SettingsGroup>);
    expect(root?.childElementCount).toBe(1);
    expect(screen.getByText('General')).toBe(title);
    rerender(<SettingsGroup title="General" variant="flat"><Text>row</Text></SettingsGroup>);
    expect(root?.childElementCount).toBe(2);
    expect(screen.getByText('row')).toBeDefined();
    expect(screen.getByText('General')).toBe(title);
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
    expect(screen.getByText('General').parentElement?.getAttribute('data-class') ?? '').not.toContain('px-4');
    rerender(<SettingsGroup title="General" variant="card">{null}</SettingsGroup>);
    expect(screen.getByText('General').parentElement?.getAttribute('data-class')).toContain('px-4');
  });

  it('(SG3) an empty description draws nothing and logs no text-node error', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      render(<SettingsGroup title="General" description="">{null}</SettingsGroup>);
      expect(screen.getByText('General').parentElement?.childElementCount).toBe(1);
      expect(error).not.toHaveBeenCalled();
    } finally {
      error.mockRestore();
    }
  });

  it('(SG4) rows in a flat group line up with the title', () => {
    const row = <SettingsRow label="Row" testID="row" />;
    const { rerender } = render(<SettingsGroup title="General" variant="flat">{row}</SettingsGroup>);
    expect(screen.getByTestId('row').getAttribute('data-class')).not.toContain('px-4');
    rerender(<SettingsGroup title="General" variant="card">{row}</SettingsGroup>);
    expect(screen.getByTestId('row').getAttribute('data-class')).toContain('px-4');
  });

  it('(SG5) a host px-4 puts the row padding back, and a card inside a flat group pads its rows', () => {
    render(
      <SettingsGroup title="General" variant="flat">
        <SettingsRow label="Row" testID="row" className="px-4" />
        <SettingsGroup title="Card" variant="card"><SettingsRow label="Inner" testID="inner" /></SettingsGroup>
      </SettingsGroup>,
    );
    expect(screen.getByTestId('row').getAttribute('data-class')).toContain('px-4');
    expect(screen.getByTestId('inner').getAttribute('data-class')).toContain('px-4');
  });

  it('(SG6) titleClassName and descriptionClassName win over the defaults', () => {
    render(<SettingsGroup title="General" description="Basic settings" titleClassName="text-base" descriptionClassName="text-sm">{null}</SettingsGroup>);
    const title = screen.getByText('General').getAttribute('data-class')?.split(' ');
    const description = screen.getByText('Basic settings').getAttribute('data-class')?.split(' ');
    expect(title).toContain('text-base');
    expect(title).not.toContain('text-sm');
    expect(description).toContain('text-sm');
    expect(description).not.toContain('text-xs');
  });

  it('(SG7) the flat header has no padding and the card header keeps px-4 py-2', () => {
    const { rerender } = render(<SettingsGroup title="General" variant="flat">{null}</SettingsGroup>);
    expect(screen.getByText('General').parentElement?.getAttribute('data-class')).toBeNull();
    rerender(<SettingsGroup title="General" variant="card">{null}</SettingsGroup>);
    expect(screen.getByText('General').parentElement?.getAttribute('data-class')).toBe('px-4 py-2');
  });

  it('(SG8) flat titles use the section size and card titles keep their defaults', () => {
    const { rerender } = render(<SettingsGroup title="General" variant="flat">{null}</SettingsGroup>);
    const title = screen.getByText('General').getAttribute('data-class')?.split(' ');
    expect(title).toContain('text-base');
    expect(title).toContain('font-semibold');
    expect(title).not.toContain('text-sm');
    rerender(<SettingsGroup title="General" variant="card">{null}</SettingsGroup>);
    expect(screen.getByText('General').getAttribute('data-class')).toBe('text-sm font-semibold text-foreground');
  });

  it('(SG8) the title is a level-2 heading on both variants', () => {
    const { rerender } = render(<SettingsGroup title="General" variant="card">{null}</SettingsGroup>);
    expect(screen.getByRole('heading', { name: 'General' }).getAttribute('aria-level')).toBe('2');
    rerender(<SettingsGroup title="General" variant="flat">{null}</SettingsGroup>);
    expect(screen.getByRole('heading', { name: 'General' }).getAttribute('aria-level')).toBe('2');
  });

  it('(SG9) the description and status are not headings', () => {
    render(<SettingsGroup title="General" description="Basic settings" status="Current scale: Auto">{null}</SettingsGroup>);
    const headings = screen.getAllByRole('heading');
    expect(headings).toHaveLength(1);
    expect(headings[0].textContent).toBe('General');
  });
});
