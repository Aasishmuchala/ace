import { beforeEach, describe, expect, it } from 'vitest';
import { createMemoryStore, type MemoryStore } from '../../lib/store/memory';
import { DEMO_USER_ID, seedDesign, seedEmpty } from '../../lib/store/seed';
import { ConstraintError, type ItemRow } from '../../lib/store/types';
import messages from '../../../contract/fixtures/messages.design.json';

const U = DEMO_USER_ID;
let store: MemoryStore;

function row(over: Partial<ItemRow> = {}): ItemRow {
  return {
    id: 'x1', kind: 'do', title: 'T', short_title: null, status: 'open', person_id: null, due_date: null,
    est_minutes: null, window_label: null, day: null, slot: null, slip_count: 0, needs_choice: false,
    decision: null, source: 'app', chase_count: 0, last_chased_at: null,
    created_at: '2026-12-07T00:00:00.000Z', updated_at: '2026-12-07T00:00:00.000Z', done_at: null, ...over,
  };
}

beforeEach(async () => {
  store = createMemoryStore();
  await seedEmpty(store);
});

describe('memory store constraints (4.2)', () => {
  it('day and slot come together', async () => {
    await expect(store.insertItem(U, row({ day: '2026-12-07' }))).rejects.toBeInstanceOf(ConstraintError);
    await expect(store.insertItem(U, row({ slot: 1 }))).rejects.toBeInstanceOf(ConstraintError);
  });
  it('a slot only for a do item, within 1..3', async () => {
    await expect(store.insertItem(U, row({ kind: 'decide', day: '2026-12-07', slot: 1 }))).rejects.toThrow(ConstraintError);
    await expect(store.insertItem(U, row({ day: '2026-12-07', slot: 4 }))).rejects.toThrow(ConstraintError);
  });
  it('chase needs a person and a due date', async () => {
    await expect(store.insertItem(U, row({ kind: 'chase' }))).rejects.toThrow(ConstraintError);
    const p = await store.createPerson(U, { name: 'Ravi', created_at: '2026-12-07T00:00:00.000Z' });
    await expect(store.insertItem(U, row({ kind: 'chase', person_id: p.id }))).rejects.toThrow(ConstraintError);
    await expect(store.insertItem(U, row({ kind: 'chase', person_id: p.id, due_date: '2026-12-09' }))).resolves.toBeTruthy();
  });
  it('slot is unique per day and a rejected patch changes nothing', async () => {
    await store.insertItem(U, row({ id: 'a', day: '2026-12-07', slot: 1 }));
    await expect(store.insertItem(U, row({ id: 'b', day: '2026-12-07', slot: 1 }))).rejects.toThrow(ConstraintError);
    await store.insertItem(U, row({ id: 'b', day: '2026-12-07', slot: 2 }));
    await expect(store.patchItem(U, 'b', { slot: 1 })).rejects.toThrow(ConstraintError);
    expect((await store.getItem(U, 'b'))?.slot).toBe(2);
  });
  it('field limits', async () => {
    await expect(store.insertItem(U, row({ title: '' }))).rejects.toThrow(ConstraintError);
    await expect(store.insertItem(U, row({ title: 'x'.repeat(141) }))).rejects.toThrow(ConstraintError);
    await expect(store.insertItem(U, row({ short_title: 'x'.repeat(25) }))).rejects.toThrow(ConstraintError);
    await expect(store.insertItem(U, row({ est_minutes: 4 }))).rejects.toThrow(ConstraintError);
    await expect(store.insertItem(U, row({ est_minutes: 481 }))).rejects.toThrow(ConstraintError);
    await expect(store.insertItem(U, row({ window_label: 'x'.repeat(25) }))).rejects.toThrow(ConstraintError);
  });
});

describe('claimSlot', () => {
  it('takes the lowest free slot, is atomic, returns null when full', async () => {
    for (const id of ['a', 'b', 'c', 'd']) await store.insertItem(U, row({ id }));
    const got = await Promise.all(['a', 'b', 'c', 'd'].map((id) => store.claimSlot(U, id, '2026-12-07')));
    expect(got.filter((s) => s !== null).sort()).toEqual([1, 2, 3]);
    expect(got.filter((s) => s === null).length).toBe(1);
    expect((await store.listItems(U, { day: '2026-12-07' })).length).toBe(3);
  });
  it('reuses a freed slot', async () => {
    for (const id of ['a', 'b']) await store.insertItem(U, row({ id }));
    await store.claimSlot(U, 'a', '2026-12-07');
    await store.patchItem(U, 'a', { day: null, slot: null });
    expect(await store.claimSlot(U, 'b', '2026-12-07')).toBe(1);
  });
});

describe('other tables', () => {
  it('people are unique case-insensitively', async () => {
    await store.createPerson(U, { name: 'Ravi', created_at: 't' });
    await expect(store.createPerson(U, { name: 'RAVI', created_at: 't' })).rejects.toThrow(ConstraintError);
    expect((await store.findPersonByName(U, 'rAvI'))?.name).toBe('Ravi');
  });
  it('item filters', async () => {
    await seedDesign(store);
    expect((await store.listItems(U, { kind: 'chase' })).length).toBe(5);
    expect((await store.listItems(U, { day: null, kind: 'do' })).length).toBe(3);
    expect((await store.listItems(U, { person_id: 'person-ravi' })).length).toBe(3);
    expect((await store.listItems(U, { status: 'done' })).length).toBe(0);
  });
  it('messages list, paging and daily uniqueness', async () => {
    await seedDesign(store);
    const all = await store.listMessages(U, { limit: 30 });
    expect(all.messages.map((m) => m.id)).toEqual(messages.map((m) => m.id));
    expect(all.has_more).toBe(false);
    const page = await store.listMessages(U, { limit: 2, before: messages[4]!.created_at });
    expect(page.messages.map((m) => m.id)).toEqual(['msg-thread-03', 'msg-thread-04']);
    expect(page.has_more).toBe(true);
    const m = { role: 'assistant' as const, origin: 'brief' as const, blocks: [{ type: 'text' as const, text: 'Hi' }], day: '2026-12-07', created_at: '2026-12-07T02:30:00.000Z' };
    expect(await store.insertDailyMessage(U, m)).toBe(true);
    expect(await store.insertDailyMessage(U, m)).toBe(false);
  });
  it('calendar, devices and connector tokens', async () => {
    await store.replaceCalendarDay(U, '2026-12-07', [{ start_min: 480, end_min: 540 }], 't');
    expect(await store.getCalendarDay(U, '2026-12-07')).toEqual([{ start_min: 480, end_min: 540 }]);
    await store.replaceCalendarDay(U, '2026-12-07', [{ start_min: 600, end_min: 660 }], 't');
    expect((await store.getCalendarDay(U, '2026-12-07')).length).toBe(1);
    expect(await store.getCalendarDay(U, '2026-12-08')).toEqual([]);
    await store.upsertDevice(U, { apns_token: 't1', env: 'development', updated_at: 'a' });
    await store.upsertDevice(U, { apns_token: 't1', env: 'production', updated_at: 'b' });
    expect(await store.listDevices(U)).toEqual([{ apns_token: 't1', env: 'production', updated_at: 'b' }]);
    await store.deleteDevice(U, 't1');
    expect(await store.listDevices(U)).toEqual([]);
    await store.insertConnectorToken(U, { id: 'k1', token_hash: 'h', label: 'L', created_at: 'a', last_used_at: null, revoked_at: null });
    expect((await store.findConnectorTokenByHash('h'))?.userId).toBe(U);
    await store.touchConnectorToken(U, 'k1', 'b');
    expect(await store.revokeConnectorToken(U, 'k1', 'c')).toBe(true);
    expect((await store.listConnectorTokens(U))[0]).toMatchObject({ last_used_at: 'b', revoked_at: 'c' });
  });
  it('reset clears everything', async () => {
    await seedDesign(store);
    store.reset();
    expect(await store.listItems(U)).toEqual([]);
  });
});

describe('design seed (4.7)', () => {
  beforeEach(async () => {
    await seedDesign(store);
  });
  it('has the thirteen items and four people with the fixed ids', async () => {
    const ids = (await store.listItems(U)).map((i) => i.id).sort();
    expect(ids).toEqual(
      ['item-final-cut','item-client-contract','item-bank-call','item-hire-editor','item-january-budget','item-client-invoice','item-site-photos','item-reel-captions','item-render-quote','item-vendor-list','item-reel-feedback','item-review-script','item-reference-letter'].sort(),
    );
    expect((await store.listPeople(U)).map((p) => p.id).sort()).toEqual(['person-arun', 'person-meera', 'person-priya', 'person-ravi']);
    expect((await store.findPersonByName(U, 'ravi'))?.phone_e164).toBe('919812345678');
    expect((await store.getSettings(U)).display_name).toBe('Aasish');
  });
  it('hire-editor is three whole IST days old on 7 Dec', async () => {
    const c = (await store.getItem(U, 'item-hire-editor'))!.created_at;
    const ist = (iso: string) => new Date(Date.parse(iso) + 330 * 60_000).toISOString().slice(0, 10);
    expect(ist(c)).toBe('2026-12-04');
    expect(ist('2026-12-07T02:30:00.000Z')).toBe('2026-12-07');
    expect((await store.getItem(U, 'item-render-quote'))!.created_at < '2026-12-07T02:30:00.000Z').toBe(true);
    expect(ist((await store.getItem(U, 'item-render-quote'))!.created_at)).toBe('2026-12-07');
  });
  it('today has three slots, calendar blocks and the six thread messages', async () => {
    const today = await store.listItems(U, { day: '2026-12-07' });
    expect(today.map((i) => [i.id, i.slot, i.est_minutes, i.window_label])).toEqual([
      ['item-final-cut', 1, 60, 'before noon'],
      ['item-client-contract', 2, 30, 'after lunch'],
      ['item-bank-call', 3, 90, 'by five'],
    ]);
    expect((await store.getCalendarDay(U, '2026-12-07')).length).toBe(4);
    const msgs = await store.listMessages(U, { limit: 30 });
    expect(msgs.messages.length).toBe(6);
    expect(msgs.messages[3]!.blocks).toEqual(messages[3]!.blocks);
  });
});
