import type { Tool } from '@anthropic-ai/sdk/resources/messages';

/**
 * The assistant's tools (4.8), in the Messages API shape, all `strict: true`. Only declarations live here;
 * `live.ts` validates each call with zod and runs it. There is no tool that sends, deletes or pays.
 *
 * Strict-schema budget per request (structured outputs docs): at most 20 strict tools, 24 optional
 * parameters and 16 union-typed parameters across every strict schema, the reply schema included.
 * Used now: 10 tools, 12 optional (add_item 6, update_item 6), 6 unions (all in the reply schema).
 * Numeric and length limits are not allowed in strict schemas, so they are stated in the descriptions
 * and enforced by zod in `live.ts`.
 */
export const TOOLS: Tool[] = [
  {
    name: 'add_item',
    description:
      'File a new item. Call it at once for every capture: something he will do (kind "do"), a yes or no he owes (kind "decide"), or something another person owes him (kind "chase", which needs person_name and due_date). ' +
      'day defaults to "later"; "today" or "tomorrow" only for a do item. If that day already holds three, the item is still filed in Later and the result says day_full with the day\'s items.',
    input_schema: {
      type: 'object',
      properties: {
        kind: { type: 'string', enum: ['do', 'decide', 'chase'] },
        title: { type: 'string', description: 'Plain title, 1 to 140 characters, first letter capital, no full stop. "Render farm quote", "Renew the studio lease".' },
        short_title: { type: 'string', description: 'At most 24 characters. Give one when the title is longer than 24.' },
        person_name: { type: 'string', description: 'First name as he said it. For a chase: who owes it. For a do or decide: who it is for.' },
        due_date: { type: 'string', format: 'date', description: 'YYYY-MM-DD (IST), taken from the dates list in the state.' },
        est_minutes: { type: 'integer', description: 'Whole minutes, 5 to 480. Only when he says how long.' },
        window_label: { type: 'string', description: 'When in the day, at most 24 characters: "before noon", "by five".' },
        day: { type: 'string', enum: ['today', 'tomorrow', 'later'] },
      },
      required: ['kind', 'title'],
      additionalProperties: false,
    },
    strict: true,
  },
  {
    name: 'update_item',
    description:
      'Change fields of an open item he names: title, short title, person, due date, minutes or window. Only the fields given change. Not for moving between days (schedule_item) or closing (close_item).',
    input_schema: {
      type: 'object',
      properties: {
        item_id: { type: 'string', description: 'An id from the state.' },
        title: { type: 'string', description: '1 to 140 characters.' },
        short_title: { type: 'string', description: 'At most 24 characters.' },
        person_name: { type: 'string' },
        due_date: { type: 'string', format: 'date' },
        est_minutes: { type: 'integer', description: 'Whole minutes, 5 to 480.' },
        window_label: { type: 'string', description: 'At most 24 characters.' },
      },
      required: ['item_id'],
      additionalProperties: false,
    },
    strict: true,
  },
  {
    name: 'schedule_item',
    description:
      'Move a do item to today, tomorrow or later (no day). Today and tomorrow hold three each; a full day returns the error day_full with the day\'s items and changes nothing. An item that slipped three times returns needs_choice unless the day is "later".',
    input_schema: {
      type: 'object',
      properties: {
        item_id: { type: 'string', description: 'An id from the state.' },
        day: { type: 'string', enum: ['today', 'tomorrow', 'later'] },
      },
      required: ['item_id', 'day'],
      additionalProperties: false,
    },
    strict: true,
  },
  {
    name: 'close_item',
    description:
      'Close an item he names. "done": finished. "dropped": no longer wanted; the record is kept, nothing is deleted. "yes" or "no": the answer to a decide item.',
    input_schema: {
      type: 'object',
      properties: {
        item_id: { type: 'string', description: 'An id from the state.' },
        outcome: { type: 'string', enum: ['done', 'dropped', 'yes', 'no'] },
      },
      required: ['item_id', 'outcome'],
      additionalProperties: false,
    },
    strict: true,
  },
  {
    name: 'hand_off',
    description:
      'Give a do item to someone else. It becomes a chase on that person, due on due_date, and leaves his day.',
    input_schema: {
      type: 'object',
      properties: {
        item_id: { type: 'string', description: 'An id from the state.' },
        person_name: { type: 'string' },
        due_date: { type: 'string', format: 'date', description: 'YYYY-MM-DD (IST).' },
      },
      required: ['item_id', 'person_name', 'due_date'],
      additionalProperties: false,
    },
    strict: true,
  },
  {
    name: 'day_changed',
    description:
      'His day changed and he keeps one of today\'s open items. Every other open item on today moves to tomorrow (or Later when tomorrow is full). keep_item_id must be an open item on today.',
    input_schema: {
      type: 'object',
      properties: {
        keep_item_id: { type: 'string', description: 'The id of the item he keeps, from the state.' },
      },
      required: ['keep_item_id'],
      additionalProperties: false,
    },
    strict: true,
  },
  {
    name: 'set_person_phone',
    description:
      'Save a person\'s phone number when he gives one. Pass the number exactly as he wrote it; the server normalises it (10 digits get +91).',
    input_schema: {
      type: 'object',
      properties: {
        person_name: { type: 'string' },
        phone: { type: 'string' },
      },
      required: ['person_name', 'phone'],
      additionalProperties: false,
    },
    strict: true,
  },
  {
    name: 'find_items',
    description:
      'Read only. Search his items by words in the title or the person\'s name. Use it for closed history ("what did I drop last week"); the state already lists every open item. include_closed adds done and dropped items.',
    input_schema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Words to match; empty matches everything.' },
        include_closed: { type: 'boolean' },
      },
      required: ['query', 'include_closed'],
      additionalProperties: false,
    },
    strict: true,
  },
  // The two desk tools (T32): read only, always listed, connected or not, so the list never changes.
  {
    name: 'desk_overview',
    description:
      'Read only. The whole of Sthyra Desk, his project tool: counts, every project with its stage, forecast and what it waits on, and the deadlines that are late, this week and next week. ' +
      'Use it for questions about all projects or what is late on the desk. When the desk is busy the result may be the last stored copy, with as_of saying how old it is. ' +
      'An error result (desk_not_connected, desk_key_off, desk_busy, desk_unreachable) holds only the code.',
    input_schema: {
      type: 'object',
      properties: {},
      required: [],
      additionalProperties: false,
    },
    strict: true,
  },
  {
    name: 'desk_project',
    description:
      'Read only. One project on Sthyra Desk: stage, dates, milestones, deliverables, contract value, invoices, open tasks, team and contacts (names and roles only). ' +
      'query is a project code or part of a project or client name, 2 to 60 characters. Several matches give the error ambiguous with the matches; none gives not_found with the project list. ' +
      'Other error results: desk_not_connected, desk_key_off, desk_busy, desk_unreachable.',
    input_schema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'A project code ("STH-26-015") or part of a project or client name ("Banyan").' },
      },
      required: ['query'],
      additionalProperties: false,
    },
    strict: true,
  },
];
