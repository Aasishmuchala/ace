import { randomUUID } from 'node:crypto';
import {
  ConstraintError,
  type CalendarBlock,
  type ConnectorToken,
  type DeskConnection,
  type DeskGate,
  type DeskHandled,
  type DeskPatch,
  type Device,
  type ItemFilter,
  type ItemPatch,
  type ItemRow,
  type NewDeskConnection,
  type NewMessage,
  type Person,
  type Settings,
  type Store,
  type StoredMessage,
} from './types';

interface UserData {
  settings: Settings;
  people: Map<string, Person>;
  items: Map<string, ItemRow>;
  messages: StoredMessage[];
  calendar: Map<string, CalendarBlock[]>;
  devices: Map<string, Device>;
  tokens: Map<string, ConnectorToken>;
  desk: { row: DeskConnection; key_cipher: string } | null;
  handled: Map<string, DeskHandled>;
  gate: DeskGate | null;
}

export const DEFAULT_SETTINGS: Settings = {
  display_name: '',
  day_start_min: 480,
  day_end_min: 1200,
  suggestion_dismissed_on: null,
  last_rollover_on: null,
  desk_prompt_dismissed: false,
};

const clone = <T>(v: T): T => structuredClone(v);
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** The item constraints of 4.2, checked on every write so an illegal row can never be stored. */
function checkItem(it: ItemRow): void {
  const bad = (m: string): never => {
    throw new ConstraintError(`item ${it.id}: ${m}`);
  };
  if (!['do', 'decide', 'chase'].includes(it.kind)) bad('kind');
  if (typeof it.title !== 'string' || it.title.length < 1 || it.title.length > 140) bad('title length');
  if (it.short_title !== null && it.short_title.length > 24) bad('short_title length');
  if (!['open', 'done', 'dropped'].includes(it.status)) bad('status');
  if (it.est_minutes !== null && (!Number.isInteger(it.est_minutes) || it.est_minutes < 5 || it.est_minutes > 480)) bad('est_minutes');
  if (it.window_label !== null && it.window_label.length > 24) bad('window_label length');
  if ((it.day === null) !== (it.slot === null)) bad('day and slot must be set together');
  if (it.day !== null && !DAY.test(it.day)) bad('day format');
  if (it.slot !== null) {
    if (!Number.isInteger(it.slot) || it.slot < 1 || it.slot > 3) bad('slot range');
    if (it.kind !== 'do') bad('only a do item may hold a slot');
  }
  if (it.kind === 'chase' && (it.person_id === null || it.due_date === null)) bad('chase needs person_id and due_date');
  if (it.decision !== null && it.decision !== 'yes' && it.decision !== 'no') bad('decision');
  if (!['app', 'assistant', 'connector'].includes(it.source)) bad('source');
  if (!Number.isInteger(it.slip_count) || it.slip_count < 0) bad('slip_count');
  if (!Number.isInteger(it.chase_count) || it.chase_count < 0) bad('chase_count');
}

export class MemoryStore implements Store {
  private users = new Map<string, UserData>();

  /** Drops everything (used by `POST /api/dev/reset` and tests). */
  reset(): void {
    this.users = new Map();
  }

  private u(userId: string): UserData {
    let d = this.users.get(userId);
    if (!d) {
      d = {
        settings: { ...DEFAULT_SETTINGS },
        people: new Map(),
        items: new Map(),
        messages: [],
        calendar: new Map(),
        devices: new Map(),
        tokens: new Map(),
        desk: null,
        handled: new Map(),
        gate: null,
      };
      this.users.set(userId, d);
    }
    return d;
  }

  private slotTaken(d: UserData, day: string, slot: number, exceptId: string): boolean {
    for (const it of d.items.values()) if (it.id !== exceptId && it.day === day && it.slot === slot) return true;
    return false;
  }

  async getSettings(userId: string) {
    return clone(this.u(userId).settings);
  }
  async patchSettings(userId: string, patch: Partial<Settings>) {
    const d = this.u(userId);
    d.settings = { ...d.settings, ...patch };
    return clone(d.settings);
  }

  async findPersonByName(userId: string, name: string) {
    const key = name.trim().toLowerCase();
    for (const p of this.u(userId).people.values()) if (p.name.toLowerCase() === key) return clone(p);
    return null;
  }
  async createPerson(userId: string, input: { name: string; phone_e164?: string | null; id?: string; created_at: string }) {
    const d = this.u(userId);
    const name = input.name.trim();
    if (!name) throw new ConstraintError('person name is empty');
    const key = name.toLowerCase();
    for (const p of d.people.values()) if (p.name.toLowerCase() === key) throw new ConstraintError(`person ${name} exists`);
    const p: Person = { id: input.id ?? randomUUID(), name, phone_e164: input.phone_e164 ?? null, created_at: input.created_at };
    d.people.set(p.id, p);
    return clone(p);
  }
  async listPeople(userId: string) {
    return [...this.u(userId).people.values()].map(clone);
  }
  async setPersonPhone(userId: string, personId: string, phone: string | null) {
    const p = this.u(userId).people.get(personId);
    if (!p) return null;
    p.phone_e164 = phone;
    return clone(p);
  }

  async getItem(userId: string, id: string) {
    const it = this.u(userId).items.get(id);
    return it ? clone(it) : null;
  }
  async listItems(userId: string, filter: ItemFilter = {}) {
    const out: ItemRow[] = [];
    for (const it of this.u(userId).items.values()) {
      if (filter.status !== undefined && it.status !== filter.status) continue;
      if (filter.kind !== undefined && it.kind !== filter.kind) continue;
      if (filter.day !== undefined && it.day !== filter.day) continue;
      if (filter.person_id !== undefined && it.person_id !== filter.person_id) continue;
      out.push(clone(it));
    }
    return out;
  }
  async insertItem(userId: string, item: ItemRow) {
    const d = this.u(userId);
    const row = clone(item);
    if (d.items.has(row.id)) throw new ConstraintError(`item ${row.id} exists`);
    checkItem(row);
    if (row.person_id !== null && !d.people.has(row.person_id)) throw new ConstraintError('unknown person_id');
    if (row.day !== null && row.slot !== null && this.slotTaken(d, row.day, row.slot, row.id)) {
      throw new ConstraintError(`slot ${row.day} #${row.slot} is taken`);
    }
    d.items.set(row.id, row);
    return clone(row);
  }
  async patchItem(userId: string, id: string, patch: ItemPatch) {
    const d = this.u(userId);
    const cur = d.items.get(id);
    if (!cur) return null;
    const next: ItemRow = { ...cur, ...clone(patch), id: cur.id, created_at: cur.created_at };
    checkItem(next);
    if (next.person_id !== null && !d.people.has(next.person_id)) throw new ConstraintError('unknown person_id');
    if (next.day !== null && next.slot !== null && this.slotTaken(d, next.day, next.slot, id)) {
      throw new ConstraintError(`slot ${next.day} #${next.slot} is taken`);
    }
    d.items.set(id, next);
    return clone(next);
  }
  /** Synchronous body: nothing can interleave between finding the free slot and taking it. */
  async claimSlot(userId: string, itemId: string, day: string) {
    const d = this.u(userId);
    const it = d.items.get(itemId);
    if (!it) return null;
    if (it.kind !== 'do') throw new ConstraintError('only a do item may hold a slot');
    if (it.day === day && it.slot !== null) return it.slot;
    for (let slot = 1; slot <= 3; slot++) {
      if (!this.slotTaken(d, day, slot, itemId)) {
        d.items.set(itemId, { ...it, day, slot });
        return slot;
      }
    }
    return null;
  }

  async insertMessage(userId: string, msg: NewMessage) {
    const d = this.u(userId);
    const origin = msg.origin ?? 'chat';
    const day = msg.day ?? null;
    if (day !== null && d.messages.some((m) => m.origin === origin && m.day === day)) {
      throw new ConstraintError(`message ${origin} ${day} exists`);
    }
    const row: StoredMessage = {
      id: msg.id ?? randomUUID(),
      role: msg.role,
      origin,
      blocks: clone(msg.blocks),
      day,
      usage: msg.usage ?? null,
      created_at: msg.created_at,
    };
    d.messages.push(row);
    d.messages.sort((a, b) => (a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : 0));
    return clone(row);
  }
  async listMessages(userId: string, opts: { before?: string; limit: number }) {
    const all = this.u(userId).messages.filter((m) => opts.before === undefined || m.created_at < opts.before);
    const has_more = all.length > opts.limit;
    return { messages: all.slice(Math.max(0, all.length - opts.limit)).map(clone), has_more };
  }
  async insertDailyMessage(userId: string, msg: NewMessage & { day: string }) {
    const d = this.u(userId);
    const origin = msg.origin ?? 'chat';
    if (d.messages.some((m) => m.origin === origin && m.day === msg.day)) return false;
    await this.insertMessage(userId, { ...msg, origin });
    return true;
  }

  async countMessages(userId: string, opts: { role: 'user' | 'assistant'; origin: StoredMessage['origin']; from: string; to: string }) {
    return this.u(userId).messages.filter((m) => m.role === opts.role && m.origin === opts.origin && m.created_at >= opts.from && m.created_at < opts.to).length;
  }

  async replaceCalendarDay(userId: string, day: string, blocks: CalendarBlock[], _syncedAt: string) {
    const d = this.u(userId);
    if (blocks.length === 0) d.calendar.delete(day);
    else d.calendar.set(day, clone(blocks));
  }
  async getCalendarDay(userId: string, day: string) {
    return clone(this.u(userId).calendar.get(day) ?? []);
  }

  async upsertDevice(userId: string, device: Device) {
    // apns_token is unique across all users (4.2): a token registered by a new owner leaves the old one
    for (const [other, d] of this.users) if (other !== userId) d.devices.delete(device.apns_token);
    this.u(userId).devices.set(device.apns_token, clone(device));
  }
  async deleteDevice(userId: string, apnsToken: string) {
    this.u(userId).devices.delete(apnsToken);
  }
  async listDevices(userId: string) {
    return [...this.u(userId).devices.values()].map(clone);
  }
  /** Every user the store holds; each one has a settings value. */
  async listUserIds() {
    return [...this.users.keys()].sort();
  }

  async insertConnectorToken(userId: string, token: ConnectorToken) {
    for (const d of this.users.values()) {
      for (const t of d.tokens.values()) if (t.token_hash === token.token_hash) throw new ConstraintError('token hash exists');
    }
    this.u(userId).tokens.set(token.id, clone(token));
    return clone(token);
  }
  async findConnectorTokenByHash(tokenHash: string) {
    for (const [userId, d] of this.users) {
      for (const t of d.tokens.values()) if (t.token_hash === tokenHash) return { userId, token: clone(t) };
    }
    return null;
  }
  async listConnectorTokens(userId: string) {
    return [...this.u(userId).tokens.values()].map(clone);
  }
  async revokeConnectorToken(userId: string, id: string, at: string) {
    const t = this.u(userId).tokens.get(id);
    if (!t) return false;
    if (t.revoked_at === null) t.revoked_at = at;
    return true;
  }
  async touchConnectorToken(userId: string, id: string, at: string) {
    const t = this.u(userId).tokens.get(id);
    if (t) t.last_used_at = at;
  }

  async getDesk(userId: string) {
    const d = this.u(userId).desk;
    return d ? clone(d.row) : null;
  }
  async getDeskSecret(userId: string) {
    return this.u(userId).desk?.key_cipher ?? null;
  }
  async putDesk(userId: string, row: NewDeskConnection) {
    const { key_cipher, ...rest } = clone(row);
    const kept: DeskConnection = {
      address: rest.address,
      key_prefix: rest.key_prefix,
      desk_name: rest.desk_name,
      status: rest.status,
      connected_at: rest.connected_at,
      last_ok_at: rest.last_ok_at,
      retry_at: rest.retry_at,
      refresh_tried_at: rest.refresh_tried_at,
      digest: rest.digest,
      digest_at: rest.digest_at,
    };
    this.u(userId).desk = { row: kept, key_cipher };
    return clone(kept);
  }
  async patchDesk(userId: string, patch: DeskPatch) {
    const d = this.u(userId).desk;
    if (!d) return null;
    const p = clone(patch);
    for (const k of ['desk_name', 'status', 'last_ok_at', 'retry_at', 'refresh_tried_at', 'digest', 'digest_at'] as const) {
      if (p[k] !== undefined) (d.row as unknown as Record<string, unknown>)[k] = p[k];
    }
    return clone(d.row);
  }
  async deleteDesk(userId: string) {
    const d = this.u(userId);
    const had = d.desk !== null;
    d.desk = null;
    return had;
  }
  async listHandled(userId: string) {
    return [...this.u(userId).handled.values()].map(clone);
  }
  async putHandled(userId: string, row: DeskHandled) {
    const d = this.u(userId);
    if (typeof row.ref !== 'string' || row.ref.length < 1 || row.ref.length > 120) throw new ConstraintError('desk_handled: ref length');
    if (row.outcome !== 'added' && row.outcome !== 'skipped') throw new ConstraintError('desk_handled: outcome');
    if (d.handled.has(row.ref)) return false;
    d.handled.set(row.ref, clone(row));
    return true;
  }
  async getDeskGate(userId: string) {
    return clone(this.u(userId).gate ?? { refused_at: [], busy_until: null });
  }
  async putDeskGate(userId: string, gate: DeskGate) {
    this.u(userId).gate = { refused_at: [...gate.refused_at], busy_until: gate.busy_until };
  }
}

/** Per-process singleton. */
const g = globalThis as unknown as { __aceMemoryStore?: MemoryStore };
export const memoryStore: MemoryStore = (g.__aceMemoryStore ??= new MemoryStore());
export function createMemoryStore(): MemoryStore {
  return new MemoryStore();
}
