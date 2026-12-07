import type { Block, Decision, Kind, MessageOrigin, Source, Status } from '../contract';
import type { DeskDigest } from '../contract/desk';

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

/** A desk connection as the store hands it out (4.2, 4.12). Never carries the sealed key. */
export interface DeskConnection {
  address: string;
  key_prefix: string;
  desk_name: string | null;
  status: 'ok' | 'key_off';
  connected_at: string;
  last_ok_at: string | null;
  retry_at: string | null;
  refresh_tried_at: string | null;
  digest: DeskDigest | null;
  digest_at: string | null;
}

/** A new connection: the row plus the sealed key (`v1.{iv}.{ciphertext}.{tag}`). */
export interface NewDeskConnection extends DeskConnection {
  key_cipher: string;
}

/** What a desk call may change on the row. The address, the key and its prefix change only by a new connect. */
export type DeskPatch = Partial<Pick<DeskConnection, 'desk_name' | 'status' | 'last_ok_at' | 'retry_at' | 'refresh_tried_at' | 'digest' | 'digest_at'>>;

export interface DeskHandled {
  ref: string;
  outcome: 'added' | 'skipped';
  item_id: string | null;
  created_at: string;
}

/**
 * A failed read or write in the store. `method` is the Store method and `code` the database's error code
 * (SQLSTATE), when there is one; the message is for tests only and never leaves the server.
 */
export class StoreError extends Error {
  constructor(
    message: string,
    public method?: string,
    public code?: string,
  ) {
    super(message);
    this.name = 'StoreError';
  }
}

/** Thrown by a store when a write would break an item constraint of 4.2 or a unique key. */
export class ConstraintError extends StoreError {
  constructor(message: string, method?: string, code?: string) {
    super(message, method, code);
    this.name = 'ConstraintError';
  }
}

/** Refused desk connects of one user and the wait a 429 asked for (`desk_gate`, migration 0005). */
export interface DeskGate {
  /** When the desk refused a key during connect; only the last 10 minutes matter. */
  refused_at: string[];
  /** No connect before this time (a 429 during connect). */
  busy_until: string | null;
}

export interface Store {
  // settings (a missing row reads as the defaults)
  getSettings(userId: string): Promise<Settings>;
  patchSettings(userId: string, patch: Partial<Settings>): Promise<Settings>;
  /** The `user_id` of every settings row, sorted (the scheduled jobs walk these). */
  listUserIds(): Promise<string[]>;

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
  /** How many messages of this role and origin were created in `[from, to)` (ISO times). */
  countMessages(userId: string, opts: { role: 'user' | 'assistant'; origin: MessageOrigin; from: string; to: string }): Promise<number>;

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

  // desk (4.12). Only getDeskSecret reads the sealed key, and only the desk service calls it, right before a desk call.
  getDesk(userId: string): Promise<DeskConnection | null>;
  getDeskSecret(userId: string): Promise<string | null>;
  /** Replaces any earlier connection of the user. */
  putDesk(userId: string, row: NewDeskConnection): Promise<DeskConnection>;
  /** Null when the user has no connection. */
  patchDesk(userId: string, patch: DeskPatch): Promise<DeskConnection | null>;
  /** Deletes the connection row (key and digest). True when there was one. */
  deleteDesk(userId: string): Promise<boolean>;
  listHandled(userId: string): Promise<DeskHandled[]>;
  /** False when the ref is already handled (the first outcome stays). */
  putHandled(userId: string, row: DeskHandled): Promise<boolean>;
  /** The connect gate; a user without a row reads as no refusals and no wait. */
  getDeskGate(userId: string): Promise<DeskGate>;
  /** Replaces the user's connect gate. */
  putDeskGate(userId: string, gate: DeskGate): Promise<void>;
}
