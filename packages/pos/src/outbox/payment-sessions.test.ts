// @vitest-environment node
import { expect, it } from 'vitest';
import { createPaymentSessions } from './payment-sessions';

const made = (answer?: (sessionId: string) => Promise<boolean>) => {
  const shared = createPaymentSessions({ isDeclared: () => true });
  return { shared, detach: answer && shared.attach(answer) };
};
const yes = async () => true;
/** Whether the promise has resolved once everything that needs no timer has run. */
async function settled(promise: Promise<unknown>): Promise<boolean> {
  let done = false;
  void promise.then(() => { done = true; });
  await new Promise((resolve) => setTimeout(resolve, 0));
  return done;
}

it('names the sessions the register outbox says yes to, each once', async () => {
  const asked: string[] = [];
  const { shared } = made(async (sessionId) => { asked.push(sessionId); return sessionId !== 's2'; });
  expect((await shared.name(['s1', 's2', 's1', 's3'])).sessions).toEqual(new Set(['s1', 's3']));
  expect(asked).toEqual(['s1', 's2', 's3']);
});

it('leaves out a session that was marked as reported while the question was still open', async () => {
  let answer = (_yes: boolean) => {};
  const { shared } = made(() => new Promise((resolve) => { answer = resolve; }));
  const naming = shared.name(['s1']);
  const reporting = shared.reporting('s1');
  answer(true);
  expect((await naming).sessions).toEqual(new Set());
  expect(await settled(reporting)).toBe(true);
});

it('never names a reported session again, and still names another', async () => {
  const { shared } = made(yes);
  await shared.reporting('s1');
  expect((await shared.name(['s1', 's2'])).sessions).toEqual(new Set(['s2']));
});

it('reporting resolves only after the last done of the batches that name the session', async () => {
  const { shared } = made(yes);
  const [first, second, other] = [await shared.name(['s1']), await shared.name(['s1', 's2']), await shared.name(['s2'])];
  const reporting = shared.reporting('s1');
  first.done();
  expect(await settled(reporting)).toBe(false);
  second.done();
  expect(await settled(reporting)).toBe(true);
  other.done();
});

it('a second done does nothing to another holder of the same session', async () => {
  const { shared } = made(yes);
  const [first, second] = [await shared.name(['s1']), await shared.name(['s1'])];
  const reporting = shared.reporting('s1');
  first.done();
  first.done();
  expect(await settled(reporting)).toBe(false);
  second.done();
  expect(await settled(reporting)).toBe(true);
});

it('names nothing with no answer attached, or after it was let go', async () => {
  expect((await made().shared.name(['s1'])).sessions).toEqual(new Set());
  const { shared, detach } = made(yes);
  detach!();
  expect((await shared.name(['s1'])).sessions).toEqual(new Set());
});

it('names nothing when the register outbox lets go while the question is open', async () => {
  let answer = (_yes: boolean) => {};
  const { shared, detach } = made(() => new Promise((resolve) => { answer = resolve; }));
  const naming = shared.name(['s1']);
  detach!();
  answer(true);
  expect((await naming).sessions).toEqual(new Set());
});

it('letting go of a replaced answer keeps the one that replaced it', async () => {
  const { shared, detach } = made(async () => false);
  shared.attach(yes);
  detach!();
  expect((await shared.name(['s1'])).sessions).toEqual(new Set(['s1']));
});

it('a rejected or throwing answer leaves that session out and does not reject', async () => {
  const { shared } = made((sessionId) => {
    if (sessionId === 's1') return Promise.reject(new Error('no read'));
    if (sessionId === 's2') throw new Error('no read');
    return yes();
  });
  expect((await shared.name(['s1'])).sessions).toEqual(new Set());
  expect((await shared.name(['s1', 's2', 's3'])).sessions).toEqual(new Set(['s3']));
});

it('reads the capability each time, and a reader that throws means no', () => {
  let declared = false;
  const shared = createPaymentSessions({ isDeclared: () => declared });
  expect(shared.isDeclared()).toBe(false);
  declared = true;
  expect(shared.isDeclared()).toBe(true);
  expect(createPaymentSessions({ isDeclared: () => { throw new Error('closed'); } }).isDeclared()).toBe(false);
});
