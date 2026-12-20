import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { SvgProps } from 'react-native-svg';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { RegisterCount, type RegisterCountProps } from '../register/register-count';
import {
  ArrowDownIcon, ArrowUpIcon, hugeiconsIconSet, ICON_NAMES, IconSetProvider, phosphorIconSet, tablerIconSet, type IconSet,
} from '../ui';
import { createRegisterDb, RegisterHarness, seedSession, type RegisterDb } from './register-harness';

const stub = Object.fromEntries(ICON_NAMES.map((name) => [name, ({ testID, ...props }: SvgProps) => (
  <svg data-testid={testID} data-glyph={name} {...(props as object)} />
)])) as IconSet;

let db: RegisterDb;
beforeEach(async () => {
  db = await createRegisterDb();
});
afterEach(async () => {
  vi.useRealTimers();
  cleanup();
  await db.remove();
});

async function renderCounting(
  overrides?: Parameters<typeof RegisterHarness>[0]['overrides'],
  approve?: Parameters<typeof RegisterCount>[0]['approve'],
  extra?: Partial<RegisterCountProps>,
) {
  const session = await seedSession(db, 10000);
  const row = await db.register_sessions.findOne(session.id).exec();
  await row?.incrementalPatch({ status: 'counting' });
  render(
    <IconSetProvider set={stub}>
      <RegisterHarness db={db} overrides={overrides}>
        {(register) => <RegisterCount register={register} currency="EUR" approve={approve} {...extra} />}
      </RegisterHarness>
    </IconSetProvider>,
  );
  await waitFor(() => expect(screen.getByTestId('register-count')).toBeTruthy());
  return session;
}
const enter = (value: string) => fireEvent.change(screen.getByTestId('count-amount'), { target: { value } });

it.each([
  ['63.30', 'arrowDown', 'Short'],
  ['105.00', 'arrowUp', 'Over'],
  ['100.00', 'check', 'Exact'],
])('a count of €%s draws a decorative %s before %s', async (value, glyph, word) => {
  await renderCounting();
  enter(value);
  const lead = screen.getByTestId('count-result-lead');
  const icon = screen.getByTestId('count-result-icon');
  const text = screen.getByTestId('count-result-word');
  expect(lead.firstElementChild).toBe(icon);
  expect(icon.nextElementSibling).toBe(text);
  expect(icon.getAttribute('data-glyph')).toBe(glyph);
  expect(icon.getAttribute('aria-hidden')).toBe('true');
  expect(icon.getAttribute('aria-label')).toBeNull();
  expect(text.textContent).toBe(word);
});

it('draws distinct default arrows on the 24 grid', () => {
  const drawings = [ArrowUpIcon, ArrowDownIcon].map((Icon) => {
    const { container } = render(<Icon />);
    const svgs = container.querySelectorAll('svg');
    expect(svgs).toHaveLength(1);
    expect(svgs[0].getAttribute('viewBox')).toBe('0 0 24 24');
    return svgs[0].innerHTML;
  });
  expect(drawings[0]).not.toBe(drawings[1]);
});

it('provides both arrows in each icon set', () => {
  for (const set of [tablerIconSet, hugeiconsIconSet, phosphorIconSet]) {
    expect(set.arrowUp).toBeTypeOf('function');
    expect(set.arrowDown).toBeTypeOf('function');
  }
});
