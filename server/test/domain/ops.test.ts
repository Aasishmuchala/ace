import { beforeEach, describe, expect, it } from 'vitest';
import { createDomain, type RunOpOutcome } from '../../lib/domain';
import { createMemoryStore, type MemoryStore } from '../../lib/store/memory';
import { DEMO_NOW, DEMO_USER_ID, seedDesign, seedEmpty } from '../../lib/store/seed';

const U = DEMO_USER_ID;
const at = (iso: string) => new Date(iso);
const NOW = at(DEMO_NOW); // Mon 7 Dec 08:00 IST
const NEXT_DAY = at('2026-12-08T02:30:00Z'); // Tue 8 Dec 08:00 IST

let store: MemoryStore;
let domain: ReturnType<typeof createDomain>;

async function run(op: string, args: unknown = {}, now = NOW, actor: 'app' | 'assistant' | 'connector' | 'cron' = 'app') {
  return domain.runOp(U, op, args, { now, actor });
}
function ok(r: RunOpOutcome) {
  if (!r.ok) throw new Error(`expected ok, got ${r.code}: ${r.message}`);
  return r.result as any;
}
function fail(r: RunOpOutcome) {
  if (r.ok) throw new Error('expected failure');
  return r;
}

beforeEach(async () => {
  store = createMemoryStore();
  domain = createDomain(store);
  await seedDesign(store);
});

describe('add_item', () => {
  it('files a do item in Later by default and resolves the person case-insensitively', async () => {
    const r = ok(await run('add_item', { kind: 'do', title: 'Call the printer', person_name: 'ravi' }));
    expect(r.item.day).toBeNull();
    expect(r.item.person).toBe('Ravi');
    expect(r.item.kind).toBe('do');
    expect((await store.listPeople(U)).length).toBe(4);
  });

  it('creates a missing person and takes source from the actor (cron counts as app)', async () => {
    const a = ok(await run('add_item', { kind: 'do', title: 'One', person_name: 'Zed' }, NOW, 'assistant'));
    expect(a.item.person).toBe('Zed');
    expect(a.item.source).toBe('assistant');
    expect(ok(await run('add_item', { kind: 'do', title: 'Two' }, NOW, 'cron')).item.source).toBe('app');
    expect(ok(await run('add_item', { kind: 'do', title: 'Three' }, NOW, 'connector')).item.source).toBe('connector');
  });

  it('puts a do item on tomorrow with 30 minutes by default', async () => {
    const r = ok(await run('add_item', { kind: 'do', title: 'Plan the trip', day: 'tomorrow' }));
    expect(r.placed).toBe(true);
    expect(r.item.day).toBe('2026-12-08');
    expect(r.item.slot).toBe(1);
    expect(r.item.est_minutes).toBe(30);
  });

  it('fourth item on a full day is created in Later with placed:false and the day items', async () => {
    const r = ok(await run('add_item', { kind: 'do', title: 'Fourth thing', day: 'today' }));
    expect(r.placed).toBe(false);
    expect(r.day_full).toBe(true);
    expect(r.day_items.map((d: any) => d.item_id)).toEqual(['item-final-cut', 'item-client-contract', 'item-bank-call']);
    expect(r.day_items[0]).toEqual({ item_id: 'item-final-cut', title: 'Approve the final cut', short_title: 'Final cut', done: false });
    expect(r.item.day).toBeNull();
    expect(r.item.est_minutes).toBeNull();
    expect((await store.getItem(U, r.item.id))?.status).toBe('open');
  });

  it('chase without a person or a due date is missing_field', async () => {
    const a = fail(await run('add_item', { kind: 'chase', title: 'Invoice' }));
    expect(a.code).toBe('missing_field');
    expect(fail(await run('add_item', { kind: 'chase', title: 'Invoice', person_name: 'Ravi' })).code).toBe('missing_field');
    const c = ok(await run('add_item', { kind: 'chase', title: 'Invoice 2', person_name: 'Ravi', due_date: '2026-12-09' }));
    expect(c.item.kind).toBe('chase');
    expect(c.item.due_date).toBe('2026-12-09');
  });

  it('a day other than later on a non-do item is wrong_kind', async () => {
    expect(fail(await run('add_item', { kind: 'decide', title: 'Pick', day: 'today' })).code).toBe('wrong_kind');
    expect(fail(await run('add_item', { kind: 'chase', title: 'X', person_name: 'Ravi', due_date: '2026-12-09', day: 'tomorrow' })).code).toBe('wrong_kind');
    expect(ok(await run('add_item', { kind: 'decide', title: 'Pick', day: 'later' })).item.kind).toBe('decide');
  });

  it('rejects bad arguments', async () => {
    expect(fail(await run('add_item', { kind: 'do', title: '' })).code).toBe('bad_request');
    expect(fail(await run('add_item', { kind: 'do', title: 'x'.repeat(141) })).code).toBe('bad_request');
    expect(fail(await run('add_item', { title: 'No kind' })).code).toBe('missing_field');
    expect(fail(await run('nope', {})).code).toBe('bad_request');
  });
});

describe('update_item', () => {
  it('changes fields and returns the item', async () => {
    const r = ok(await run('update_item', { item_id: 'item-hire-editor', title: 'Hire two editors', short_title: 'Editors', est_minutes: 45, window_label: 'am', person_name: 'Meera', due_date: '2026-12-20' }));
    expect(r.item).toMatchObject({ title: 'Hire two editors', short_title: 'Editors', est_minutes: 45, window_label: 'am', person: 'Meera', due_date: '2026-12-20' });
  });
  it('with only item_id returns the item unchanged', async () => {
    const before = await store.getItem(U, 'item-hire-editor');
    const r = ok(await run('update_item', { item_id: 'item-hire-editor' }));
    expect(r.item.title).toBe('Hire a second editor');
    expect(await store.getItem(U, 'item-hire-editor')).toEqual(before);
  });
  it('not_found', async () => {
    expect(fail(await run('update_item', { item_id: 'ghost', title: 'x' })).code).toBe('not_found');
  });
});

describe('schedule and the slip rule', () => {
  it('takes the lowest free slot', async () => {
    ok(await run('drop', { item_id: 'item-client-contract' }));
    const r = ok(await run('schedule', { item_id: 'item-reel-feedback', day: 'today' }));
    expect(r.item.day).toBe('2026-12-07');
    expect(r.item.slot).toBe(2);
    expect(r.item.est_minutes).toBe(30);
    expect(r.item.slip_count).toBe(0);
  });
  it('full day: day_full with the day items, item unchanged', async () => {
    const f = fail(await run('schedule', { item_id: 'item-reel-feedback', day: 'today' }));
    expect(f.code).toBe('day_full');
    expect((f.details.day_items as unknown[]).length).toBe(3);
    expect((await store.getItem(U, 'item-reel-feedback'))?.day).toBeNull();
  });
  it('wrong_kind and not_found', async () => {
    expect(fail(await run('schedule', { item_id: 'item-hire-editor', day: 'today' })).code).toBe('wrong_kind');
    expect(fail(await run('schedule', { item_id: 'ghost', day: 'today' })).code).toBe('not_found');
  });
  it('moving off today slips once; moving a future-day item does not', async () => {
    const r = ok(await run('schedule', { item_id: 'item-bank-call', day: 'tomorrow' }));
    expect(r.item).toMatchObject({ day: '2026-12-08', slot: 1, slip_count: 1, needs_choice: false });
    const back = ok(await run('schedule', { item_id: 'item-bank-call', day: 'today' }));
    expect(back.item).toMatchObject({ day: '2026-12-07', slip_count: 1 });
    const later = ok(await run('schedule', { item_id: 'item-bank-call', day: 'later' }));
    expect(later.item).toMatchObject({ day: null, slot: null, slip_count: 2 });
  });
  it('leaving a future day does not count', async () => {
    ok(await run('schedule', { item_id: 'item-reel-feedback', day: 'tomorrow' }));
    const r = ok(await run('schedule', { item_id: 'item-reel-feedback', day: 'later' }));
    expect(r.item.slip_count).toBe(0);
  });
  it('three slips set needs_choice, then schedule refuses except to later', async () => {
    // the item slips at day 1 (today -> tomorrow), then twice more by rollover and re-scheduling
    ok(await run('schedule', { item_id: 'item-bank-call', day: 'tomorrow' })); // slip 1
    let r = ok(await run('schedule', { item_id: 'item-bank-call', day: 'today' }, NEXT_DAY)); // rollover? tomorrow slot is today now, no slip
    expect(r.item.slip_count).toBe(1);
    r = ok(await run('schedule', { item_id: 'item-bank-call', day: 'tomorrow' }, NEXT_DAY)); // slip 2
    expect(r.item.slip_count).toBe(2);
    r = ok(await run('schedule', { item_id: 'item-bank-call', day: 'later' }, NEXT_DAY)); // not on a slot of day<=today? it is tomorrow: no slip
    expect(r.item.slip_count).toBe(2);
    ok(await run('schedule', { item_id: 'item-bank-call', day: 'today' }, NEXT_DAY));
    r = ok(await run('schedule', { item_id: 'item-bank-call', day: 'later' }, NEXT_DAY)); // slip 3
    expect(r.item).toMatchObject({ slip_count: 3, needs_choice: true });
    const f = fail(await run('schedule', { item_id: 'item-bank-call', day: 'today' }, NEXT_DAY));
    expect(f.code).toBe('needs_choice');
    expect(ok(await run('schedule', { item_id: 'item-bank-call', day: 'later' }, NEXT_DAY)).item.needs_choice).toBe(true);
  });
});

describe('complete and reopen', () => {
  it('complete keeps the slot and does not change slip_count', async () => {
    const r = ok(await run('complete', { item_id: 'item-final-cut' }));
    expect(r.item).toMatchObject({ status: 'done', day: '2026-12-07', slot: 1, slip_count: 0 });
    expect((await store.getItem(U, 'item-final-cut'))?.done_at).toBe(NOW.toISOString());
  });
  it('a done item still fills its slot', async () => {
    ok(await run('complete', { item_id: 'item-final-cut' }));
    expect(fail(await run('schedule', { item_id: 'item-reel-feedback', day: 'today' })).code).toBe('day_full');
  });
  it('reopen works on the same IST day, not after', async () => {
    ok(await run('complete', { item_id: 'item-final-cut' }));
    const r = ok(await run('reopen', { item_id: 'item-final-cut' }, at('2026-12-07T15:00:00Z')));
    expect(r.item.status).toBe('open');
    expect((await store.getItem(U, 'item-final-cut'))?.done_at).toBeNull();
    ok(await run('complete', { item_id: 'item-final-cut' }, at('2026-12-07T15:00:00Z')));
    expect(fail(await run('reopen', { item_id: 'item-final-cut' }, NEXT_DAY)).code).toBe('bad_request');
  });
  it('not_found', async () => {
    expect(fail(await run('complete', { item_id: 'ghost' })).code).toBe('not_found');
    expect(fail(await run('reopen', { item_id: 'ghost' })).code).toBe('not_found');
  });
});

describe('decide, drop, hand_off', () => {
  it('decide closes a decide item with the decision', async () => {
    const r = ok(await run('decide', { item_id: 'item-hire-editor', decision: 'yes' }));
    expect(r.item.status).toBe('done');
    expect((await store.getItem(U, 'item-hire-editor'))?.decision).toBe('yes');
  });
  it('decide on a non-decide is wrong_kind', async () => {
    expect(fail(await run('decide', { item_id: 'item-final-cut', decision: 'no' })).code).toBe('wrong_kind');
  });
  it('drop frees the slot without slip and never deletes', async () => {
    const r = ok(await run('drop', { item_id: 'item-bank-call' }));
    expect(r.item).toMatchObject({ status: 'dropped', day: null, slot: null, slip_count: 0 });
    expect(await store.getItem(U, 'item-bank-call')).not.toBeNull();
    expect(ok(await run('schedule', { item_id: 'item-reel-feedback', day: 'today' })).item.slot).toBe(3);
  });
  it('hand_off turns a do into a chase', async () => {
    const r = ok(await run('hand_off', { item_id: 'item-bank-call', person_name: 'arun', due_date: '2026-12-12' }));
    expect(r.item).toMatchObject({ kind: 'chase', person: 'Arun', due_date: '2026-12-12', day: null, slot: null, slip_count: 0, needs_choice: false });
  });
  it('hand_off on a non-do is wrong_kind', async () => {
    expect(fail(await run('hand_off', { item_id: 'item-hire-editor', person_name: 'Arun', due_date: '2026-12-12' })).code).toBe('wrong_kind');
  });
});

describe('resolve_choice', () => {
  async function flagged() {
    await store.patchItem(U, 'item-reel-feedback', { slip_count: 3, needs_choice: true });
  }
  it('do clears the flag and schedules today', async () => {
    await flagged();
    ok(await run('drop', { item_id: 'item-bank-call' }));
    const r = ok(await run('resolve_choice', { item_id: 'item-reel-feedback', choice: 'do' }));
    expect(r.item).toMatchObject({ needs_choice: false, day: '2026-12-07', slot: 3 });
  });
  it('do on a full today returns day_full and keeps the flag', async () => {
    await flagged();
    const f = fail(await run('resolve_choice', { item_id: 'item-reel-feedback', choice: 'do' }));
    expect(f.code).toBe('day_full');
    expect((await store.getItem(U, 'item-reel-feedback'))?.needs_choice).toBe(true);
  });
  it('hand_off and drop', async () => {
    await flagged();
    expect(fail(await run('resolve_choice', { item_id: 'item-reel-feedback', choice: 'hand_off' })).code).toBe('missing_field');
    const h = ok(await run('resolve_choice', { item_id: 'item-reel-feedback', choice: 'hand_off', person_name: 'Ravi', due_date: '2026-12-14' }));
    expect(h.item).toMatchObject({ kind: 'chase', needs_choice: false, slip_count: 0 });
    await store.patchItem(U, 'item-review-script', { slip_count: 3, needs_choice: true });
    expect(ok(await run('resolve_choice', { item_id: 'item-review-script', choice: 'drop' })).item.status).toBe('dropped');
  });
  it('not_found', async () => {
    expect(fail(await run('resolve_choice', { item_id: 'ghost', choice: 'drop' })).code).toBe('not_found');
  });
});

describe('day_changed', () => {
  it('moves the others to tomorrow with a slip each', async () => {
    const r = ok(await run('day_changed', { keep_item_id: 'item-bank-call' }));
    expect(r.item.id).toBe('item-bank-call');
    expect(r.overflow).toEqual([]);
    expect(r.moved.map((m: any) => [m.id, m.day, m.slot, m.slip_count])).toEqual([
      ['item-final-cut', '2026-12-08', 1, 1],
      ['item-client-contract', '2026-12-08', 2, 1],
    ]);
    expect((await store.getItem(U, 'item-bank-call'))?.slot).toBe(3);
  });
  it('done items stay', async () => {
    ok(await run('complete', { item_id: 'item-final-cut' }));
    ok(await run('day_changed', { keep_item_id: 'item-bank-call' }));
    expect(await store.getItem(U, 'item-final-cut')).toMatchObject({ day: '2026-12-07', slot: 1, status: 'done' });
  });
  it('overflow to Later when tomorrow is full', async () => {
    for (const t of ['A', 'B']) ok(await run('add_item', { kind: 'do', title: t, day: 'tomorrow' }));
    const r = ok(await run('day_changed', { keep_item_id: 'item-final-cut' }));
    expect(r.moved.map((m: any) => m.id)).toEqual(['item-client-contract', 'item-bank-call']);
    expect(r.moved[0].day).toBe('2026-12-08');
    expect(r.overflow).toEqual(['item-bank-call']);
    expect(await store.getItem(U, 'item-bank-call')).toMatchObject({ day: null, slot: null, slip_count: 1, status: 'open' });
  });
  it('not_today', async () => {
    expect(fail(await run('day_changed', { keep_item_id: 'item-reel-feedback' })).code).toBe('not_today');
    ok(await run('complete', { item_id: 'item-final-cut' }));
    expect(fail(await run('day_changed', { keep_item_id: 'item-final-cut' })).code).toBe('not_today');
    expect(fail(await run('day_changed', { keep_item_id: 'ghost' })).code).toBe('not_found');
  });
  it('a third slip sets needs_choice', async () => {
    await store.patchItem(U, 'item-final-cut', { slip_count: 2 });
    ok(await run('day_changed', { keep_item_id: 'item-bank-call' }));
    expect(await store.getItem(U, 'item-final-cut')).toMatchObject({ slip_count: 3, needs_choice: true });
  });
});

describe('log_chase, phone, settings', () => {
  it('log_chase counts', async () => {
    ok(await run('log_chase', { item_id: 'item-client-invoice' }));
    ok(await run('log_chase', { item_id: 'item-client-invoice' }));
    const row = await store.getItem(U, 'item-client-invoice');
    expect(row?.chase_count).toBe(2);
    expect(row?.last_chased_at).toBe(NOW.toISOString());
    expect(fail(await run('log_chase', { item_id: 'ghost' })).code).toBe('not_found');
  });
  it('set_person_phone normalises', async () => {
    expect(ok(await run('set_person_phone', { person_name: 'priya', phone: '98765 43210' })).person.phone_e164).toBe('919876543210');
    expect(ok(await run('set_person_phone', { person_name: 'Arun', phone: '09876543210' })).person.phone_e164).toBe('919876543210');
    expect(ok(await run('set_person_phone', { person_name: 'Arun', phone: '+44 20 7946 0958' })).person.phone_e164).toBe('442079460958');
    expect((await store.findPersonByName(U, 'Priya'))?.phone_e164).toBe('919876543210');
  });
  it('bad_phone', async () => {
    expect(fail(await run('set_person_phone', { person_name: 'Arun', phone: '12345' })).code).toBe('bad_phone');
    expect(fail(await run('set_person_phone', { person_name: 'Arun', phone: 'call me' })).code).toBe('bad_phone');
  });
  it('dismiss_suggestion and display name', async () => {
    ok(await run('dismiss_suggestion'));
    expect((await store.getSettings(U)).suggestion_dismissed_on).toBe('2026-12-07');
    expect(ok(await run('set_display_name', { name: ' Sam ' })).display_name).toBe('Sam');
    expect((await store.getSettings(U)).display_name).toBe('Sam');
    expect(fail(await run('set_display_name', { name: 'x'.repeat(41) })).code).toBe('bad_request');
    ok(await run('dismiss_desk_prompt'));
    expect((await store.getSettings(U)).desk_prompt_dismissed).toBe(true);
  });
});

describe('rollover', () => {
  it('slips open items with a past day, frees the slot, leaves done items', async () => {
    ok(await run('complete', { item_id: 'item-final-cut' }));
    await domain.ensureRollover(U, NEXT_DAY);
    expect(await store.getItem(U, 'item-client-contract')).toMatchObject({ day: null, slot: null, slip_count: 1 });
    expect(await store.getItem(U, 'item-final-cut')).toMatchObject({ day: '2026-12-07', slot: 1, status: 'done', slip_count: 0 });
    expect((await store.getSettings(U)).last_rollover_on).toBe('2026-12-08');
  });
  it('is idempotent within one IST day', async () => {
    await domain.ensureRollover(U, NEXT_DAY);
    await domain.ensureRollover(U, at('2026-12-08T10:00:00Z'));
    await run('dismiss_suggestion', {}, at('2026-12-08T17:00:00Z'));
    const bank = await store.getItem(U, 'item-bank-call');
    expect(bank?.slip_count).toBe(1);
  });
  it('runs before every operation', async () => {
    ok(await run('log_chase', { item_id: 'item-client-invoice' }, NEXT_DAY));
    expect((await store.getItem(U, 'item-final-cut'))?.slot).toBeNull();
  });
  it('the IST day, not the UTC day, decides (18:30Z is already tomorrow in IST)', async () => {
    await domain.ensureRollover(U, at('2026-12-07T18:29:00Z'));
    expect((await store.getItem(U, 'item-final-cut'))?.slot).toBe(1);
    await domain.ensureRollover(U, at('2026-12-07T18:30:00Z'));
    expect((await store.getItem(U, 'item-final-cut'))?.slot).toBeNull();
  });
  it('three days of rollover raise needs_choice', async () => {
    await domain.ensureRollover(U, NEXT_DAY);
    ok(await run('schedule', { item_id: 'item-client-contract', day: 'today' }, NEXT_DAY));
    await domain.ensureRollover(U, at('2026-12-09T02:30:00Z'));
    ok(await run('schedule', { item_id: 'item-client-contract', day: 'today' }, at('2026-12-09T02:30:00Z')));
    await domain.ensureRollover(U, at('2026-12-10T02:30:00Z'));
    expect(await store.getItem(U, 'item-client-contract')).toMatchObject({ slip_count: 3, needs_choice: true, day: null });
  });
});

describe('desk ops and shape', () => {
  it('desk_accept without a desk answers desk_not_connected', async () => {
    expect(fail(await run('desk_accept', { ref: 'x' })).code).toBe('desk_not_connected');
    expect(fail(await run('desk_skip', { ref: 'x' })).code).toBe('desk_not_connected');
  });
  it('item results carry the full shape', async () => {
    const r = ok(await run('update_item', { item_id: 'item-final-cut' }));
    expect(r.item).toEqual({
      id: 'item-final-cut',
      kind: 'do',
      title: 'Approve the final cut',
      short_title: 'Final cut',
      person: null,
      due_date: null,
      day: '2026-12-07',
      slot: 1,
      status: 'open',
      slip_count: 0,
      needs_choice: false,
      est_minutes: 60,
      window_label: 'before noon',
      source: 'app',
    });
  });
  it('works on an empty seed', async () => {
    await seedEmpty(store);
    const r = ok(await run('add_item', { kind: 'do', title: 'First', day: 'today' }));
    expect(r.item.slot).toBe(1);
    expect(r.item.id).toMatch(/^[0-9a-f-]{36}$/);
  });
  it('serialises concurrent operations: no two items share a slot', async () => {
    await seedEmpty(store);
    const rs = await Promise.all(Array.from({ length: 5 }, (_, i) => run('add_item', { kind: 'do', title: `T${i}`, day: 'today' })));
    const placed = rs.map((r) => ok(r)).filter((r) => r.placed);
    expect(placed.length).toBe(3);
    expect(new Set(placed.map((r) => r.item.slot)).size).toBe(3);
  });
});
