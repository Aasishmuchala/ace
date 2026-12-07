import type { ItemShape } from '../contract';
import { istDay, addDays } from '../domain';
import { getDomain } from '../domain/instance';
import { getState } from '../domain/state';
import type { ItemRow, Person, Store } from '../store/types';

/** The item shape of 4.9. Phone numbers are never part of it. */
export interface ConnectorItem {
  id: string;
  kind: ItemRow['kind'];
  title: string;
  person: string | null;
  due_date: string | null;
  day: string | null;
  slot: number | null;
  status: ItemRow['status'];
  slip_count: number;
  needs_choice: boolean;
  est_minutes: number | null;
  source: ItemRow['source'];
}

export const BUCKETS = ['today', 'tomorrow', 'decide', 'chase', 'later', 'all_open'] as const;
export type Bucket = (typeof BUCKETS)[number];

/** Names each field it keeps, so nothing else (a phone, anything outside the item) can ride along. */
export function fromShape(it: ItemShape): ConnectorItem {
  return {
    id: it.id,
    kind: it.kind,
    title: it.title,
    person: it.person,
    due_date: it.due_date,
    day: it.day,
    slot: it.slot,
    status: it.status,
    slip_count: it.slip_count,
    needs_choice: it.needs_choice,
    est_minutes: it.est_minutes,
    source: it.source,
  };
}

function fromRow(it: ItemRow, names: Map<string, string>): ConnectorItem {
  return {
    id: it.id,
    kind: it.kind,
    title: it.title,
    person: it.person_id ? (names.get(it.person_id) ?? null) : null,
    due_date: it.due_date,
    day: it.day,
    slot: it.slot,
    status: it.status,
    slip_count: it.slip_count,
    needs_choice: it.needs_choice,
    est_minutes: it.est_minutes,
    source: it.source,
  };
}

const bySlot = (a: ItemRow, b: ItemRow) => (a.slot ?? 0) - (b.slot ?? 0);
const byCreated = (a: ItemRow, b: ItemRow) => (a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : 0);
const byDue = (a: ItemRow, b: ItemRow) => {
  const da = a.due_date ?? '9999-99-99';
  const db = b.due_date ?? '9999-99-99';
  return da < db ? -1 : da > db ? 1 : byCreated(a, b);
};

interface Snapshot {
  today: string;
  people: Person[];
  names: Map<string, string>;
  open: ItemRow[];
}

/** Rollover first (4.3: before every state read), then one read of people and open items. */
async function snapshot(store: Store, userId: string, now: Date): Promise<Snapshot> {
  await getDomain().ensureRollover(userId, now);
  const [people, open] = await Promise.all([store.listPeople(userId), store.listItems(userId, { status: 'open' })]);
  return { today: istDay(now), people, names: new Map(people.map((p) => [p.id, p.name])), open };
}

/** Items placed on `day` (open and done; dropped items have no day), by slot. */
async function onDay(store: Store, userId: string, day: string): Promise<ItemRow[]> {
  return (await store.listItems(userId, { day })).filter((i) => i.status !== 'dropped').sort(bySlot);
}

/** `ace_get_day`: today's three, open decisions, chases due, free and needed minutes, the two summary lines. */
export async function readDay(store: Store, userId: string, now: Date) {
  const s = await snapshot(store, userId, now);
  const three = await onDay(store, userId, s.today);
  const state = await getState(store, userId, now, { forApp: false });
  const card = state.brief.day;
  return {
    today: s.today,
    three: three.map((i) => fromRow(i, s.names)),
    decisions: s.open.filter((i) => i.kind === 'decide').sort(byCreated).map((i) => fromRow(i, s.names)),
    chases_due: s.open
      .filter((i) => i.kind === 'chase' && (i.due_date ?? '9999-99-99') <= s.today)
      .sort(byDue)
      .map((i) => fromRow(i, s.names)),
    calendar_known: card.calendar_known,
    free_minutes: card.free_minutes,
    needed_minutes: card.needed_minutes,
    summary: state.brief.summary,
    day_line: [card.line_accent, card.line_rest].filter((t) => t !== '').join(' '),
  };
}

/** `ace_list_items`: one bucket of 4.2, optionally for one person (name, case-insensitive). */
export async function readBucket(store: Store, userId: string, now: Date, bucket: Bucket, person?: string) {
  const s = await snapshot(store, userId, now);
  let rows: ItemRow[];
  switch (bucket) {
    case 'today':
      rows = await onDay(store, userId, s.today);
      break;
    case 'tomorrow':
      rows = await onDay(store, userId, addDays(s.today, 1));
      break;
    case 'decide':
      rows = s.open.filter((i) => i.kind === 'decide').sort(byCreated);
      break;
    case 'chase':
      rows = s.open.filter((i) => i.kind === 'chase').sort(byDue);
      break;
    case 'later':
      rows = s.open.filter((i) => i.kind === 'do' && i.day === null).sort(byCreated);
      break;
    case 'all_open':
      rows = [...s.open].sort(byCreated);
      break;
  }
  if (person !== undefined && person.trim() !== '') {
    const want = person.trim().toLowerCase();
    const ids = new Set(s.people.filter((p) => p.name.toLowerCase() === want).map((p) => p.id));
    rows = rows.filter((i) => i.person_id !== null && ids.has(i.person_id));
  }
  return { bucket, ...(person !== undefined ? { person } : {}), items: rows.map((i) => fromRow(i, s.names)) };
}

/** `ace_list_people`: per person, the open items they owe him (chases) and the ones he owes them. */
export async function readPeople(store: Store, userId: string, now: Date) {
  const s = await snapshot(store, userId, now);
  const out: { name: string; owes_you: ConnectorItem[]; you_owe: ConnectorItem[]; earliest: string }[] = [];
  for (const p of s.people) {
    const owesYou = s.open.filter((i) => i.kind === 'chase' && i.person_id === p.id).sort(byDue);
    const youOwe = s.open.filter((i) => i.kind !== 'chase' && i.person_id === p.id).sort(byDue);
    if (owesYou.length === 0 && youOwe.length === 0) continue;
    out.push({
      name: p.name,
      owes_you: owesYou.map((i) => fromRow(i, s.names)),
      you_owe: youOwe.map((i) => fromRow(i, s.names)),
      earliest: owesYou[0]?.due_date ?? '9999-99-99',
    });
  }
  out.sort((a, b) => (a.earliest < b.earliest ? -1 : a.earliest > b.earliest ? 1 : a.name.localeCompare(b.name)));
  return { people: out.map(({ earliest: _e, ...rest }) => rest) };
}
