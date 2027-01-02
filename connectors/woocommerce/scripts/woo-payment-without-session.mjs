// What a WCPOS store counts for a payment recorded with no session (TallyUI#3517, ADR-107).
// Measured behaviour, not a contract the plugin promises: rerun before each tag and on each new plugin version.
//
//   node woo-payment-without-session.mjs <http://localhost:PORT> <manager token file> <12.00 product id>
//
// Makes orders, sessions and closures on that store, so only a local proof store is accepted.
// Rows 9 and 10 check the closing report's expected cash, sales total and running total, on the report with the payment and on
// the next one. The `measured:` line is this version's entry for payment-without-session.measured.json: `store` and `findings` are
// row 9's figures and findings, `next` is row 10's result. A row that differs exactly as that file records for this version is accepted and printed as KNOWN.
// Exit 0: no new difference. 1: a row differs in a way that is not recorded for this version.
// 3: the store refused a request the table needs, or gave no running total.
// WOO_PAYMENT_WITHOUT_SESSION_VERSIONS may name a version only when the last line is `all rows as expected`; exit 0 is not enough.
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';

const [origin, tokenFile, product] = process.argv.slice(2);
if (!/^http:\/\/localhost:\d+$/.test(origin ?? '') || !tokenFile || !Number(product)) {
  console.error('usage: <http://localhost:PORT> <manager token file> <12.00 product id>');
  process.exit(2);
}
const token = readFileSync(tokenFile, 'utf8').trim();
const call = async (path, body) => {
  const answer = await fetch(`${origin}/wp-json/wcpos/v2/${path}`, { method: body ? 'POST' : 'GET', signal: AbortSignal.timeout(20000),
    headers: { Authorization: `Bearer ${token}`, 'X-WCPOS': '1', 'X-WCPOS-Protocol': '3', 'Content-Type': 'application/json' },
    ...(body ? { body: JSON.stringify(body) } : {}) });
  const text = await answer.text();
  let json;
  try { json = JSON.parse(text); } catch { json = { code: `not JSON: ${text.slice(0, 80)}` }; }
  return { status: answer.status, body: json };
};
const need = async (what, path, body) => {
  const answer = await call(path, body);
  if (answer.status >= 300) {
    console.log(`STOP ${what}: ${answer.status} ${answer.body.code} ${answer.body.message ?? ''}`);
    process.exit(3);
  }
  return answer.body;
};
const now = () => new Date().toISOString();
const cents = (value) => Math.round(Number(value ?? 0) * 100);

const site = await need('site', 'site');
console.log('plugin', site.wcpos_version ?? '?', 'pro', site.wcpos_pro_version ?? '?');
const accepted = JSON.parse(readFileSync(new URL('./payment-without-session.measured.json', import.meta.url), 'utf8'))
  .find((row) => row.version === site.wcpos_version);

const registers = async () => {
  const listed = await need('registers', 'registers');
  return Array.isArray(listed) ? listed : listed.registers ?? listed.items ?? listed.data ?? [];
};
let register = (await registers())[0];
register ??= await need('a register', 'registers', { name: 'proof' });

let number = Number(register.last_closure_number ?? register.counters?.last_closure_number ?? 0);
const close = async (session, till, sales = '0.00', running = '0.00') => {
  await need('counting', `sessions/${session}/status`, { status: 'counting', at: now() });
  number += 1;
  return call('closures', { id: randomUUID(), session_id: session, number, opened_at: now(), closed_at: now(), business_day: now().slice(0, 10),
    software_version: 'tallyui proof', breakdowns: {}, till_expected: { cash: till }, counted: { cash: till }, period_sales_total: sales,
    period_refunds_total: '0.00', perpetual_sales_total: running, perpetual_refunds_total: '0.00', unsynced_total: '0.00', unsynced_count: 0 });
};
const open = async () => {
  const id = randomUUID();
  await need('a session', 'sessions', { id, register_id: register.id, opened_at: now(), counted_float: '100.00' });
  return id;
};
const read = async (session) => {
  const row = await need('the session', `sessions/${session}`);
  return { cash: cents(row.expected?.cash), others: Object.entries(row.expected ?? {}).filter(([key]) => key !== 'cash').map(([, value]) => cents(value)).reduce((a, b) => a + b, 0),
    sales: row.sales_count };
};
const sell = async (payments, meta) => {
  const pushed = await need('an order', 'push/orders', { mutationId: randomUUID(), operation: 'create', collection: 'orders', recordId: randomUUID(), baseRevision: null,
    payload: { status: 'pending', currency: 'USD', line_items: [{ product_id: Number(product), quantity: 1, subtotal: '12.00', total: '12.00' }], meta_data: meta } });
  const doc = pushed.document ?? pushed.payload ?? pushed;
  let revision = pushed.revision ?? pushed.currentRevision ?? doc.revision;
  for (const [amount, method, session] of payments) {
    const kept = await need(`a payment of ${amount}`, `orders/${doc.id ?? pushed.id}/payments`,
      { payment: { id: randomUUID(), method_id: method, amount, currency: 'USD', ...(session ? { session_id: session } : {}) }, revision });
    if (kept.revision) revision = kept.revision;
  }
};

if (['open', 'counting'].includes(register.session?.status)) {
  const left = await close(register.session.id, '100.00');
  console.log('closed a session left open:', left.status, left.body.code ?? '');
}

let wrong = 0;
let known = 0;
// `limit` is the result accepted for this version, if one is recorded.
const check = (name, got, want, limit) => {
  const same = JSON.stringify(got) === JSON.stringify(want);
  const recorded = !same && JSON.stringify(got) === JSON.stringify(limit);
  if (recorded) known += 1;
  else if (!same) wrong += 1;
  console.log(`${same ? 'ok  ' : recorded ? 'KNOWN' : 'DIFF'} ${name}: ${JSON.stringify(got)}${same ? '' : ` wanted ${JSON.stringify(want)}`}`);
};

const S = await open();
const named = [{ key: '_wcpos_session', value: S }];
const cash = 'pos_cash';
// [row, payments, order meta, what the session's cash, other tenders and sales count go up by]
const rows = [
  ['1 unnamed first, order silent', [['5.00', cash], ['7.00', cash, S]], [], { cash: 700, others: 0, sales: 1 }],
  ['2 all cash unnamed, order silent', [['12.00', cash]], [], { cash: 0, others: 0, sales: 0 }],
  ['3 all card unnamed, order silent', [['12.00', 'pos_card']], [], { cash: 0, others: 0, sales: 0 }],
  ['4 both named (sent today)', [['5.00', cash, S], ['7.00', cash, S]], [], { cash: 1200, others: 0, sales: 1 }],
  ['5 unnamed last, order silent', [['7.00', cash, S], ['5.00', cash]], [], { cash: 700, others: 0, sales: 0 }],
  ['6 unnamed last, order names it', [['7.00', cash, S], ['5.00', cash]], named, { cash: 700, others: 0, sales: 1 }],
  ['7 all unnamed, order names it', [['12.00', cash]], named, { cash: 0, others: 0, sales: 1 }],
];
let before = await read(S);
check('0 float', before, { cash: 10000, others: 0, sales: 0 });
for (const [name, payments, meta, want] of rows) {
  await sell(payments, meta);
  const after = await read(S);
  check(name, { cash: after.cash - before.cash, others: after.others - before.others, sales: after.sales - before.sales }, want);
  before = after;
}
const closed = await close(S, ((before.cash + 500) / 100).toFixed(2));
check('8 closure, till 5.00 above the store', { status: closed.status, code: closed.body.code, expected: cents(closed.body.expected?.cash) - before.cash, variance: cents(closed.body.variance?.cash) },
  { status: 201, code: undefined, expected: 0, variance: 500 });

const mine = (await registers()).find((row) => row.id === register.id);
const total = mine?.perpetual_sales_total ?? mine?.counters?.perpetual_sales_total;
if (typeof total !== 'string' || !Number.isFinite(Number(total))) {
  console.log(`STOP the running total: ${JSON.stringify(total)}`);
  process.exit(3);
}
const decimal = (minor) => (minor / 100).toFixed(2);
// One sale of 12.00 in its own session, and the three figures of its closing report; the till's running total rises by `rise`.
const report = async (what, payments, till, rise) => {
  const session = await open();
  await sell(payments(session), [{ key: '_wcpos_session', value: session }]);
  const { status, body } = await close(session, till, '12.00', decimal(cents(total) + rise));
  if (status >= 300) {
    console.log(`STOP ${what}: ${status} ${body.code} ${body.message ?? ''}`);
    process.exit(3);
  }
  return { findings: Object.keys(body.findings ?? {}), figures: { expectedCash: decimal(cents(body.expected?.cash)),
    sales: decimal(cents(body.period_sales_total)), runningRise: decimal(cents(body.perpetual_sales_total) - cents(total)) } };
};
const till = { expectedCash: '107.00', sales: '12.00', runningRise: '12.00' };
const ninth = await report('closure 9', (session) => [['5.00', cash], ['7.00', cash, session]], till.expectedCash, 1200);
check('9 report, 5.00 unnamed', ninth, { findings: [], figures: till },
  accepted && { findings: accepted.findings, figures: accepted.store });
const next = await report('closure 10', (session) => [['12.00', cash, session]], '112.00', 2400);
check('10 the next report, all named', next,
  { findings: [], figures: { expectedCash: '112.00', sales: '12.00', runningRise: '24.00' } }, accepted?.next);
console.log(`measured: ${JSON.stringify({ version: site.wcpos_version, measured: now().slice(0, 10), till, store: ninth.figures, findings: ninth.findings, next })}`);
console.log(wrong ? `${wrong} row(s) differ`
  : known ? `no new difference; ${known} row(s) differ as accepted, so this version must not be in WOO_PAYMENT_WITHOUT_SESSION_VERSIONS`
    : 'all rows as expected');
process.exit(wrong ? 1 : 0);
