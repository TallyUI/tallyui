/**
 * Throwaway probe of #3377, never merged: a key pressed on the old text of an untouched field while the store's new value arrives.
 * `scripts/probe-late-typing.mjs` drives it: it puts the cursor in the field, presses one key in the busy time, reads the screen,
 * presses Save when that is offered, then Next. Every line it needs is in logcat.
 */
import { useEffect, useLayoutEffect, useState } from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';
import type { CustomerAddress } from '@tallyui/core';
// The form alone, not the package index: the native bundle then holds only what the form needs.
import { OrderEditForm } from '@tallyui/components/order/order-edit-form';

/** Rounds for each variant and field: 10 are asked for, the rest covers a key that came too late. */
const ROUNDS = 13;
const BUSY_MS = 1500;
/** In the first round of each kind the driver reads the screen during the busy time, which takes it a few seconds. */
const WITNESS_BUSY_MS = 9000;
/** How long a field has had the cursor before the round starts. */
const CURSOR_MS = 700;

type Variant = 'before' | 'after';
type Field = 'note' | 'city';
interface Store { note: string; billing: CustomerAddress }
interface Plan { round: number; variant: Variant; field: Field; busyMs: number }

const PLAN: readonly Plan[] = Array.from({ length: ROUNDS }, (_, i) => (['before', 'after'] as const).flatMap((variant) =>
  (['note', 'city'] as const).map((field) => ({ variant, field, busyMs: i === 0 ? WITNESS_BUSY_MS : BUSY_MS })))).flat()
  .map((plan, round) => ({ ...plan, round }));

/** No value holds an "x", the key the driver presses. The city changes too: late text of the city can only undo the city. */
const storeValue = (n: number): Store => ({
  note: `Leave at door ${n}`,
  billing: { firstName: 'Brenda', lastName: 'Walsh', phone: `555 ${1000 + n}`, address1: '12 Elm Street', city: `Mobile ${n}`,
    postcode: '36602', country: 'US', state: 'AL' },
});
const facts = ({ note, billing }: Store) => ({ note, phone: billing.phone, city: billing.city });

function Round({ plan, onNext }: { plan: Plan; onNext: () => void }) {
  const { round, variant, field, busyMs } = plan;
  const [old] = useState(() => storeValue(2 * round));
  const [store, setStore] = useState(old);
  const log = (what: string, data: object = {}) => console.log(`PROBE round=${round} variant=${variant} field=${field} ${what} ${JSON.stringify(data)}`);
  const busy = () => {
    log('block', { ms: busyMs });
    const end = Date.now() + busyMs;
    while (Date.now() < end) { /* The JS thread is held; Android's own thread takes the key. */ }
    log('block-end');
  };

  // One start per round: the round is the component's key.
  useEffect(() => {
    log('mounted', { old: facts(old), next: facts(storeValue(2 * round + 1)) });
    let since = 0;
    const timer = setInterval(() => {
      if (!TextInput.State.currentlyFocusedInput()) { since = 0; return; }
      since ||= Date.now();
      if (Date.now() - since < CURSOR_MS) return;
      clearInterval(timer);
      if (variant === 'after') busy();
      setStore(storeValue(2 * round + 1));
    }, 50);
    return () => clearInterval(timer);
  }, []);
  // After the form's own layout effects: the new value is committed, and React Native mounts it only when this task ends.
  useLayoutEffect(() => { if (store !== old && variant === 'before') busy(); }, [store]);
  useEffect(() => { if (store !== old) log('value'); }, [store]);

  const save = async (from: unknown, to: unknown) => {
    log('save', { from, to, store: facts(store) });
    return { kind: 'saved' } as const;
  };
  return <>
    <Pressable testID="probe-next" accessibilityLabel="Next" onPress={onNext} style={{ padding: 16, backgroundColor: '#ddd' }}>
      <Text>{`Next (${round} ${variant} ${field})`}</Text>
    </Pressable>
    <OrderEditForm note={{ value: store.note, onSave: ({ from, to }) => save(from, to) }}
      billingAddress={{ value: store.billing, onSave: ({ from, to }) => save(from, to) }} />
  </>;
}

export default function LateTypingProbe() {
  const [at, setAt] = useState(0);
  const plan = PLAN[at];
  useEffect(() => { if (!plan) console.log('PROBE end'); }, [plan]);
  return <View style={{ flex: 1, paddingTop: 60, backgroundColor: '#fff' }}>
    {plan ? <Round key={plan.round} plan={plan} onNext={() => setAt(at + 1)} /> : <Text>Done</Text>}
  </View>;
}
