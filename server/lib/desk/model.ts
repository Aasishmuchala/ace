import type { DeskDigest } from '../contract/desk';
import { parseOverview, parseProject } from './shape';
import { clip } from './suggest';

// What the model may see of the desk (4.12). Each kept field is named here; nothing is copied wholesale,
// so a field the desk adds later, or one on the never-sent list, cannot get through.
// Every string becomes one line of at most 120 characters, with email-, phone- and tax-id-shaped text masked
// first (a contact typed into a task title or a note), and every list holds at most 20 entries.

const MAX_TEXT = 120;
/** The most entries of any list the model sees. */
export const MODEL_LIST_MAX = 20;

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g;
/** GSTIN: 2 digits, 5 letters, 4 digits, a letter, a letter or digit, Z, a letter or digit. A whole token. */
const GSTIN = /(?<![A-Za-z0-9])\d{2}[A-Za-z]{5}\d{4}[A-Za-z][A-Za-z0-9][Zz][A-Za-z0-9](?![A-Za-z0-9])/g;
/** PAN: 5 letters, 4 digits, a letter. A whole token. */
const PAN = /(?<![A-Za-z0-9])[A-Za-z]{5}\d{4}[A-Za-z](?![A-Za-z0-9])/g;
/**
 * A phone, or anything that may hold one: an optional `+`, then a whole run of 10 or more digits with at most one
 * space, dash, dot or bracket between two digits (a bracket may sit next to a space or a dash: `+91 (98450) 00000`).
 * Longer runs are masked too (`560001 9845012345`): over-masking is the safe side. Dates, amounts with commas,
 * short numbers and codes like TULA-0042 are left alone.
 */
const PHONE = /(?<!\d[ .()-]{0,2})(?<![\d+])\+?\(?\d(?:[ .-]?[()]?[ .-]?\d){9,}(?![ .()-]{0,2}\d)/g;

/** A date inside a run of digits (`2026-12-07 10:30` is ten digits): such a run is a date and time, not a phone. */
const DATE_IN_RUN = /(?:19|20)\d{2}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])|(?:0[1-9]|[12]\d|3[01])[-.](?:0[1-9]|1[0-2])[-.](?:19|20)\d{2}/;

/** Masks contact and tax-id shapes in free text: `[email]`, `[tax id]`, `[phone]`. */
export function mask(s: string): string {
  return s
    .replace(EMAIL, '[email]')
    .replace(GSTIN, '[tax id]')
    .replace(PAN, '[tax id]')
    .replace(PHONE, (run) => (DATE_IN_RUN.test(run) ? run : '[phone]'));
}

/**
 * Text longer than this is cut before masking, so the patterns never run over a long note (the email pattern
 * rescans a long run of letters from every start). Masking still comes before the 120-character clip, so a
 * contact that straddles character 120 is masked, not cut in half.
 */
const MASK_INPUT_MAX = 2_000;

/** One line, masked, at most 120 characters. */
export function line(s: string): string;
export function line(s: string | null | undefined): string | null;
export function line(s: string | null | undefined): string | null {
  if (s === null || s === undefined) return null;
  return clip(mask(s.replace(/\s+/g, ' ').trim().slice(0, MASK_INPUT_MAX).trimEnd()), MAX_TEXT);
}

const cap = <T>(list: readonly T[]): T[] => list.slice(0, MODEL_LIST_MAX);
const num = (n: number | null | undefined): number | null => (typeof n === 'number' && Number.isFinite(n) ? n : null);
const bool = (b: boolean | null | undefined): boolean | null => (typeof b === 'boolean' ? b : null);

interface DeadlineIn {
  project_code: string;
  project_name: string;
  name: string;
  due_on: string;
  words: string;
}
const deadline = (r: DeadlineIn) => ({
  project_code: line(r.project_code),
  project_name: line(r.project_name),
  name: line(r.name),
  due_on: line(r.due_on),
  words: line(r.words),
});

const counts = (c: DeskDigest['counts']) => ({
  projects: c.projects,
  on_time: c.on_time,
  late: c.late,
  waiting_on_client: c.waiting_on_client,
  changes_open: c.changes_open,
  invoices_to_chase: c.invoices_to_chase,
});

/** The `/overview` answer as the model sees it. Throws `DeskError('desk_unreachable')` when the answer does not fit. */
export function overviewForModel(overview: unknown) {
  const o = parseOverview(overview);
  return {
    today: line(o.today),
    counts: counts(o.counts),
    projects: cap(o.projects).map((p) => ({
      code: line(p.code),
      name: line(p.name),
      client_name: line(p.client_name),
      stage: line(p.stage),
      percent_done: num(p.percent_done),
      delivery: line(p.delivery),
      forecast: line(p.forecast),
      late: p.late,
      late_days: p.late_days,
      waiting: line(p.waiting),
      waiting_on_client: bool(p.waiting_on_client),
    })),
    late: cap(o.deadlines.late).map(deadline),
    this_week: cap(o.deadlines.week).map(deadline),
    next_week: cap(o.deadlines.next ?? []).map(deadline),
  };
}

/** The stored digest's counts and deadlines, for when the desk is busy or does not answer. `as_of` is its age label. */
export function digestForModel(digest: DeskDigest, asOf: string) {
  return {
    as_of: asOf,
    counts: counts(digest.counts),
    late: cap(digest.deadlines.late).map(deadline),
    this_week: cap(digest.deadlines.week).map(deadline),
  };
}

/** One `/projects/{code}` answer as the model sees it. No tax id, email, phone, address or id of any kind. */
export function projectForModel(project: unknown) {
  const p = parseProject(project);
  const openTasks = (p.tasks ?? [])
    .filter((t) => t.status !== 'done')
    .sort((a, b) => {
      const x = a.due_on ?? '9999-99-99';
      const y = b.due_on ?? '9999-99-99';
      return x < y ? -1 : x > y ? 1 : 0;
    })
    .slice(0, MODEL_LIST_MAX);
  return {
    code: line(p.code),
    name: line(p.name),
    client_name: line(p.client_name),
    type: line(p.type),
    stage: line(p.stage),
    start_on: line(p.start_on),
    delivery_on: line(p.delivery_on),
    delivered_on: line(p.delivered_on),
    manager_name: line(p.manager_name),
    tasks_done: num(p.tasks_done),
    tasks_total: num(p.tasks_total),
    deliverables_approved: num(p.deliverables_approved),
    deliverables_total: num(p.deliverables_total),
    next_milestone: p.next_milestone
      ? { name: line(p.next_milestone.name), due_on: line(p.next_milestone.due_on), words: line(p.next_milestone.words) }
      : null,
    late: bool(p.late),
    late_days: num(p.late_days),
    forecast: line(p.forecast),
    waiting: line(p.waiting),
    contacts: cap(p.client?.contacts ?? []).map((c) => ({
      name: line(c.name),
      role: line(c.role),
      access: line(c.access),
      has_phone: typeof c.phone === 'string' && c.phone.trim() !== '',
    })),
    contract: p.contract ? { value: num(p.contract.value), status: line(p.contract.status), signed_on: line(p.contract.signed_on) } : null,
    terms: p.terms ? { rounds: num(p.terms.rounds), reply_days: num(p.terms.reply_days) } : null,
    invoices: cap(p.invoices ?? []).map((i) => ({
      milestone: line(i.milestone),
      amount: num(i.amount),
      raise_on: line(i.raise_on),
      raised_on: line(i.raised_on),
      due_on: line(i.due_on),
      paid_on: line(i.paid_on),
    })),
    deliverables: cap(p.deliverables ?? []).map((d) => ({
      kind: line(d.kind),
      status: line(d.status),
      round: num(d.round),
      rounds: num(d.rounds),
      first_draft_on: line(d.first_draft_on),
      final_on: line(d.final_on),
      shared_on: line(d.shared_on),
      reply_due_on: line(d.reply_due_on),
      client_replied_on: line(d.client_replied_on),
      approved_on: line(d.approved_on),
    })),
    milestones: cap(p.milestones ?? []).map((m) => ({
      name: line(m.name),
      due_on: line(m.due_on),
      done: bool(m.done),
      state: line(m.state),
      words: line(m.words),
      tasks_done: num(m.tasks_done),
      tasks_total: num(m.tasks_total),
    })),
    open_tasks: openTasks.map((t) => ({
      title: line(t.title),
      assignee_name: line(t.assignee_name),
      due_on: line(t.due_on),
      status: line(t.status),
      note: line(t.note),
    })),
    team: cap(p.team ?? []).map((t) => ({ user_name: line(t.user_name), role: line(t.role) })),
  };
}

export type OverviewForModel = ReturnType<typeof overviewForModel>;
export type ProjectForModel = ReturnType<typeof projectForModel>;
