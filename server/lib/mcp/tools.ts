import type { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { Day, DayName, EstMinutes, Id, ItemShape, Kind, PersonName, ShortTitle, Title, WindowLabel } from '../contract';
import { getDomain } from '../domain/instance';
import { logToolFailure } from '../http';
import { getStore } from '../store';
import { connectorContext } from './context';
import { BUCKETS, fromShape, readBucket, readDay, readPeople } from './items';

/** The eight tools of 4.9, in this order. No tool sends, deletes or pays, and none reads anything but ACE's own items (Decision 18). */
export const TOOL_NAMES = [
  'ace_get_day',
  'ace_list_items',
  'ace_list_people',
  'ace_add_item',
  'ace_update_item',
  'ace_schedule_item',
  'ace_close_item',
  'ace_hand_off',
] as const;

type ToolResult = {
  content: { type: 'text'; text: string }[];
  structuredContent: Record<string, unknown>;
  isError?: boolean;
};

/** Drops every key that names a phone, at any depth. The shapes above never carry one; this is the backstop. */
function scrub(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(scrub);
  if (v !== null && typeof v === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) if (!/phone/i.test(k)) out[k] = scrub(x);
    return out;
  }
  return v;
}

function ok(body: Record<string, unknown>): ToolResult {
  const clean = scrub(body) as Record<string, unknown>;
  return { content: [{ type: 'text', text: JSON.stringify(clean) }], structuredContent: clean };
}

/** Error details that may go back to Claude; anything else (inputs, internals) is left out. */
const SAFE_DETAILS = ['day_items', 'fields', 'kind', 'item_id', 'status'] as const;

function fail(code: string, message: string, details: Record<string, unknown> = {}): ToolResult {
  const kept: Record<string, unknown> = {};
  for (const k of SAFE_DETAILS) if (k in details) kept[k] = details[k];
  const body = scrub({ error: { code, message, details: kept } }) as Record<string, unknown>;
  return { content: [{ type: 'text', text: JSON.stringify(body) }], structuredContent: body, isError: true };
}

/** Runs a tool body; an unexpected failure is logged and becomes a fixed `server_error` result with no internals in it. */
async function guarded(tool: string, fn: () => Promise<ToolResult>): Promise<ToolResult> {
  try {
    return await fn();
  } catch (e) {
    logToolFailure('connector', tool, e);
    return fail('server_error', 'Something went wrong.');
  }
}

/**
 * One write through the domain, as the connector: on success the item is marked `source='connector'` and one
 * thread message "Connector added: {title}" / "Connector changed: {title}" (origin `connector`) is added.
 */
async function write(op: string, args: Record<string, unknown>, verb: 'added' | 'changed'): Promise<ToolResult> {
  const { userId, now } = connectorContext();
  const out = await getDomain().runOp(userId, op, args, { now, actor: 'connector' });
  // a store failure: thrown to `guarded`, which logs it and answers the fixed sentence
  if (!out.ok && out.cause !== undefined) throw out.cause;
  if (!out.ok) return fail(out.code, out.message, out.details);
  const parsed = ItemShape.safeParse(out.result.item);
  if (!parsed.success) return fail('server_error', 'Something went wrong.');
  const item = fromShape(parsed.data);
  const store = getStore();
  if (item.source !== 'connector') {
    await store.patchItem(userId, item.id, { source: 'connector' });
    item.source = 'connector';
  }
  await store.insertMessage(userId, {
    role: 'assistant',
    origin: 'connector',
    blocks: [{ type: 'text', text: `Connector ${verb}: ${item.title}` }],
    created_at: now.toISOString(),
  });
  const extra: Record<string, unknown> = {};
  if (op === 'add_item') {
    extra.placed = out.result.placed;
    if (out.result.day_full === true) {
      extra.day_full = true;
      extra.day_items = out.result.day_items;
    }
  }
  return ok({ item, ...extra });
}

/** Copies the defined keys of a parsed argument object (zod leaves absent optionals undefined). */
const defined = (a: Record<string, unknown>): Record<string, unknown> =>
  Object.fromEntries(Object.entries(a).filter(([, v]) => v !== undefined));

const READ = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;
const WRITE = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false } as const;

const itemId = Id.describe('The item id, as returned by a read tool.');
const dayName = DayName.describe('"today", "tomorrow" or "later" (no day).');
const isoDay = Day.describe('A date, YYYY-MM-DD (India time).');

export function registerTools(server: McpServer): void {
  server.registerTool(
    'ace_get_day',
    {
      title: 'Get the day',
      description:
        "Today's plan: the three items on today (by slot), open decisions waiting on his yes, chases due today or earlier, free and needed minutes, and the two summary lines shown on his Brief.",
      inputSchema: z.object({}),
      annotations: { title: 'Get the day', ...READ },
    },
    async () =>
      guarded('ace_get_day', async () => {
        const { userId, now } = connectorContext();
        return ok(await readDay(getStore(), userId, now));
      }),
  );

  server.registerTool(
    'ace_list_items',
    {
      title: 'List items',
      description:
        'Lists items in one bucket: today and tomorrow (the items placed on that day, by slot), decide (open decisions), chase (open things people owe him), later (open to-dos with no day), all_open. Optionally only those linked to one person.',
      inputSchema: z.object({
        bucket: z.enum(BUCKETS).describe('Which bucket to list.'),
        person: z.string().min(1).max(80).optional().describe("A person's name (case-insensitive) to filter by."),
      }),
      annotations: { title: 'List items', ...READ },
    },
    async ({ bucket, person }) =>
      guarded('ace_list_items', async () => {
        const { userId, now } = connectorContext();
        return ok(await readBucket(getStore(), userId, now, bucket, person));
      }),
  );

  server.registerTool(
    'ace_list_people',
    {
      title: 'List people',
      description: 'Per person: the open items they owe him (chases) and the open items he owes them.',
      inputSchema: z.object({}),
      annotations: { title: 'List people', ...READ },
    },
    async () =>
      guarded('ace_list_people', async () => {
        const { userId, now } = connectorContext();
        return ok(await readPeople(getStore(), userId, now));
      }),
  );

  server.registerTool(
    'ace_add_item',
    {
      title: 'Add an item',
      description:
        'Adds an item. kind "do" is a task for him (it may be placed on today or tomorrow, at most three per day); "decide" waits on his yes or no; "chase" is something a person owes him and needs person_name and due_date. If the day is full the item is still added, with no day, and the result says day_full.',
      inputSchema: z.object({
        kind: Kind.describe('"do", "decide" or "chase".'),
        title: Title.describe('What it is, 1 to 140 characters.'),
        short_title: ShortTitle.optional().describe('A short label, at most 24 characters.'),
        person_name: PersonName.optional().describe('The person it involves; created if new.'),
        due_date: isoDay.optional(),
        est_minutes: EstMinutes.optional().describe('Estimated minutes, 5 to 480 (a do item).'),
        window_label: WindowLabel.optional().describe('When in the day, e.g. "before noon".'),
        day: dayName.optional().describe('Only for kind "do": "today", "tomorrow" or "later" (the default).'),
      }),
      annotations: { title: 'Add an item', ...WRITE },
    },
    async (args) => guarded('ace_add_item', () => write('add_item', defined(args), 'added')),
  );

  server.registerTool(
    'ace_update_item',
    {
      title: 'Update an item',
      description: 'Changes the title, short title, person, due date, estimate or time window of an item.',
      inputSchema: z.object({
        item_id: itemId,
        title: Title.optional(),
        short_title: ShortTitle.optional(),
        person_name: PersonName.optional(),
        due_date: isoDay.optional(),
        est_minutes: EstMinutes.optional(),
        window_label: WindowLabel.optional(),
      }),
      annotations: { title: 'Update an item', ...WRITE, idempotentHint: true },
    },
    async (args) => guarded('ace_update_item', () => write('update_item', defined(args), 'changed')),
  );

  server.registerTool(
    'ace_schedule_item',
    {
      title: 'Schedule an item',
      description:
        'Moves a "do" item to today, tomorrow or later. A day holds three; when it is full the result is the error day_full with the items already there.',
      inputSchema: z.object({ item_id: itemId, day: dayName }),
      annotations: { title: 'Schedule an item', ...WRITE, idempotentHint: true },
    },
    async ({ item_id, day }) => guarded('ace_schedule_item', () => write('schedule', { item_id, day }, 'changed')),
  );

  server.registerTool(
    'ace_close_item',
    {
      title: 'Close an item',
      description:
        'Closes an item: "done" marks it finished, "dropped" drops it (it is kept, never deleted), "yes" or "no" answers a decision.',
      inputSchema: z.object({
        item_id: itemId,
        outcome: z.enum(['done', 'dropped', 'yes', 'no']).describe('"done", "dropped", "yes" or "no".'),
      }),
      annotations: { title: 'Close an item', ...WRITE, destructiveHint: true },
    },
    async ({ item_id, outcome }) =>
      guarded('ace_close_item', () => {
        if (outcome === 'done') return write('complete', { item_id }, 'changed');
        if (outcome === 'dropped') return write('drop', { item_id }, 'changed');
        return write('decide', { item_id, decision: outcome }, 'changed');
      }),
  );

  server.registerTool(
    'ace_hand_off',
    {
      title: 'Hand off an item',
      description: 'Hands a "do" item to a person: it becomes a chase owed by them, due on due_date.',
      inputSchema: z.object({ item_id: itemId, person_name: PersonName, due_date: isoDay }),
      annotations: { title: 'Hand off an item', ...WRITE },
    },
    async ({ item_id, person_name, due_date }) => guarded('ace_hand_off', () => write('hand_off', { item_id, person_name, due_date }, 'changed')),
  );
}
