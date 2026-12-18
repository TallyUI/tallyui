import { cleanup, render, screen } from '@testing-library/react';
import { TextInput } from 'react-native';
import { afterEach, expect, it } from 'vitest';
import { OpenRegisterCard } from '../register/open-register-card';
import { Input } from '../ui/input';
import { createRegisterDb, RegisterHarness } from './register-harness';
import { findFiber } from './fiber';

afterEach(cleanup);

function fieldClasses(testID: string) {
  const node = screen.getByTestId(testID);
  const fiber = findFiber(node, (fiber) => fiber.type === TextInput);
  return (fiber?.memoizedProps?.className as string | undefined)?.split(/\s+/);
}

it('allows a large-font Input.Field to shrink below its intrinsic width', () => {
  render(<Input><Input.Field testID="f" className="text-4xl" /></Input>);
  expect(fieldClasses('f')).toContain('min-w-0');
});

it('allows the opening amount field to shrink', async () => {
  const db = await createRegisterDb();
  try {
    render(<RegisterHarness db={db}>{(register) => <OpenRegisterCard register={register} currency="EUR" />}</RegisterHarness>);
    expect(fieldClasses('open-register-amount')).toContain('min-w-0');
  } finally {
    cleanup();
    await db.remove();
  }
});
