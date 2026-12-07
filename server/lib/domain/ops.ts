import { randomUUID } from 'node:crypto';
import type { DayItem, DayName, ErrorCode, ItemShape, OpCall } from '../contract';
import { DeskError } from '../desk/errors';
import { acceptSuggestion, skipSuggestion } from '../desk/service';
import type { ItemRow, Person, Store } from '../store/types';
import { addDays, istDay, slipPatch } from './rollover';

export type Actor = 'app' | 'assistant' | 'connector' | 'cron';
export interface OpContext {
  now: Date;
  actor: Actor;
}
export type OpResult = Record<string, unknown>;

/** A failure of 4.3, carried up to `runOp`. */
export class OpError extends Error {
  constructor(
    public code: ErrorCode,
    message: string,
    public details: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = 'OpError';
  }
}

/** Private copy of the phone rule of 4.6 (a later task can point this at the shared rule). */
export function normalisePhone(input: string): string {
  const plus = input.trim().startsWith('+');
  let digits = input.replace(/\D/g, '');
  if (!plus) {
    if (digits.length === 10) digits = `91${digits}`;
    else if (digits.length === 11 && digits.startsWith('0')) digits = `91${digits.slice(1)}`;
  }
  if (digits.length < 8 || digits.length > 15) {
    throw new OpError('bad_phone', 'That does not look like a phone number.', { phone: input });
  }
  return digits;
}

/** `short(item)` of 4.6, private copy. */
function shortOf(it: Pick<ItemRow, 'title' | 'short_title'>): string {
  if (it.short_title) return it.short_title;
  return it.title.length <= 24 ? it.title : `${it.title.slice(0, 23)}…`;
}

const DEFAULT_EST = 30;

export async function applyOp(store: Store, userId: string, call: OpCall, ctx: OpContext): Promise<OpResult> {
  const nowIso = ctx.now.toISOString();
  const today = istDay(ctx.now);
  const tomorrow = addDays(today, 1);
  const source = ctx.actor === 'cron' ? 'app' : ctx.actor;

  const dayFor = (name: DayName): string | null => (name === 'today' ? today : name === 'tomorrow' ? tomorrow : null);

  async function shape(it: ItemRow): Promise<ItemShape> {
    let person: string | null = null;
    if (it.person_id) person = (await store.listPeople(userId)).find((p) => p.id === it.person_id)?.name ?? null;
    return {
      id: it.id,
      kind: it.kind,
      title: it.title,
      short_title: it.short_title,
      person,
      due_date: it.due_date,
      day: it.day,
      slot: it.slot,
      status: it.status,
      slip_count: it.slip_count,
      needs_choice: it.needs_choice,
      est_minutes: it.est_minutes,
      window_label: it.window_label,
      source: it.source,
    };
  }

  async function load(id: string): Promise<ItemRow> {
    const it = await store.getItem(userId, id);
    if (!it) throw new OpError('not_found', 'No such item.', { item_id: id });
    return it;
  }

  async function patch(it: ItemRow, p: Partial<ItemRow>): Promise<ItemRow> {
    const out = await store.patchItem(userId, it.id, { ...p, updated_at: nowIso });
    if (!out) throw new OpError('not_found', 'No such item.', { item_id: it.id });
    return out;
  }

  async function resolvePerson(name: string): Promise<Person> {
    return (await store.findPersonByName(userId, name)) ?? (await store.createPerson(userId, { name, created_at: nowIso }));
  }

  async function dayItems(day: string): Promise<DayItem[]> {
    const rows = (await store.listItems(userId, { day })).sort((a, b) => (a.slot ?? 0) - (b.slot ?? 0));
    return rows.map((r) => ({ item_id: r.id, title: r.title, short_title: shortOf(r), done: r.status === 'done' }));
  }

  async function dayFull(day: string): Promise<OpError> {
    const label = day === today ? 'Today' : 'Tomorrow';
    return new OpError('day_full', `${label} already has three.`, { day_items: await dayItems(day) });
  }

  /** The slip rule: leaving a slot whose day is today or earlier, uncompleted, counts. */
  const leavingSlip = (it: ItemRow): Partial<ItemRow> =>
    it.status === 'open' && it.day !== null && it.day <= today ? slipPatch(it, ctx.now) : {};

  function requireOpen(it: ItemRow): void {
    if (it.status !== 'open') throw new OpError('bad_request', 'That item is already closed.', { item_id: it.id, status: it.status });
  }

  /** Moves a `do` item to `target` (a day) or to Later (null). Throws `day_full`, leaving the item unchanged. */
  async function moveTo(it: ItemRow, target: string | null, extra: Partial<ItemRow> = {}): Promise<ItemRow> {
    if (target === null) return patch(it, { day: null, slot: null, ...leavingSlip(it), ...extra });
    if (it.day === target) return Object.keys(extra).length ? patch(it, extra) : it;
    const slot = await store.claimSlot(userId, it.id, target);
    if (slot === null) throw await dayFull(target);
    return patch(it, { est_minutes: it.est_minutes ?? DEFAULT_EST, ...leavingSlip(it), ...extra });
  }

  async function handOff(it: ItemRow, personName: string, due: string): Promise<ItemRow> {
    if (it.kind !== 'do') throw new OpError('wrong_kind', 'Only a do item can be handed off.', { kind: it.kind });
    requireOpen(it);
    const person = await resolvePerson(personName);
    return patch(it, {
      kind: 'chase',
      person_id: person.id,
      due_date: due,
      day: null,
      slot: null,
      slip_count: 0,
      needs_choice: false,
    });
  }

  async function drop(it: ItemRow): Promise<ItemRow> {
    if (it.status === 'dropped') return it;
    requireOpen(it);
    return patch(it, { status: 'dropped', day: null, slot: null });
  }

  const item = async (it: ItemRow): Promise<OpResult> => ({ item: await shape(it) });

  switch (call.op) {
    case 'add_item': {
      const a = call.args;
      const dayName = a.day ?? 'later';
      if (a.kind === 'chase') {
        const missing = [!a.person_name && 'person_name', !a.due_date && 'due_date'].filter(Boolean);
        if (missing.length) throw new OpError('missing_field', 'A chase needs a person and a due date.', { fields: missing });
      }
      if (dayName !== 'later' && a.kind !== 'do') {
        throw new OpError('wrong_kind', 'Only a do item can be scheduled.', { kind: a.kind });
      }
      const person = a.person_name ? await resolvePerson(a.person_name) : null;
      const row: ItemRow = {
        id: randomUUID(),
        kind: a.kind,
        title: a.title,
        short_title: a.short_title ?? null,
        status: 'open',
        person_id: person?.id ?? null,
        due_date: a.due_date ?? null,
        est_minutes: a.est_minutes ?? null,
        window_label: a.window_label ?? null,
        day: null,
        slot: null,
        slip_count: 0,
        needs_choice: false,
        decision: null,
        source,
        chase_count: 0,
        last_chased_at: null,
        created_at: nowIso,
        updated_at: nowIso,
        done_at: null,
      };
      let created = await store.insertItem(userId, row);
      const target = dayFor(dayName);
      if (target === null) return { item: await shape(created), placed: true };
      const slot = await store.claimSlot(userId, created.id, target);
      if (slot === null) {
        const full = await dayFull(target);
        return { item: await shape(created), placed: false, day_full: true, day_items: full.details.day_items };
      }
      created = await patch(created, { est_minutes: created.est_minutes ?? DEFAULT_EST });
      return { item: await shape(created), placed: true };
    }

    case 'update_item': {
      const a = call.args;
      const it = await load(a.item_id);
      const p: Partial<ItemRow> = {};
      if (a.title !== undefined) p.title = a.title;
      if (a.short_title !== undefined) p.short_title = a.short_title;
      if (a.due_date !== undefined) p.due_date = a.due_date;
      if (a.est_minutes !== undefined) p.est_minutes = a.est_minutes;
      if (a.window_label !== undefined) p.window_label = a.window_label;
      if (a.person_name !== undefined) p.person_id = (await resolvePerson(a.person_name)).id;
      if (Object.keys(p).length === 0) return item(it);
      return item(await patch(it, p));
    }

    case 'schedule': {
      const it = await load(call.args.item_id);
      if (it.kind !== 'do') throw new OpError('wrong_kind', 'Only a do item can be scheduled.', { kind: it.kind });
      if (it.needs_choice && call.args.day !== 'later') {
        throw new OpError('needs_choice', 'This one has slipped three times. Choose first.', { item_id: it.id });
      }
      requireOpen(it);
      return item(await moveTo(it, dayFor(call.args.day)));
    }

    case 'complete': {
      const it = await load(call.args.item_id);
      if (it.status === 'done') return item(it);
      requireOpen(it);
      return item(await patch(it, { status: 'done', done_at: nowIso }));
    }

    case 'reopen': {
      const it = await load(call.args.item_id);
      if (it.status === 'open') return item(it);
      if (it.status !== 'done' || it.done_at === null || istDay(new Date(it.done_at)) !== today) {
        throw new OpError('bad_request', 'Only an item finished today can be reopened.', { item_id: it.id });
      }
      return item(await patch(it, { status: 'open', done_at: null, decision: null }));
    }

    case 'decide': {
      const it = await load(call.args.item_id);
      if (it.kind !== 'decide') throw new OpError('wrong_kind', 'Only a decide item takes a decision.', { kind: it.kind });
      requireOpen(it);
      return item(await patch(it, { status: 'done', decision: call.args.decision, done_at: nowIso }));
    }

    case 'drop':
      return item(await drop(await load(call.args.item_id)));

    case 'hand_off': {
      const it = await load(call.args.item_id);
      return item(await handOff(it, call.args.person_name, call.args.due_date));
    }

    case 'resolve_choice': {
      const a = call.args;
      const it = await load(a.item_id);
      if (a.choice === 'drop') return item(await drop(it));
      if (a.choice === 'hand_off') {
        const missing = [!a.person_name && 'person_name', !a.due_date && 'due_date'].filter(Boolean);
        if (missing.length) throw new OpError('missing_field', 'Hand off needs a person and a due date.', { fields: missing });
        return item(await handOff(it, a.person_name as string, a.due_date as string));
      }
      if (it.kind !== 'do') throw new OpError('wrong_kind', 'Only a do item can be scheduled.', { kind: it.kind });
      requireOpen(it);
      // day_full leaves the flag set (moveTo throws before anything is written)
      return item(await moveTo(it, today, { needs_choice: false }));
    }

    case 'day_changed': {
      const keep = await load(call.args.keep_item_id);
      if (keep.status !== 'open' || keep.day !== today) {
        throw new OpError('not_today', 'That item is not an open item on today.', { item_id: keep.id });
      }
      const others = (await store.listItems(userId, { status: 'open', day: today }))
        .filter((r) => r.id !== keep.id)
        .sort((x, y) => (x.slot ?? 0) - (y.slot ?? 0));
      const moved: ItemShape[] = [];
      const overflow: string[] = [];
      for (const o of others) {
        const slot = await store.claimSlot(userId, o.id, tomorrow);
        if (slot === null) {
          overflow.push(o.id);
          moved.push(await shape(await patch(o, { day: null, slot: null, ...slipPatch(o, ctx.now) })));
        } else {
          moved.push(await shape(await patch(o, slipPatch(o, ctx.now))));
        }
      }
      return { item: await shape(keep), moved, overflow };
    }

    case 'log_chase': {
      const it = await load(call.args.item_id);
      return item(await patch(it, { chase_count: it.chase_count + 1, last_chased_at: nowIso }));
    }

    case 'set_person_phone': {
      const phone = normalisePhone(call.args.phone);
      const person = await resolvePerson(call.args.person_name);
      const out = await store.setPersonPhone(userId, person.id, phone);
      return { person: { id: person.id, name: person.name, phone_e164: out?.phone_e164 ?? phone } };
    }

    case 'dismiss_suggestion': {
      await store.patchSettings(userId, { suggestion_dismissed_on: today });
      return { suggestion_dismissed_on: today };
    }

    case 'set_display_name': {
      const name = call.args.name.trim();
      await store.patchSettings(userId, { display_name: name });
      return { display_name: name };
    }

    case 'dismiss_desk_prompt': {
      await store.patchSettings(userId, { desk_prompt_dismissed: true });
      return { desk_prompt_dismissed: true };
    }

    case 'desk_accept': {
      // The only way a desk fact becomes an item (4.12): an ordinary add_item, then the ref is recorded.
      const addItem = async (args: Extract<OpCall, { op: 'add_item' }>['args']) =>
        ((await applyOp(store, userId, { op: 'add_item', args }, ctx)).item as ItemShape).id;
      const { item_id } = await desk(() => acceptSuggestion(store, userId, call.args.ref, ctx.now, addItem));
      return item(await load(item_id));
    }

    case 'desk_skip':
      return desk(() => skipSuggestion(store, userId, call.args.ref, ctx.now));
  }
}

/** Runs a desk step; a desk error becomes the op error with the same code and fixed sentence. */
async function desk<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof DeskError) {
      throw new OpError(e.code, e.message, e.retryInS !== undefined ? { retry_in_s: e.retryInS } : {});
    }
    throw e;
  }
}
