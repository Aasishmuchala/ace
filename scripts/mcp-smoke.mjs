#!/usr/bin/env node
// Smoke test of the ACE connector: initialize, tools/list, then one call of each of the eight tools.
// Usage: node scripts/mcp-smoke.mjs <url> <token>
//   e.g. node scripts/mcp-smoke.mjs http://localhost:4127/api/mcp dev
// The token is sent only in the Authorization header and is never printed.
// Writes: adds one "do" item (Later), changes it, hands it off and drops it. Today's three are not touched.

const [url, token] = process.argv.slice(2);
if (!url || !token) {
  console.error('usage: node scripts/mcp-smoke.mjs <url> <token>');
  process.exit(2);
}

let nextId = 1;
const results = [];

async function rpc(method, params = {}) {
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: nextId++, method, params }),
  });
  const text = await res.text();
  if (res.status !== 200) throw new Error(`HTTP ${res.status}`);
  let body;
  if ((res.headers.get('content-type') ?? '').includes('text/event-stream')) {
    const data = text
      .split(/\r?\n/)
      .filter((l) => l.startsWith('data:'))
      .map((l) => l.slice(5).trim());
    body = JSON.parse(data[data.length - 1]);
  } else {
    body = JSON.parse(text);
  }
  if (body.error) throw new Error(`JSON-RPC error ${body.error.code}: ${body.error.message}`);
  if (/phone/i.test(text)) throw new Error('answer mentions a phone');
  return body.result;
}

async function tool(name, args = {}) {
  const r = await rpc('tools/call', { name, arguments: args });
  if (r.isError) throw new Error(`tool error: ${r.content?.[0]?.text ?? ''}`);
  return r.structuredContent;
}

async function step(label, fn) {
  try {
    const note = await fn();
    results.push(true);
    console.log(`pass  ${label}${note ? `  (${note})` : ''}`);
  } catch (e) {
    results.push(false);
    console.log(`FAIL  ${label}  ${e instanceof Error ? e.message : String(e)}`);
  }
}

const EXPECTED = ['ace_get_day', 'ace_list_items', 'ace_list_people', 'ace_add_item', 'ace_update_item', 'ace_schedule_item', 'ace_close_item', 'ace_hand_off'];
let itemId = null;
const due = new Date(Date.now() + 3 * 86_400_000 + 330 * 60_000).toISOString().slice(0, 10);

await step('1 initialize', async () => {
  const r = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'mcp-smoke', version: '1' } });
  if (r.serverInfo?.name !== 'ace') throw new Error('serverInfo.name is not "ace"');
  return `protocol ${r.protocolVersion}`;
});
await step('2 tools/list', async () => {
  const names = (await rpc('tools/list')).tools.map((t) => t.name).sort();
  if (JSON.stringify(names) !== JSON.stringify([...EXPECTED].sort())) throw new Error(`got ${names.join(', ')}`);
  return '8 tools';
});
await step('3 ace_get_day', async () => {
  const d = await tool('ace_get_day');
  return `${d.three.length} on today: ${d.three.map((i) => i.title).join(' / ')}`;
});
await step('4 ace_list_items', async () => `${(await tool('ace_list_items', { bucket: 'all_open' })).items.length} open`);
await step('5 ace_list_people', async () => `${(await tool('ace_list_people')).people.length} people`);
await step('6 ace_add_item', async () => {
  const r = await tool('ace_add_item', { kind: 'do', title: 'Connector smoke test', est_minutes: 15 });
  if (r.item.source !== 'connector') throw new Error('source is not connector');
  itemId = r.item.id;
  return 'source connector';
});
await step('7 ace_update_item', async () => {
  if (!itemId) throw new Error('no item from step 6');
  return `title "${(await tool('ace_update_item', { item_id: itemId, title: 'Connector smoke test, changed' })).item.title}"`;
});
await step('8 ace_schedule_item', async () => {
  if (!itemId) throw new Error('no item from step 6');
  return `day ${(await tool('ace_schedule_item', { item_id: itemId, day: 'later' })).item.day ?? 'later'}`;
});
await step('9 ace_hand_off', async () => {
  if (!itemId) throw new Error('no item from step 6');
  return `kind ${(await tool('ace_hand_off', { item_id: itemId, person_name: 'Smoke Test', due_date: due })).item.kind}`;
});
await step('10 ace_close_item', async () => {
  if (!itemId) throw new Error('no item from step 6');
  return `status ${(await tool('ace_close_item', { item_id: itemId, outcome: 'dropped' })).item.status}`;
});

const passed = results.filter(Boolean).length;
console.log(`${passed} of ${results.length} passed`);
process.exit(passed === results.length ? 0 : 1);
