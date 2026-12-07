import type { Message } from '../contract';
// A copy of contract/fixtures/messages.design.json kept inside server/, so the server builds on its own
// (scripts/sync-fixtures.sh refreshes it; test/store/fixture-copy.test.ts fails if the two differ).
import messagesDesign from './fixtures/messages.design.json';
import type { MemoryStore } from './memory';
import type { ItemRow, Store } from './types';

/** The one demo user (memory mode maps the dev bearer to it). */
export const DEMO_USER_ID = '00000000-0000-4000-8000-00000000ace0';
/** Demo clock of 4.7: Monday 08:00 IST. */
export const DEMO_NOW = '2026-12-07T02:30:00.000Z';
export const DEMO_DAY = '2026-12-07';

const PEOPLE = [
  { id: 'person-ravi', name: 'Ravi', phone_e164: '919812345678' },
  { id: 'person-priya', name: 'Priya', phone_e164: null },
  { id: 'person-arun', name: 'Arun', phone_e164: null },
  { id: 'person-meera', name: 'Meera', phone_e164: null },
];

type Seed = Partial<ItemRow> & Pick<ItemRow, 'id' | 'kind' | 'title'> & { created: string };

/** `created` is an IST date; 05:30 UTC is 11:00 IST on that date. */
const at = (istDate: string) => `${istDate}T05:30:00.000Z`;

const ITEMS: Seed[] = [
  { id: 'item-final-cut', kind: 'do', title: 'Approve the final cut', short_title: 'Final cut', created: at('2026-12-06'), day: DEMO_DAY, slot: 1, est_minutes: 60, window_label: 'before noon' },
  { id: 'item-client-contract', kind: 'do', title: 'Sign the client contract', short_title: 'Client contract', created: at('2026-12-06'), day: DEMO_DAY, slot: 2, est_minutes: 30, window_label: 'after lunch' },
  { id: 'item-bank-call', kind: 'do', title: 'Bank call about the loan', short_title: 'Bank call', created: at('2026-12-06'), day: DEMO_DAY, slot: 3, est_minutes: 90, window_label: 'by five' },
  { id: 'item-hire-editor', kind: 'decide', title: 'Hire a second editor', created: at('2026-12-04') },
  { id: 'item-january-budget', kind: 'decide', title: 'Approve the January budget', person_id: 'person-priya', created: at('2026-12-06') },
  { id: 'item-client-invoice', kind: 'chase', title: 'Client invoice', person_id: 'person-ravi', due_date: '2026-12-07', created: at('2026-12-03') },
  { id: 'item-site-photos', kind: 'chase', title: 'Site photos', person_id: 'person-ravi', due_date: '2026-12-10', created: at('2026-12-05') },
  { id: 'item-reel-captions', kind: 'chase', title: 'Reel captions', person_id: 'person-priya', due_date: '2026-12-09', created: at('2026-12-05') },
  // created 7 Dec IST, 06:00 (before the demo clock)
  { id: 'item-render-quote', kind: 'chase', title: 'Render farm quote', person_id: 'person-arun', due_date: '2026-12-10', created: '2026-12-07T00:30:00.000Z' },
  { id: 'item-vendor-list', kind: 'chase', title: 'Vendor list', person_id: 'person-arun', due_date: '2026-12-11', created: at('2026-12-05') },
  { id: 'item-reel-feedback', kind: 'do', title: 'Feedback on the reel', person_id: 'person-ravi', due_date: '2026-12-11', created: at('2026-12-05') },
  { id: 'item-review-script', kind: 'do', title: 'Review the script', person_id: 'person-priya', due_date: '2026-12-09', created: at('2026-12-05') },
  { id: 'item-reference-letter', kind: 'do', title: 'Reference letter', person_id: 'person-meera', due_date: '2026-12-12', created: at('2026-12-05') },
];

function toRow(s: Seed): ItemRow {
  const { created, ...rest } = s;
  return {
    short_title: null,
    status: 'open',
    person_id: null,
    due_date: null,
    est_minutes: null,
    window_label: null,
    day: null,
    slot: null,
    slip_count: 0,
    needs_choice: false,
    decision: null,
    source: 'app',
    chase_count: 0,
    last_chased_at: null,
    created_at: created,
    updated_at: created,
    done_at: null,
    ...rest,
  };
}

/** Loads the empty seed: nothing stored, default settings. Clears the store first when it can. */
export async function seedEmpty(store: Store & { reset?: () => void }, userId: string = DEMO_USER_ID): Promise<void> {
  store.reset?.();
  await store.getSettings(userId);
}

/** Loads the design seed of 4.7 (the store is reset first). */
export async function seedDesign(store: Store & { reset?: () => void }, userId: string = DEMO_USER_ID): Promise<void> {
  store.reset?.();
  // the design screens have no desk card (4.12): the connect prompt reads as dismissed
  await store.patchSettings(userId, { display_name: 'Aasish', desk_prompt_dismissed: true });
  for (const p of PEOPLE) await store.createPerson(userId, { ...p, created_at: at('2026-12-01') });
  for (const s of ITEMS) await store.insertItem(userId, toRow(s));
  await store.replaceCalendarDay(
    userId,
    DEMO_DAY,
    [
      { start_min: 480, end_min: 540 },
      { start_min: 580, end_min: 780 },
      { start_min: 810, end_min: 1020 },
      { start_min: 1050, end_min: 1200 },
    ],
    DEMO_NOW,
  );
  for (const m of messagesDesign as Message[]) {
    await store.insertMessage(userId, { id: m.id, role: m.role, origin: m.origin, blocks: m.blocks, created_at: m.created_at });
  }
}

export async function loadSeed(store: MemoryStore, name: 'design' | 'empty', userId: string = DEMO_USER_ID): Promise<void> {
  if (name === 'design') await seedDesign(store, userId);
  else await seedEmpty(store, userId);
}
