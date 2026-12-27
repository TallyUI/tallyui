import { afterEach, describe, expect, it } from 'vitest';
import { closingByRegister, holdClose, isRegisterClosing, setEntry, waitForHolds } from './closing';

type Closing = typeof closingByRegister extends Map<string, Map<object, infer V>> ? V : never;
const running = () => new Promise(() => {}) as Closing;

describe('isRegisterClosing (#1275)', () => {
  afterEach(() => { closingByRegister.delete('register-a'); });

  it('C6: is true only for the register whose close is in flight', () => {
    closingByRegister.set('register-a', new Map([[{}, running()]]));
    expect(isRegisterClosing('register-a')).toBe(true);
    expect(isRegisterClosing('register-b')).toBe(false);
  });

  it('D9: without a database any close of the register counts, with one only its own', () => {
    const own = {}, other = {};
    setEntry(closingByRegister, 'register-a', own, running());
    expect(isRegisterClosing('register-a', own)).toBe(true);
    expect(isRegisterClosing('register-a', other)).toBe(false);
    expect(isRegisterClosing('register-a', null)).toBe(true);
    expect(isRegisterClosing('register-a', undefined)).toBe(true);
    expect(isRegisterClosing('register-b', own)).toBe(false);
    expect(isRegisterClosing('register-b')).toBe(false);
  });

  it('D10: no entry is left for the register once every close and hold has ended', async () => {
    const a = {}, b = {};
    const endA = setEntry(closingByRegister, 'register-a', a, running()), endB = setEntry(closingByRegister, 'register-a', b, running());
    endA();
    expect(isRegisterClosing('register-a', a)).toBe(false);
    expect(isRegisterClosing('register-a', b)).toBe(true);
    const later = setEntry(closingByRegister, 'register-a', a, running());
    endA(); // Its own entry is gone; the later one stays.
    expect(isRegisterClosing('register-a', a)).toBe(true);
    later();
    endB();
    expect(closingByRegister.has('register-a')).toBe(false);

    let end!: () => void;
    const long = holdClose('register-a', a, () => new Promise<void>((resolve) => { end = resolve; }));
    await holdClose('register-a', a, async () => {});
    await expect(holdClose('register-a', b, async () => { throw new Error('failed'); })).rejects.toThrow('failed');
    expect(waitForHolds('register-a', a)).toBeInstanceOf(Promise);
    expect(waitForHolds('register-a', b)).toBeUndefined();
    end();
    await long;
    expect(waitForHolds('register-a', a)).toBeUndefined();
  });
});

describe('waitForHolds (#3326)', () => {
  it('H1: with a database it waits for its own work and the work without one, without a database for all', async () => {
    const a = {}, b = {}, settled: string[] = [];
    const hold = (database: object | null) => {
      let end!: () => void, fail!: (error: Error) => void;
      const work = holdClose('register-a', database, () => new Promise<void>((resolve, reject) => { end = resolve; fail = reject; }));
      return { work, end: () => end(), fail: (error: Error) => fail(error) };
    };
    const wait = (name: string, database: object | null) => { void waitForHolds('register-a', database)?.then(() => settled.push(name)); };
    const tick = () => new Promise((resolve) => { setTimeout(resolve, 0); });
    expect(waitForHolds('register-a', a)).toBeUndefined();
    expect(waitForHolds('register-a', null)).toBeUndefined();

    const inA = hold(a), inB = hold(b), without = hold(null);
    expect(waitForHolds('register-b', a)).toBeUndefined();
    wait('a', a);
    wait('any', null);
    await tick();
    inA.end();
    await inA.work;
    await tick();
    expect(settled).toEqual([]);
    without.fail(new Error('failed')); // Work that fails has ended too.
    await expect(without.work).rejects.toThrow('failed');
    await tick();
    expect(settled).toEqual(['a']);
    expect(waitForHolds('register-a', a)).toBeUndefined();
    inB.end();
    await inB.work;
    await tick();
    expect(settled).toEqual(['a', 'any']);
    expect(waitForHolds('register-a', null)).toBeUndefined();
  });
});
