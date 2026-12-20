import * as React from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { PortalHost } from '@tallyui/primitives';
import type { PrinterProfile } from '@tallyui/pos';
import { PrintingSettings, type PrintingSettingsProps } from '../settings';
import { PrinterIcon } from '../ui/icon/printer-icon';
import { findFiber, renderedProp } from './fiber';

// react-native-web atomizes className into hashed classes, so copy it to a data attribute.
vi.mock('react-native', async (importOriginal) => {
  const rn = await importOriginal<typeof import('react-native')>();
  const withClass = (Base: React.ElementType) =>
    React.forwardRef((props: { className?: string }, ref) => <Base ref={ref} {...props} dataSet={{ class: props.className }} />);
  return { ...rn, Pressable: withClass(rn.Pressable), View: withClass(rn.View), Text: withClass(rn.Text) };
});

afterEach(cleanup);

const dialog: PrinterProfile = { id: 'dialog', name: 'Print Dialog', connectionType: 'system', isBuiltIn: true, isDefault: true };
const epson: PrinterProfile = { id: 'epson', name: 'Front counter', connectionType: 'network', address: '192.168.1.40', port: 9100, vendor: 'epson' };
const props: PrintingSettingsProps = {
  printers: [dialog, epson],
  templates: [
    { id: 't80', kind: 'receipt', title: 'Thermal receipt', engine: 'thermal' },
    { id: 'z', kind: 'report', title: 'Z report', engine: 'thermal', paper: '58mm' },
  ],
  onTest: vi.fn(), onEdit: vi.fn(), onSetDefault: vi.fn(), onDelete: vi.fn(), onAdd: vi.fn(), onOpenHelp: vi.fn(),
};

const classesOf = (element: Element) => element.getAttribute('data-class')?.split(' ') ?? [];

it('PF1: boxes each section and pads its contents by default', () => {
  render(<><PrintingSettings {...props} /><PortalHost /></>);
  const root = classesOf(screen.getByTestId('printing-printers').parentElement!);
  expect(root).toContain('gap-6');
  expect(root).not.toContain('gap-4');
  for (const id of ['printers', 'templates-receipt', 'templates-report', 'templates-closure']) {
    const group = screen.getByTestId(`printing-${id}`);
    expect(classesOf(group)).not.toContain('border-t');
    const box = classesOf(group.children[1]!);
    expect(box).toContain('rounded-lg');
    expect(box).toContain('border');
    expect(box).toContain('bg-card');
  }
  expect(classesOf(screen.getByTestId('printer-row-epson'))).toContain('px-4');
  expect(classesOf(screen.getByTestId('template-row-t80'))).toContain('px-4');
  expect(classesOf(screen.getByTestId('printing-add-printer-button').parentElement!)).toContain('p-4');
  const help = classesOf(screen.getByTestId('printing-having-trouble').parentElement!);
  expect(help).toContain('px-4');
  expect(help).toContain('pb-4');
  const empty = classesOf(screen.getByTestId('templates-empty-closure'));
  expect(empty).toContain('px-4');
  expect(empty).toContain('py-3');
});

it('PF2: flat separates sections with rules and aligns their contents with the titles', () => {
  const { container } = render(<><PrintingSettings {...props} variant="flat" /><PortalHost /></>);
  const printers = screen.getByTestId('printing-printers');
  const root = classesOf(printers.parentElement!);
  expect(root).toContain('gap-4');
  expect(root).not.toContain('gap-6');
  expect(container.querySelector('[data-class~="rounded-lg"][data-class~="bg-card"]')).toBeNull();
  expect(classesOf(printers)).not.toContain('border-t');
  for (const kind of ['receipt', 'report', 'closure']) {
    const group = classesOf(screen.getByTestId(`printing-templates-${kind}`));
    expect(group).toContain('border-t');
    expect(group).toContain('border-border');
    expect(group).toContain('pt-4');
  }
  for (const id of ['printer-row-dialog', 'printer-row-epson', 'template-row-t80', 'template-row-z']) {
    const row = classesOf(screen.getByTestId(id));
    expect(row).toContain('py-3');
    expect(row).not.toContain('px-4');
  }
  expect(classesOf(screen.getByTestId('printer-row-epson'))).toContain('border-t');
  const add = classesOf(screen.getByTestId('printing-add-printer-button').parentElement!);
  expect(add).toContain('pt-1');
  expect(add).not.toContain('p-4');
  const help = classesOf(screen.getByTestId('printing-having-trouble').parentElement!);
  expect(help).not.toContain('px-4');
  expect(help).not.toContain('pb-4');
  const empty = classesOf(screen.getByTestId('templates-empty-closure'));
  expect(empty).toContain('py-2');
  expect(empty).not.toContain('px-4');
});

it('PF3: flat removes side padding from the empty printer state', () => {
  render(<><PrintingSettings {...props} printers={[dialog]} variant="flat" /><PortalHost /></>);
  const empty = classesOf(screen.getByTestId('printers-empty-state'));
  expect(empty).toContain('py-6');
  expect(empty).not.toContain('px-4');
});

it('PRINT-LIST-TEXT-SIZE: uses base text for row names and the empty state with a 32 px printer icon', () => {
  const { rerender } = render(<><PrintingSettings {...props} /><PortalHost /></>);
  for (const name of ['Front counter', 'Thermal receipt']) {
    const classes = classesOf(screen.getByText(name));
    expect(classes).toContain('text-base');
    expect(classes).toContain('font-medium');
    expect(classes).not.toContain('text-sm');
  }

  rerender(<><PrintingSettings {...props} printers={[]} /><PortalHost /></>);
  const title = screen.getByText('No printers configured');
  expect(classesOf(title)).toContain('text-base');
  expect(classesOf(title)).toContain('font-medium');
  expect(classesOf(title)).not.toContain('text-sm');
  const hint = classesOf(title.nextElementSibling!);
  expect(hint).toContain('text-base');
  expect(hint).not.toContain('text-sm');
  const icon = findFiber(screen.getByTestId('printers-empty-icon').firstElementChild!, (fiber) => fiber.type === PrinterIcon);
  expect(icon?.memoizedProps?.size).toBe(32);
});

it('PRINTER-ROW-LONG-NAME: a long printer name is one truncating line and the Default tag keeps its width, as v2', () => {
  const longName = 'Front counter thermal printer beside the espresso machine';
  render(
    <>
      <PrintingSettings {...props} printers={[{ ...dialog, isDefault: false }, { ...epson, name: longName, isDefault: true }]} />
      <PortalHost />
    </>,
  );
  const name = screen.getByTestId('printer-row-epson-name');
  expect(renderedProp(name, 'numberOfLines', { skipHost: true })).toBe(1);
  expect(name.textContent).toBe(longName);
  expect(classesOf(name)).toContain('min-w-0');
  expect(classesOf(name)).toContain('shrink');
  expect(classesOf(name)).not.toContain('shrink-0');
  expect(classesOf(screen.getByTestId('printer-row-epson-default'))).toContain('shrink-0');
  const line = name.parentElement!;
  expect(classesOf(line)).toContain('min-w-0');
  expect(classesOf(line)).toContain('flex-row');
  const column = line.parentElement!;
  expect(classesOf(column)).toContain('min-w-0');
  expect(classesOf(column)).toContain('flex-1');
});
