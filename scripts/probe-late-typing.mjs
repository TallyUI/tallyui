/**
 * Throwaway driver of apps/demo/app/pos/late-typing-probe.tsx, run next to an Android emulator by probe-late-typing.yml:
 *   node scripts/probe-late-typing.mjs <new|control> <apk>
 * Writes nothing to disk here; every fact goes to stdout. The exit code says only whether the run finished, never the verdict.
 */
import { execFile, spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { setTimeout as sleep } from 'node:timers/promises';
import { promisify } from 'node:util';

const [build, apk] = process.argv.slice(2);
const APP = 'com.tallyui.demo';
const FORM = 'order-edit-form';
const INPUT = { note: `${FORM}-note-input`, city: `${FORM}-billing-fields-city` };
const ROW = { note: `${FORM}-note`, city: `${FORM}-billing` };
const KINDS = ['BAD', 'asked', 'nothing', 'other'];

const run = promisify(execFile);
const adb = async (...args) => (await run('adb', args, { maxBuffer: 1 << 26, timeout: 120_000 })).stdout;
const shell = (command) => adb('shell', command);

/** Every log line in the device's order, so "the key came before the end of the busy time" is read from one clock. */
const lines = [];
let crash;
function readLog() {
  const log = spawn('adb', ['logcat', '-v', 'epoch', 'ReactNativeJS:V', 'PROBEKEY:V', 'AndroidRuntime:E', '*:S'], { stdio: ['ignore', 'pipe', 'inherit'] });
  createInterface({ input: log.stdout }).on('line', (line) => {
    lines.push(line);
    if (/PROBE/.test(line)) console.log(line.trim());
    else if (/ [EF] (AndroidRuntime|ReactNativeJS)/.test(line)) console.log(line);
    if (line.includes(`Process: ${APP}`)) crash = line;
  });
  return log;
}
/** The first line from `from` on that holds `text`. */
async function waitLine(text, from, ms) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(20)) {
    const at = lines.findIndex((line, i) => i >= from && line.includes(text));
    if (at >= 0) return at;
    if (crash) throw new Error(`the app failed: ${crash}`);
  }
  return -1;
}
const json = (line) => JSON.parse(line.slice(line.indexOf('{')));

const unescape = (text) => text.replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
  .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
/** The screen as Android has it now: test id -> its attributes. */
async function dump() {
  for (let attempt = 0; attempt < 4; attempt++) {
    const xml = await shell('rm -f /sdcard/probe.xml; uiautomator dump /sdcard/probe.xml >/dev/null 2>&1; cat /sdcard/probe.xml').catch(() => '');
    const nodes = new Map();
    for (const [, attributes] of xml.matchAll(/<node ([^>]*?)\/?>/g)) {
      const node = Object.fromEntries([...attributes.matchAll(/([\w-]+)="([^"]*)"/g)].map(([, name, value]) => [name, unescape(value)]));
      if (node['resource-id']) nodes.set(node['resource-id'], node);
    }
    if (nodes.has('probe-next')) return nodes;
    await sleep(500);
  }
  throw new Error('the screen could not be read');
}
async function tap(nodes, id, atEnd = false) {
  const node = nodes.get(id);
  if (!node) throw new Error(`${id} is not on the screen; there: ${[...nodes.keys()].join(' ')}`);
  const [left, top, right, bottom] = node.bounds.match(/\d+/g).map(Number);
  await shell(`input tap ${atEnd ? right - 24 : Math.round((left + right) / 2)} ${Math.round((top + bottom) / 2)}`);
}

const shownKinds = new Set();
function excerpt(kind, nodes, field) {
  if (shownKinds.has(kind)) return;
  shownKinds.add(kind);
  console.log(`--- the screen of the first ${kind} round, before Save`);
  for (const [id, node] of nodes) {
    if (id === INPUT.note || id === INPUT.city || id === `${FORM}-billing-fields-phone` || id.startsWith(`${ROW[field]}-conflict`) || id === `${ROW[field]}-save`) {
      console.log(`    ${id} text=${JSON.stringify(node.text)} focused=${node.focused} enabled=${node.enabled}`);
    }
  }
}

/** The pressed key may stand anywhere in the text; no store value holds an x. */
const plain = (text) => String(text ?? '').replace(/x/gi, '');

async function playRound(round, from) {
  const mounted = await waitLine(`PROBE round=${round} `, from, 20_000);
  if (mounted < 0) throw new Error(`round ${round} never started`);
  const [, variant, field] = lines[mounted].match(/variant=(\w+) field=(\w+)/);
  const { old } = json(lines[mounted]);
  const tag = `PROBE round=${round} variant=${variant} field=${field}`;

  let block = -1;
  for (let attempt = 0; attempt < 3 && block < 0; attempt++) {
    await tap(await dump(), INPUT[field], true);
    block = await waitLine(`${tag} block {`, mounted, 6_000);
  }
  if (block < 0) throw new Error(`round ${round}: the field never took the cursor`);
  // `input` returns when the window has handled the key, and the mark is logged after that.
  await shell(`input text x && log -t PROBEKEY round=${round}`);
  let witnessed;
  if (json(lines[block]).ms > 5_000) {
    const text = (await dump()).get(INPUT[field])?.text;
    // A read that ended after the busy time says nothing about it.
    if (!lines.some((line) => line.includes(`${tag} block-end`))) witnessed = text;
  }
  const end = await waitLine(`${tag} block-end`, block, 20_000);
  const value = await waitLine(`${tag} value`, block, 20_000);
  if (end < 0 || value < 0) throw new Error(`round ${round}: the new value never arrived`);
  const key = await waitLine(`PROBEKEY: round=${round}`, block, 5_000);
  await sleep(700);

  const nodes = await dump();
  const asked = nodes.has(`${ROW[field]}-conflict`) || nodes.has(`${ROW[field]}-use-store`);
  const offered = nodes.get(`${ROW[field]}-save`)?.enabled === 'true';
  let sent;
  let undone = [];
  if (offered) {
    await tap(nodes, `${ROW[field]}-save`);
    const at = await waitLine(`${tag} save`, value, 8_000);
    if (at >= 0) {
      sent = json(lines[at]);
      const to = field === 'note' ? { note: sent.to } : sent.to;
      undone = ['note', 'phone', 'city'].filter((part) => part in to && plain(to[part]) === plain(old[part]));
    }
  }
  const kind = offered && !asked && undone.length ? 'BAD' : asked && !offered ? 'asked' : !asked && !offered ? 'nothing' : 'other';
  const result = {
    round, variant, field, kind, asked, offered, undone, sent,
    key: key < 0 ? 'never' : key < end ? 'in the busy time' : 'late',
    cursor: nodes.get(INPUT[field])?.focused === 'true' ? 'kept' : 'lost',
    shown: { note: nodes.get(INPUT.note)?.text, city: nodes.get(INPUT.city)?.text }, witnessed,
  };
  excerpt(kind, nodes, field);
  console.log(`PROBE result round=${round} variant=${variant} field=${field} ${kind} ${JSON.stringify(result)}`);

  const next = lines.length;
  await tap(await dump(), 'probe-next');
  return { result, next };
}

function summary(results) {
  console.log(`\nSUMMARY build=${build}: ${results.length} rounds. Only rounds whose key was handled in the busy time are counted under a result.`);
  console.log(['variant', 'field', ...KINDS, 'no key', 'cursor kept'].map((head) => head.padEnd(12)).join(''));
  for (const variant of ['before', 'after']) for (const field of ['note', 'city']) {
    const all = results.filter((result) => result.variant === variant && result.field === field);
    const counted = all.filter((result) => result.key === 'in the busy time');
    console.log([variant, field, ...KINDS.map((kind) => counted.filter((result) => result.kind === kind).length), all.length - counted.length,
      `${counted.filter((result) => result.cursor === 'kept').length}/${counted.length}`].map((cell) => String(cell).padEnd(12)).join(''));
    if (counted.length < 10) console.log(`  fewer than 10 counted rounds for ${variant}/${field}`);
  }
  for (const { round, variant, field, witnessed } of results) if (witnessed !== undefined) {
    console.log(`WITNESS round=${round} ${variant}/${field}: Android's field held ${JSON.stringify(witnessed)} after the key, while JS was still busy`);
  }
  // Any BAD round counts here, whenever its key came.
  const bad = results.filter((result) => result.kind === 'BAD').length;
  if (build === 'control') {
    console.log(bad ? `VERDICT control: ${bad} BAD rounds, so the race was reached on the form as it was before #3377.`
      : 'VERDICT control: no BAD round. The race was not reached and this run proves nothing about point 1.');
  } else console.log(`VERDICT new: ${bad} BAD rounds. Read it only next to a control with BAD rounds.`);
}

await adb('install', '-r', apk);
// Tall enough for the whole form, so nothing has to be scrolled.
await shell('wm size 1080x2400; wm density 240; settings put secure show_ime_with_hard_keyboard 0; settings put global hide_error_dialogs 1');
await adb('logcat', '-c');
const log = readLog();
const results = [];
let failure;
try {
  await shell(`am start -W -n ${APP}/.MainActivity`);
  if (await waitLine('PROBE round=0 ', 0, 90_000) < 0) throw new Error('the probe screen never started');
  let from = 0;
  for (let round = 0; ; round++) {
    const { result, next } = await playRound(round, from);
    results.push(result);
    from = next;
    // The next round's first line, or the end.
    if (await waitLine('PROBE ', from, 20_000) < 0) throw new Error(`Next did nothing after round ${round}`);
    if (lines.slice(from).some((line) => line.includes('PROBE end'))) break;
  }
} catch (error) {
  failure = error;
}
// The rest of a crash report, if there is one.
if (failure) await sleep(1_000);
log.kill();
if (failure) console.log(`The run stopped early: ${failure.message}`);
summary(results);
process.exitCode = failure ? 1 : 0;
