import { randomBytes, randomUUID } from 'node:crypto';
import { ConstraintError, type DeskConnection, type ItemRow, type NewDeskConnection, type Store } from './types';

/*
 * The store contract: one function that exercises every `Store` method and reports each check.
 * Plain code, no test framework. It runs against the memory store in a unit test and, on the
 * server (T19's self-test), against the Supabase store with a throwaway user.
 *
 * What it leaves behind, as far as the Store interface allows: nothing is deleted from items,
 * people or messages (the interface has no delete for them). It leaves
 *   - its test items, with status `dropped` and no day or slot,
 *   - its test people (names `contract <tag>`),
 *   - its test messages (4 chat messages and 2 system messages, on far-future days for the daily ones),
 *   - its test connector tokens, revoked,
 *   - its test desk_handled rows (refs `contract:<tag>:...`),
 *   - a settings row (read as defaults) if the user had none.
 * Calendar rows and devices it made are removed; settings values are restored; the user's desk connection
 * and desk connect gate are put back as they were (or removed or emptied when there was none).
 */

export interface ContractCheck {
  name: string;
  pass: boolean;
  detail: string;
}

type Body = () => Promise<string | void>;

const hex = (n: number) => randomBytes(n).toString('hex');
const iso = (ms: number) => new Date(ms).toISOString();

function newItem(over: Partial<ItemRow>, createdAt: string): ItemRow {
  return {
    id: randomUUID(), kind: 'do', title: 'contract item', short_title: null, status: 'open', person_id: null,
    due_date: null, est_minutes: null, window_label: null, day: null, slot: null, slip_count: 0, needs_choice: false,
    decision: null, source: 'app', chase_count: 0, last_chased_at: null, created_at: createdAt, updated_at: createdAt,
    done_at: null, ...over,
  };
}

async function rejects(p: Promise<unknown>): Promise<boolean> {
  try {
    await p;
    return false;
  } catch (e) {
    return e instanceof ConstraintError;
  }
}

function expect(cond: boolean, what: string): void {
  if (!cond) throw new Error(what);
}

export async function runStoreContract(store: Store, userId: string): Promise<ContractCheck[]> {
  const results: ContractCheck[] = [];
  const tag = hex(4);
  const base = Date.now();
  const created = iso(base);
  // far-future days no real data uses; random so a second run does not meet the first run's rows
  const slotDay = `2098-${String(1 + (parseInt(tag.slice(0, 2), 16) % 12)).padStart(2, '0')}-${String(1 + (parseInt(tag.slice(2, 4), 16) % 28)).padStart(2, '0')}`;
  const msgDay = `2097-${String(1 + (parseInt(tag.slice(4, 6), 16) % 12)).padStart(2, '0')}-${String(1 + (parseInt(tag.slice(6, 8), 16) % 28)).padStart(2, '0')}`;
  const calDay = '2096-06-15';
  const otherUser = randomUUID();

  const itemIds: string[] = [];
  const mkItem = async (over: Partial<ItemRow> = {}): Promise<ItemRow> => {
    const row = await store.insertItem(userId, newItem(over, created));
    itemIds.push(row.id);
    return row;
  };

  const check = async (name: string, body: Body) => {
    try {
      const detail = await body();
      results.push({ name, pass: true, detail: detail ?? 'ok' });
    } catch (e) {
      results.push({ name, pass: false, detail: e instanceof Error ? `${e.name}: ${e.message}` : 'threw a non-error' });
    }
  };

  let person: { id: string; name: string } | null = null;
  const originalSettings = await store.getSettings(userId).catch(() => null);
  const deviceToken = `contract-${hex(16)}`;

  await check('settings: a read returns a sane day window', async () => {
    const s = await store.getSettings(userId);
    expect(typeof s.display_name === 'string', 'display_name is not a string');
    expect(Number.isInteger(s.day_start_min) && Number.isInteger(s.day_end_min) && s.day_start_min < s.day_end_min, 'day window');
    expect(typeof s.desk_prompt_dismissed === 'boolean', 'desk_prompt_dismissed is not a boolean');
    return `${s.day_start_min}-${s.day_end_min}`;
  });

  await check('settings: patch persists and a later read sees it', async () => {
    const before = await store.getSettings(userId);
    const patched = await store.patchSettings(userId, { display_name: `c${tag}`, day_start_min: 510 });
    expect(patched.display_name === `c${tag}` && patched.day_start_min === 510, 'patch result');
    const read = await store.getSettings(userId);
    expect(read.display_name === `c${tag}` && read.day_start_min === 510, 'read after patch');
    expect(read.day_end_min === before.day_end_min, 'an unpatched field changed');
    const back = await store.patchSettings(userId, { display_name: before.display_name, day_start_min: before.day_start_min });
    expect(back.display_name === before.display_name && back.day_start_min === before.day_start_min, 'restore');
  });

  await check('people: create, find ignoring case, list', async () => {
    const name = `contract ${tag}`;
    const p = await store.createPerson(userId, { name: `  ${name}  `, phone_e164: '919800000001', created_at: created });
    person = p;
    expect(p.name === name && p.phone_e164 === '919800000001', 'created row');
    const found = await store.findPersonByName(userId, name.toUpperCase());
    expect(found?.id === p.id, 'find by upper-case name');
    expect((await store.findPersonByName(userId, `nobody ${tag}`)) === null, 'find of an unknown name');
    expect((await store.listPeople(userId)).some((x) => x.id === p.id), 'listed');
  });

  await check('people: a second name differing only in case is a ConstraintError', async () => {
    expect(await rejects(store.createPerson(userId, { name: `CONTRACT ${tag}`, created_at: created })), 'duplicate accepted');
    expect(await rejects(store.createPerson(userId, { name: '   ', created_at: created })), 'empty name accepted');
  });

  await check('people: setPersonPhone sets, clears, and answers null for an unknown id', async () => {
    expect(person !== null, 'no person from the earlier check');
    const id = (person as unknown as { id: string }).id;
    expect((await store.setPersonPhone(userId, id, '919800000002'))?.phone_e164 === '919800000002', 'set');
    expect((await store.listPeople(userId)).find((x) => x.id === id)?.phone_e164 === '919800000002', 'persisted');
    expect((await store.setPersonPhone(userId, id, null))?.phone_e164 === null, 'clear');
    expect((await store.setPersonPhone(userId, randomUUID(), null)) === null, 'unknown id');
  });

  await check('items: insert then get returns the same row', async () => {
    const it = await mkItem({ title: `round trip ${tag}`, short_title: 'rt', est_minutes: 45, window_label: 'morning', due_date: '2099-01-02', needs_choice: true });
    const got = await store.getItem(userId, it.id);
    expect(got !== null, 'not found');
    const g = got as ItemRow;
    expect(g.title === it.title && g.short_title === 'rt' && g.est_minutes === 45 && g.window_label === 'morning', 'text fields');
    expect(g.due_date === '2099-01-02' && g.needs_choice === true && g.status === 'open' && g.source === 'app', 'other fields');
    expect(g.day === null && g.slot === null && g.done_at === null && g.slip_count === 0, 'defaults');
    expect(/^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/.test(g.created_at), `created_at shape ${g.created_at}`);
  });

  await check('items: an unknown id reads and patches as null', async () => {
    expect((await store.getItem(userId, randomUUID())) === null, 'getItem');
    expect((await store.getItem(userId, 'not-a-uuid')) === null, 'getItem with a bad id');
    expect((await store.patchItem(userId, randomUUID(), { title: 'x' })) === null, 'patchItem');
  });

  await check('items: patchItem changes only what it is given', async () => {
    const it = await mkItem({ title: `patch ${tag}`, est_minutes: 30 });
    const done = iso(base + 1000);
    const p = await store.patchItem(userId, it.id, { title: `patched ${tag}`, slip_count: 2, status: 'done', done_at: done });
    expect(p !== null && p.title === `patched ${tag}` && p.slip_count === 2 && p.status === 'done', 'patch result');
    const g = (await store.getItem(userId, it.id)) as ItemRow;
    expect(g.est_minutes === 30 && g.created_at === it.created_at, 'an unpatched field changed');
    expect(g.done_at === done, `done_at ${g.done_at}`);
    const cleared = await store.patchItem(userId, it.id, { done_at: null, status: 'open' });
    expect(cleared !== null && cleared.done_at === null && cleared.status === 'open', 'null clears a field');
  });

  await check('items: listItems filters by status, kind, person and day (null means Later)', async () => {
    expect(person !== null, 'no person from the earlier check');
    const pid = (person as unknown as { id: string }).id;
    const a = await mkItem({ kind: 'chase', person_id: pid, due_date: '2099-02-01', title: `chase ${tag}` });
    const b = await mkItem({ kind: 'decide', title: `decide ${tag}`, status: 'dropped' });
    const byPerson = await store.listItems(userId, { person_id: pid });
    expect(byPerson.some((x) => x.id === a.id) && byPerson.every((x) => x.person_id === pid), 'person_id filter');
    const chases = await store.listItems(userId, { kind: 'chase', person_id: pid });
    expect(chases.length === byPerson.filter((x) => x.kind === 'chase').length && chases.some((x) => x.id === a.id), 'kind filter');
    const dropped = await store.listItems(userId, { status: 'dropped', kind: 'decide' });
    expect(dropped.some((x) => x.id === b.id) && dropped.every((x) => x.status === 'dropped' && x.kind === 'decide'), 'status filter');
    const later = await store.listItems(userId, { day: null });
    expect(later.some((x) => x.id === b.id) && later.every((x) => x.day === null), 'day null filter');
    expect((await store.listItems(userId, { day: slotDay })).length === 0, 'day filter on an empty day');
    expect((await store.listItems(userId, { person_id: randomUUID() })).length === 0, 'unknown person');
  });

  await check('items: an illegal row is a ConstraintError and nothing is stored', async () => {
    const before = (await store.listItems(userId)).length;
    expect(await rejects(store.insertItem(userId, newItem({ day: slotDay }, created))), 'day without slot');
    expect(await rejects(store.insertItem(userId, newItem({ slot: 1 }, created))), 'slot without day');
    expect(await rejects(store.insertItem(userId, newItem({ kind: 'decide', day: slotDay, slot: 1 }, created))), 'slot on a decide');
    expect(await rejects(store.insertItem(userId, newItem({ day: slotDay, slot: 4 }, created))), 'slot 4');
    expect(await rejects(store.insertItem(userId, newItem({ kind: 'chase' }, created))), 'chase with no person');
    expect(await rejects(store.insertItem(userId, newItem({ title: '' }, created))), 'empty title');
    expect(await rejects(store.insertItem(userId, newItem({ est_minutes: 4 }, created))), 'est_minutes 4');
    expect(await rejects(store.insertItem(userId, newItem({ person_id: randomUUID() }, created))), 'unknown person');
    const after = (await store.listItems(userId)).length;
    expect(after === before, `rows before ${before}, after ${after}`);
  });

  await check('items: a patch that breaks a constraint is a ConstraintError and changes nothing', async () => {
    const it = await mkItem({ title: `bad patch ${tag}` });
    expect(await rejects(store.patchItem(userId, it.id, { day: slotDay })), 'day without slot');
    expect(await rejects(store.patchItem(userId, it.id, { kind: 'chase' })), 'chase without person');
    const g = (await store.getItem(userId, it.id)) as ItemRow;
    expect(g.day === null && g.kind === 'do', 'the row changed');
  });

  const slotItems: ItemRow[] = [];
  await check('claimSlot: four at once on one day give slots 1, 2, 3 and one null (a full day)', async () => {
    for (let i = 0; i < 4; i++) slotItems.push(await mkItem({ title: `slot ${i} ${tag}` }));
    const got = await Promise.all(slotItems.map((it) => store.claimSlot(userId, it.id, slotDay)));
    const taken = got.filter((s): s is number => s !== null).sort();
    expect(taken.length === 3 && taken.join() === '1,2,3', `slots ${JSON.stringify(got)}`);
    expect(got.filter((s) => s === null).length === 1, 'exactly one null');
    const onDay = await store.listItems(userId, { day: slotDay });
    expect(onDay.length === 3, `${onDay.length} items on the day`);
  });

  await check('claimSlot: a second call for a seated item returns its slot; a full day gives null', async () => {
    const seated = (await store.listItems(userId, { day: slotDay }))[0] as ItemRow;
    expect((await store.claimSlot(userId, seated.id, slotDay)) === seated.slot, 'same slot again');
    const left = (await store.listItems(userId, { day: null })).find((x) => slotItems.some((s) => s.id === x.id));
    expect(left !== undefined, 'no unseated item');
    expect((await store.claimSlot(userId, (left as ItemRow).id, slotDay)) === null, 'full day');
    expect((await store.claimSlot(userId, randomUUID(), slotDay)) === null, 'unknown item');
    const dec = await mkItem({ kind: 'decide', title: `decide slot ${tag}` });
    expect(await rejects(store.claimSlot(userId, dec.id, slotDay)), 'a decide item');
  });

  await check('claimSlot: a freed slot is the next one claimed, lowest first', async () => {
    const onDay = await store.listItems(userId, { day: slotDay });
    const second = onDay.find((x) => x.slot === 2) as ItemRow;
    const out = await store.patchItem(userId, second.id, { day: null, slot: null });
    expect(out !== null && out.day === null && out.slot === null, 'free the slot');
    const left = (await store.listItems(userId, { day: null })).find((x) => slotItems.some((s) => s.id === x.id)) as ItemRow;
    expect((await store.claimSlot(userId, left.id, slotDay)) === 2, 'lowest free slot is 2');
  });

  await check('items: a second item in a taken slot is a ConstraintError', async () => {
    expect(await rejects(store.insertItem(userId, newItem({ day: slotDay, slot: 1 }, created))), 'insert into slot 1');
    const loose = await mkItem({ title: `loose ${tag}` });
    expect(await rejects(store.patchItem(userId, loose.id, { day: slotDay, slot: 3 })), 'patch into slot 3');
    expect((await store.getItem(userId, loose.id))?.day === null, 'the loose item moved');
  });

  // Message times sit in a random second of 2090 or later, so a repeat run (or other real messages)
  // never falls between this run's messages. Spaced 1 s apart; indexes 0..5.
  const mBase = Date.UTC(2090, 0, 1) + Math.floor(Math.random() * 3e8) * 1000;
  const m = (i: number) => iso(mBase + i * 1000);
  const messageIds: string[] = [];
  await check('messages: insert, then list newest-first window returned oldest first with has_more', async () => {
    for (let i = 0; i < 3; i++) {
      const row = await store.insertMessage(userId, {
        role: i % 2 === 0 ? 'user' : 'assistant',
        blocks: [{ type: 'text', text: `contract ${tag} ${i}` }],
        usage: i === 1 ? { input_tokens: 3, model: 'contract' } : null,
        created_at: m(i),
      });
      messageIds.push(row.id);
      expect(row.origin === 'chat' && row.day === null && row.created_at === m(i), 'inserted row');
    }
    const page = await store.listMessages(userId, { before: iso(mBase + 2500), limit: 2 });
    expect(page.messages.length === 2, `page of ${page.messages.length}`);
    expect(page.messages.map((x) => x.id).join() === messageIds.slice(1).join(), 'order, oldest first');
    expect(page.has_more === true, 'has_more');
    const first = page.messages[0] as { usage: unknown; blocks: unknown };
    expect(JSON.stringify(first.usage) === JSON.stringify({ input_tokens: 3, model: 'contract' }), 'usage round trip');
    expect(JSON.stringify(first.blocks) === JSON.stringify([{ type: 'text', text: `contract ${tag} 1` }]), 'blocks round trip');
    const all = await store.listMessages(userId, { before: iso(mBase + 2500), limit: 1000 });
    expect(all.has_more === false, 'has_more false for a wide limit');
    expect(all.messages.length >= 3, 'wide read');
  });

  await check('messages: insertDailyMessage is true once and false the second time', async () => {
    const msg = { role: 'assistant' as const, origin: 'system' as const, blocks: [{ type: 'text' as const, text: `daily ${tag}` }], day: msgDay, created_at: m(4) };
    expect((await store.insertDailyMessage(userId, msg)) === true, 'first insert');
    expect((await store.insertDailyMessage(userId, { ...msg, created_at: m(5) })) === false, 'second insert');
    const other = `2095-${String(1 + (parseInt(tag.slice(2, 4), 16) % 12)).padStart(2, '0')}-${String(1 + (parseInt(tag.slice(6, 8), 16) % 28)).padStart(2, '0')}`;
    expect((await store.insertDailyMessage(userId, { ...msg, day: other, created_at: m(5) })) === true, 'another day');
    expect(await rejects(store.insertMessage(userId, { ...msg, created_at: m(5) })), 'insertMessage on a taken day');
  });

  await check('messages: countMessages counts by role and origin in [from, to)', async () => {
    const from = m(0);
    const to = m(3);
    expect((await store.countMessages(userId, { role: 'user', origin: 'chat', from, to })) === 2, 'user chat');
    expect((await store.countMessages(userId, { role: 'assistant', origin: 'chat', from, to })) === 1, 'assistant chat');
    expect((await store.countMessages(userId, { role: 'assistant', origin: 'chat', from, to: m(1) })) === 0, 'the end is left out');
    expect((await store.countMessages(userId, { role: 'assistant', origin: 'chat', from: m(1), to })) === 1, 'the start is kept');
    expect((await store.countMessages(userId, { role: 'assistant', origin: 'brief', from, to })) === 0, 'another origin');
    expect((await store.countMessages(otherUser, { role: 'user', origin: 'chat', from, to })) === 0, 'another user');
  });

  await check('calendar: replace overwrites the day, accepts a repeated block, and an empty list clears it', async () => {
    expect((await store.getCalendarDay(userId, calDay)).length === 0, 'unknown day starts empty');
    await store.replaceCalendarDay(userId, calDay, [
      { start_min: 600, end_min: 660 }, { start_min: 540, end_min: 570 }, { start_min: 600, end_min: 660 },
    ], created);
    // the memory store keeps a repeated block as given; the database store must drop it: compare the distinct blocks
    const first = [...new Set((await store.getCalendarDay(userId, calDay)).map((b) => `${b.start_min}-${b.end_min}`))].sort();
    expect(first.join() === '540-570,600-660', `first ${first.join()}`);
    await store.replaceCalendarDay(userId, calDay, [{ start_min: 700, end_min: 730 }], created);
    expect(JSON.stringify(await store.getCalendarDay(userId, calDay)) === JSON.stringify([{ start_min: 700, end_min: 730 }]), 'overwritten');
    await store.replaceCalendarDay(userId, calDay, [], created);
    expect((await store.getCalendarDay(userId, calDay)).length === 0, 'cleared');
  });

  await check('devices: upsert is idempotent on the token, updates env, and delete removes it', async () => {
    await store.upsertDevice(userId, { apns_token: deviceToken, env: 'development', updated_at: created });
    await store.upsertDevice(userId, { apns_token: deviceToken, env: 'production', updated_at: iso(base + 1000) });
    const mine = (await store.listDevices(userId)).filter((d) => d.apns_token === deviceToken);
    expect(mine.length === 1 && mine[0]?.env === 'production', `rows ${mine.length}`);
    await store.deleteDevice(userId, deviceToken);
    expect((await store.listDevices(userId)).every((d) => d.apns_token !== deviceToken), 'deleted');
    await store.deleteDevice(userId, deviceToken); // deleting nothing is fine
  });

  await check('connector tokens: insert, find by hash, list, touch, revoke', async () => {
    const hash = hex(32);
    const id = randomUUID();
    const t = await store.insertConnectorToken(userId, { id, token_hash: hash, label: `contract ${tag}`, created_at: created, last_used_at: null, revoked_at: null });
    expect(t.id === id && t.token_hash === hash && t.revoked_at === null, 'inserted row');
    const found = await store.findConnectorTokenByHash(hash);
    expect(found !== null && found.userId === userId && found.token.id === id, 'find by hash');
    expect((await store.findConnectorTokenByHash(hex(32))) === null, 'unknown hash');
    expect((await store.listConnectorTokens(userId)).some((x) => x.id === id), 'listed');
    await store.touchConnectorToken(userId, id, iso(base + 2000));
    expect((await store.listConnectorTokens(userId)).find((x) => x.id === id)?.last_used_at === iso(base + 2000), 'touched');
    expect(await rejects(store.insertConnectorToken(userId, { id: randomUUID(), token_hash: hash, label: 'dup', created_at: created, last_used_at: null, revoked_at: null })), 'duplicate hash');
    expect((await store.revokeConnectorToken(userId, id, iso(base + 3000))) === true, 'revoke');
    expect((await store.revokeConnectorToken(userId, id, iso(base + 4000))) === true, 'revoke again still true');
    expect((await store.revokeConnectorToken(userId, randomUUID(), iso(base + 4000))) === false, 'revoke unknown');
    const after = await store.findConnectorTokenByHash(hash);
    expect(after?.token.revoked_at === iso(base + 3000), 'the first revoke time is kept');
  });

  await check('isolation: another user sees none of this user\'s rows', async () => {
    const it = (await store.listItems(userId, {}))[0];
    expect(it !== undefined, 'the user has no items');
    expect((await store.getItem(otherUser, (it as ItemRow).id)) === null, 'getItem');
    expect((await store.listItems(otherUser)).length === 0, 'listItems');
    expect((await store.listPeople(otherUser)).length === 0, 'listPeople');
    expect((await store.listMessages(otherUser, { limit: 10 })).messages.length === 0, 'listMessages');
    expect((await store.listConnectorTokens(otherUser)).length === 0, 'listConnectorTokens');
    expect((await store.patchItem(otherUser, (it as ItemRow).id, { title: 'stolen' })) === null, 'patchItem');
    expect((await store.claimSlot(otherUser, (it as ItemRow).id, slotDay)) === null, 'claimSlot');
  });

  // ---- desk (4.2, 4.12). The user's own connection, if any, is put back afterwards. ----
  const originalDesk = await store.getDesk(userId).catch(() => null);
  const originalSealed = originalDesk ? await store.getDeskSecret(userId).catch(() => null) : null;
  const b64 = (n: number) => randomBytes(n).toString('base64url');
  const sealedA = `v1.${b64(12)}.${b64(45)}.${b64(16)}`;
  const sealedB = `v1.${b64(12)}.${b64(45)}.${b64(16)}`;
  const deskRow = (sealed: string, prefix: string): NewDeskConnection => ({
    address: 'https://sthyra-desk.vercel.app/api/v1',
    key_cipher: sealed,
    key_prefix: prefix,
    desk_name: `contract ${tag}`,
    status: 'ok',
    connected_at: iso(base),
    last_ok_at: iso(base),
    retry_at: null,
    refresh_tried_at: null,
    digest: null,
    digest_at: null,
  });
  const digest = {
    counts: { projects: 1, on_time: 0, late: 1, waiting_on_client: 0, changes_open: 2, invoices_to_chase: 0 },
    projects: [{ code: 'C-1', name: `contract ${tag}`, client_name: 'Client', late: true, late_days: 2, delivery: '1 Jan 2099' }],
    deadlines: { late: [{ project_code: 'C-1', project_name: `contract ${tag}`, name: 'Step', due_on: '2099-01-01', words: '2 days late' }], week: [] },
    replies_due: [{ deliverable_id: 'd-1', project_code: 'C-1', kind: 'Stills', reply_due_on: '2099-01-02' }],
  };

  await check('desk: put then get returns the row, never the sealed key', async () => {
    const put = await store.putDesk(userId, deskRow(sealedA, 'desk_contr'));
    const got = await store.getDesk(userId);
    expect(got !== null, 'no row after put');
    const g = got as DeskConnection;
    expect(g.address === 'https://sthyra-desk.vercel.app/api/v1' && g.key_prefix === 'desk_contr' && g.status === 'ok', 'fields');
    expect(g.desk_name === `contract ${tag}` && g.connected_at === iso(base) && g.digest === null && g.retry_at === null, 'other fields');
    expect(!('key_cipher' in g) && !('key_cipher' in put), 'key_cipher in a read');
    expect(!JSON.stringify(g).includes(sealedA) && !JSON.stringify(put).includes(sealedA), 'the sealed key in a read');
  });

  await check('desk: getDeskSecret returns the sealed key, and only to its user', async () => {
    expect((await store.getDeskSecret(userId)) === sealedA, 'sealed key');
    expect((await store.getDeskSecret(otherUser)) === null, 'another user read it');
    expect((await store.getDesk(otherUser)) === null, 'another user sees the row');
  });

  await check('desk: patchDesk changes only what it is given; the digest round-trips', async () => {
    const p = await store.patchDesk(userId, { status: 'key_off', retry_at: iso(base + 60_000), digest, digest_at: iso(base + 1000) });
    expect(p !== null && p.status === 'key_off' && p.retry_at === iso(base + 60_000), 'patch result');
    const g = (await store.getDesk(userId)) as DeskConnection;
    expect(JSON.stringify(g.digest) === JSON.stringify(digest) && g.digest_at === iso(base + 1000), 'digest round trip');
    expect(g.key_prefix === 'desk_contr' && g.last_ok_at === iso(base), 'an unpatched field changed');
    expect((await store.getDeskSecret(userId)) === sealedA, 'the sealed key changed');
    expect((await store.patchDesk(otherUser, { status: 'ok' })) === null, 'patch for a user without a row');
  });

  await check('desk: a second putDesk replaces the first connection', async () => {
    await store.putDesk(userId, deskRow(sealedB, 'desk_other'));
    const g = (await store.getDesk(userId)) as DeskConnection;
    expect(g.key_prefix === 'desk_other' && g.status === 'ok' && g.digest === null, 'replaced row');
    expect((await store.getDeskSecret(userId)) === sealedB, 'replaced sealed key');
  });

  await check('desk: deleteDesk removes the row; a second delete is false', async () => {
    expect((await store.deleteDesk(userId)) === true, 'first delete');
    expect((await store.getDesk(userId)) === null && (await store.getDeskSecret(userId)) === null, 'row still there');
    expect((await store.deleteDesk(userId)) === false, 'second delete');
  });

  await check('desk handled: putHandled is true once and false after; another user sees none', async () => {
    const ref = `contract:${tag}:reply:d-1:2099-01-02`;
    expect((await store.putHandled(userId, { ref, outcome: 'skipped', item_id: null, created_at: created })) === true, 'first put');
    expect((await store.putHandled(userId, { ref, outcome: 'added', item_id: null, created_at: created })) === false, 'second put');
    const mine = (await store.listHandled(userId)).filter((h) => h.ref === ref);
    expect(mine.length === 1 && mine[0]?.outcome === 'skipped', 'the first outcome stays');
    expect((await store.listHandled(otherUser)).length === 0, 'another user sees it');
  });

  const originalGate = await store.getDeskGate(userId).catch(() => null);
  await check('desk gate: a user without a row reads empty; put round-trips; another user sees none', async () => {
    expect(JSON.stringify(await store.getDeskGate(otherUser)) === JSON.stringify({ refused_at: [], busy_until: null }), 'empty read');
    const gate = { refused_at: [iso(base), iso(base + 1000)], busy_until: iso(base + 600_000) };
    await store.putDeskGate(userId, gate);
    expect(JSON.stringify(await store.getDeskGate(userId)) === JSON.stringify(gate), 'round trip');
    expect((await store.getDeskGate(otherUser)).refused_at.length === 0, 'another user sees it');
    await store.putDeskGate(userId, { refused_at: [], busy_until: null });
    expect(JSON.stringify(await store.getDeskGate(userId)) === JSON.stringify({ refused_at: [], busy_until: null }), 'cleared');
  });

  await check('settings: desk_prompt_dismissed persists', async () => {
    const before = (await store.getSettings(userId)).desk_prompt_dismissed;
    expect((await store.patchSettings(userId, { desk_prompt_dismissed: !before })).desk_prompt_dismissed === !before, 'patch');
    expect((await store.getSettings(userId)).desk_prompt_dismissed === !before, 'read');
    expect((await store.patchSettings(userId, { desk_prompt_dismissed: before })).desk_prompt_dismissed === before, 'restore');
  });

  await check('settings: listUserIds lists the user once, sorted', async () => {
    const ids = await store.listUserIds();
    expect(ids.filter((id) => id === userId).length === 1, 'user listed once');
    expect(ids.every((id, i) => i === 0 || (ids[i - 1] as string) < id), 'sorted');
    return `${ids.length} users`;
  });

  // Cleanup: whatever the checks above did, put back what the interface lets us.
  const cleanup: string[] = [];
  try {
    if (originalDesk && originalSealed) await store.putDesk(userId, { ...originalDesk, key_cipher: originalSealed });
    else await store.deleteDesk(userId);
  } catch {
    cleanup.push('desk');
  }
  try {
    await store.putDeskGate(userId, originalGate ?? { refused_at: [], busy_until: null });
  } catch {
    cleanup.push('desk gate');
  }
  for (const id of itemIds) {
    try {
      await store.patchItem(userId, id, { status: 'dropped', day: null, slot: null });
    } catch {
      cleanup.push(id);
    }
  }
  try {
    await store.replaceCalendarDay(userId, calDay, [], created);
    await store.deleteDevice(userId, deviceToken);
    if (originalSettings) {
      await store.patchSettings(userId, {
        display_name: originalSettings.display_name,
        day_start_min: originalSettings.day_start_min,
        day_end_min: originalSettings.day_end_min,
      });
    }
  } catch {
    cleanup.push('calendar/devices/settings');
  }
  results.push({
    name: 'cleanup: test items dropped, calendar and device removed, settings restored',
    pass: cleanup.length === 0,
    detail: cleanup.length === 0 ? `${itemIds.length} items dropped` : `could not clean ${cleanup.length}`,
  });
  return results;
}
