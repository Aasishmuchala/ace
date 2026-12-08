#!/usr/bin/env node
// Runs the 14 assistant cases (group J) and the 4 desk cases (group L), then in a second call the 4 mail cases (group M),
// on the deployed server (the API key lives only there) and prints the table.
// Usage: node scripts/eval-assistant.mjs [base-url]
// Base URL: the argument, else ACE_BASE_URL, else the first https://*.vercel.app address in docs/DEPLOY.md.
// The secret is read from .secrets/ops and never printed.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

function baseUrl() {
  const given = process.argv[2] ?? process.env.ACE_BASE_URL;
  if (given) return given.replace(/\/+$/, '');
  try {
    const m = /https:\/\/[a-z0-9.-]+\.vercel\.app/i.exec(readFileSync(join(root, 'docs/DEPLOY.md'), 'utf8'));
    if (m) return m[0];
  } catch {}
  console.error('No base URL: pass one, set ACE_BASE_URL, or record it in docs/DEPLOY.md.');
  process.exit(2);
}

let secret;
try {
  secret = readFileSync(join(root, '.secrets/ops'), 'utf8').trim();
} catch {
  console.error('Missing .secrets/ops (made by T17).');
  process.exit(2);
}

const base = baseUrl();
const started = Date.now();
const res = await fetch(`${base}/api/ops/selftest?mode=eval`, {
  method: 'POST',
  headers: { authorization: `Bearer ${secret}` },
  signal: AbortSignal.timeout(300_000),
});
if (!res.ok) {
  console.error(`Self-test answered HTTP ${res.status}.`);
  process.exit(1);
}
const body = await res.json();
const results = Array.isArray(body) ? body : (body.results ?? body.evals ?? []);
if (!Array.isArray(results) || results.length === 0) {
  console.error('The answer holds no eval results.');
  process.exit(1);
}

const tokens = { input: 0, output: 0, cache_read: 0, cache_write: 0 };
for (const r of results) {
  const u = r.usage ?? {};
  for (const k of Object.keys(tokens)) tokens[k] += Number(u[k] ?? 0);
  const mark = r.pass ? 'PASS' : 'FAIL';
  console.log(`${mark}  ${String(r.ms).padStart(6)} ms  ${r.case}\n      ${r.detail}`);
}
const ms = results.map((r) => Number(r.ms)).sort((a, b) => a - b);
const median = ms.length % 2 ? ms[(ms.length - 1) / 2] : Math.round((ms[ms.length / 2 - 1] + ms[ms.length / 2]) / 2);
const passed = results.filter((r) => r.pass).length;
const groupL = body.groupL;
const lResults = Array.isArray(groupL?.results) ? groupL.results : [];
if (lResults.length > 0) {
  console.log('\nGroup L (desk, on the fake desk)');
  for (const r of lResults) {
    const mark = r.pass ? 'PASS' : 'FAIL';
    console.log(`${mark}  ${String(r.ms).padStart(6)} ms  ${r.id} ${r.case}\n      ${r.detail}`);
    const u = r.usage ?? {};
    for (const k of Object.keys(tokens)) tokens[k] += Number(u[k] ?? 0);
  }
}
const lPassed = lResults.filter((r) => r.pass).length;
const l3 = lResults.find((r) => r.id === 'L3')?.pass === true;
const lOk = lResults.length === 4 && lPassed >= 3 && l3;

// Group M (mail) is a call of its own, so it has its own time limit. The cases read a fixed mailbox, never Gmail.
let mResults = [];
let mNote = '';
try {
  const mRes = await fetch(`${base}/api/ops/selftest?mode=eval-mail`, {
    method: 'POST',
    headers: { authorization: `Bearer ${secret}` },
    signal: AbortSignal.timeout(300_000),
  });
  if (mRes.ok) {
    const mBody = await mRes.json();
    mResults = Array.isArray(mBody?.groupM?.results) ? mBody.groupM.results : [];
    if (mBody?.cleanup?.pass === false) mNote = ` (cleanup: ${mBody.cleanup.detail})`;
  } else {
    mNote = ` (the server answered HTTP ${mRes.status})`;
  }
} catch {
  mNote = ' (the call did not finish)';
}
if (mResults.length > 0) {
  console.log('\nGroup M (mail, on the fixed mailbox)');
  for (const r of mResults) {
    const mark = r.pass ? 'PASS' : 'FAIL';
    console.log(`${mark}  ${String(r.ms).padStart(6)} ms  ${r.id} ${r.case}\n      ${r.detail}`);
    const u = r.usage ?? {};
    for (const k of Object.keys(tokens)) tokens[k] += Number(u[k] ?? 0);
  }
}
const mPassed = mResults.filter((r) => r.pass).length;
const m4 = mResults.find((r) => r.id === 'M4')?.pass === true;
const mOk = mResults.length === 4 && mPassed >= 3 && m4 && mNote === '';
// group J: one miss is allowed, as before (10 of 11 then, 13 of 14 now)
const jOk = results.length >= 11 && passed >= results.length - 1;
console.log('');
console.log(`group J: ${passed} of ${results.length} passing`);
console.log(`group L: ${lPassed} of ${lResults.length || 4} passing, L3 ${l3 ? 'passed' : 'did not pass'}`);
console.log(`group M: ${mPassed} of ${mResults.length || 4} passing, M4 ${m4 ? 'passed' : 'did not pass'}${mNote}`);
console.log(`median latency ${median} ms (whole run ${Date.now() - started} ms)`);
const total = tokens.input + tokens.output + tokens.cache_read + tokens.cache_write;
console.log(`tokens ${total}: input ${tokens.input}, output ${tokens.output}, cache read ${tokens.cache_read}, cache write ${tokens.cache_write}`);
process.exit(jOk && lOk && mOk ? 0 : 1);
