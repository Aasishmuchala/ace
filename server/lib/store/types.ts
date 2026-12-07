import type { Block, Decision, Kind, MessageOrigin, Source, Status } from '../contract';

/** Rows as the store keeps them (the tables of 4.2). Times are ISO 8601 UTC, days `YYYY-MM-DD`. */

export interface Settings {
  display_name: string;
  day_start_min: number;
  day_end_min: number;
  suggestion_dismissed_on: string | null;
  last_rollover_on: string | null;
  desk_prompt_dismissed: boolean;
}

export interface Person {
  id: string;
  name: string;
  phone_e164: string | null;
  created_at: string;
}

export interface ItemRow {
  id: string;
  kind: Kind;
  title: string;
  short_title: string | null;
  status: Status;
  person_id: string | null;
  due_date: string | null;
  est_minutes: number | null;
  window_label: string | null;
  day: string | null;
  slot: number | null;
  slip_count: number;
  needs_choice: boolean;
  decision: Decision | null;
  source: Source;
  chase_count: number;
  last_chased_at: string | null;
  created_at: string;
  updated_at: string;
  done_at: string | null;
}

export type ItemPatch = Partial<Omit<ItemRow, 'id' | 'created_at'>>;

export interface ItemFilter {
  status?: Status;
  kind?: Kind;
  /** A day string, or `null` for items with no day (Later). Omit for no filter. */
  day?: string | null;
  person_id?: string;
}

export interface StoredMessage {
  id: string;
  role: 'user' | 'assistant';
  origin: MessageOrigin;
  blocks: Block[];
  day: string | null;
  usage: unknown | null;
  created_at: string;
}

export interface NewMessage {
  id?: string;
  role: 'user' | 'assistant';
  origin?: MessageOrigin;
  blocks: Block[];
  day?: string | null;
  usage?: unknown | null;
  created_at: string;
}

export interface CalendarBlock {
  start_min: number;
  end_min: number;
}

export interface Device {
  apns_token: string;
  env: 'development' | 'production';
  updated_at: string;
}

export interface ConnectorToken {
  id: string;
  token_hash: string;
  label: string;
  created_at: string;
  last_used_at: string | null;
  revoked_at: string | null;
}

/** Thrown by a store when a write would break an item constraint of 4.2 or a unique key. */
export class ConstraintError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConstraintError';
  }
}

export interface Store {
  // settings (a missing row reads as the defaults)
  getSettings(userId: string): Promise<Settings>;
  patchSettings(userId: string, patch: Partial<Settings>): Promise<Settings>;

  // people (name match is case-insensitive)
  findPersonByName(userId: string, name: string): Promise<Person | null>;
  createPerson(userId: string, input: { name: string; phone_e164?: string | null; id?: string; created_at: string }): Promise<Person>;
  listPeople(userId: string): Promise<Person[]>;
  setPersonPhone(userId: string, personId: string, phone: string | null): Promise<Person | null>;

  // items
  getItem(userId: string, id: string): Promise<ItemRow | null>;
  listItems(userId: string, filter?: ItemFilter): Promise<ItemRow[]>;
  insertItem(userId: string, item: ItemRow): Promise<ItemRow>;
  patchItem(userId: string, id: string, patch: ItemPatch): Promise<ItemRow | null>;
  /** Atomically gives the item the lowest free slot 1..3 of `day`, or returns null when the day is full. */
  claimSlot(userId: string, itemId: string, day: string): Promise<number | null>;

  // messages
  insertMessage(userId: string, msg: NewMessage): Promise<StoredMessage>;
  /** Newest `limit` messages created before `before`, returned oldest first. */
  listMessages(userId: string, opts: { before?: string; limit: number }): Promise<{ messages: StoredMessage[]; has_more: boolean }>;
  /** Unique per (origin, day). Returns false when it already exists. */
  insertDailyMessage(userId: string, msg: NewMessage & { day: string }): Promise<boolean>;

  // calendar (no rows for a day means the calendar is unknown for it)
  replaceCalendarDay(userId: string, day: string, blocks: CalendarBlock[], syncedAt: string): Promise<void>;
  getCalendarDay(userId: string, day: string): Promise<CalendarBlock[]>;

  // devices
  upsertDevice(userId: string, device: Device): Promise<void>;
  deleteDevice(userId: string, apnsToken: string): Promise<void>;
  listDevices(userId: string): Promise<Device[]>;

  // connector tokens
  insertConnectorToken(userId: string, token: ConnectorToken): Promise<ConnectorToken>;
  findConnectorTokenByHash(tokenHash: string): Promise<{ userId: string; token: ConnectorToken } | null>;
  listConnectorTokens(userId: string): Promise<ConnectorToken[]>;
  revokeConnectorToken(userId: string, id: string, at: string): Promise<boolean>;
  touchConnectorToken(userId: string, id: string, at: string): Promise<void>;
}
