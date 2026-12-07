#!/usr/bin/env node
// Burst test: 30 simultaneous GET /api/health?deep=1, twice, against the deployed server.
// Usage: node scripts/burst.mjs [base-url]
// Base URL: the argument, else ACE_BASE_URL, else the first https://*.vercel.app address in docs/DEPLOY.md.
// The secret is read from .secrets/ops and never printed. Exits 1 if any response is not 200 or the slowest is 5000 ms or more.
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

const url = `${baseUrl()}/api/health?deep=1`;
const ROUNDS = 2;
const PER_ROUND = 30;

async function one() {
  const t = Date.now();
  try {
    const res = await fetch(url, { headers: { authorization: `Bearer ${secret}` }, signal: AbortSignal.timeout(30_000) });
    await res.arrayBuffer();
    return { status: res.status, ms: Date.now() - t };
  } catch {
    return { status: 0, ms: Date.now() - t };
  }
}

const all = [];
for (let round = 0; round < ROUNDS; round++) {
  all.push(...(await Promise.all(Array.from({ length: PER_ROUND }, one))));
}

const ok = all.filter((r) => r.status === 200).length;
const slowest = Math.max(...all.map((r) => r.ms));
const bad = new Map();
for (const r of all) if (r.status !== 200) bad.set(r.status, (bad.get(r.status) ?? 0) + 1);
console.log(`${ok} of ${all.length} responses with status 200`);
if (bad.size > 0) console.log(`other statuses: ${[...bad].map(([s, n]) => `${s === 0 ? 'no answer' : s} x${n}`).join(', ')}`);
console.log(`slowest ${slowest} ms`);
process.exit(ok === all.length && slowest < 5000 ? 0 : 1);
