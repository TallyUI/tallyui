import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { PortalHost } from '@tallyui/primitives';
import { RegisterSideHeader } from '../register/register-side-sheet';
import { Dialog, DialogContent } from '../ui/dialog';

// react-native-web atomizes className into hashed classes, so copy it to a data attribute.
vi.mock('react-native', async (importOriginal) => {
  const rn = await importOriginal<typeof import('react-native')>();
  const withClass = (Base: React.ElementType) =>
    React.forwardRef((props: { className?: string }, ref) => <Base ref={ref} {...props} dataSet={{ class: props.className }} />);
  return { ...rn, View: withClass(rn.View), Text: withClass(rn.Text) };
});

afterEach(() => cleanup());

describe('RegisterSideHeader', () => {
  beforeEach(() => {
    render(
      <>
        <Dialog open onOpenChange={() => {}}>
          <DialogContent>
            <RegisterSideHeader registerName="Front Counter" session={null} />
          </DialogContent>
        </Dialog>
        <PortalHost />
      </>,
    );
  });

  it("the register mark is v2's round 44 px muted disc", () => {
    const classes = (screen.getByTestId('register-panel-mark').getAttribute('data-class') ?? '').split(' ');
    expect(classes).toEqual(expect.arrayContaining(['rounded-full', 'size-11', 'bg-muted']));
    expect(classes).not.toContain('rounded-md');
    expect(classes).not.toContain('h-9');
    expect(classes).not.toContain('w-9');
  });

  it("the disc carries v2's cash-register glyph at 18 px", () => {
    const svg = screen.getByTestId('register-panel-mark').querySelector('svg');
    expect(svg?.getAttribute('width')).toBe('18');
    expect(svg?.getAttribute('height')).toBe('18');
    expect(svg?.querySelector('rect')).toBeNull();
    expect(svg?.querySelectorAll('path')).toHaveLength(2);
    expect(svg?.querySelector('path')?.getAttribute('d')?.startsWith('M21 15h-2.5')).toBe(true);
  });

  it('the title still names the register', () => {
    expect(screen.getByTestId('register-panel-title').textContent).toBe('Front Counter');
  });
});
