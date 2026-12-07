import type { DeskDigest } from '../contract/desk';
import { parseOverview, parseProject } from './shape';
import { clip } from './suggest';

// What the model may see of the desk (4.12). Each kept field is named here; nothing is copied wholesale,
// so a field the desk adds later, or one on the never-sent list, cannot get through.
// Every string becomes one line of at most 120 characters.

const MAX_TEXT = 120;

/** One line, at most 120 characters. */
export function line(s: string): string;
export function line(s: string | null | undefined): string | null;
export function line(s: string | null | undefined): string | null {
  if (s === null || s === undefined) return null;
  return clip(s.replace(/\s+/g, ' ').trim(), MAX_TEXT);
}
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
    projects: o.projects.slice(0, 30).map((p) => ({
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
    late: o.deadlines.late.slice(0, 20).map(deadline),
    this_week: o.deadlines.week.slice(0, 20).map(deadline),
    next_week: (o.deadlines.next ?? []).slice(0, 20).map(deadline),
  };
}

/** The stored digest's counts and deadlines, for when the desk is busy or does not answer. `as_of` is its age label. */
export function digestForModel(digest: DeskDigest, asOf: string) {
  return {
    as_of: asOf,
    counts: counts(digest.counts),
    late: digest.deadlines.late.slice(0, 20).map(deadline),
    this_week: digest.deadlines.week.slice(0, 20).map(deadline),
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
    .slice(0, 25);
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
    contacts: (p.client?.contacts ?? []).map((c) => ({
      name: line(c.name),
      role: line(c.role),
      access: line(c.access),
      has_phone: typeof c.phone === 'string' && c.phone.trim() !== '',
    })),
    contract: p.contract ? { value: num(p.contract.value), status: line(p.contract.status), signed_on: line(p.contract.signed_on) } : null,
    terms: p.terms ? { rounds: num(p.terms.rounds), reply_days: num(p.terms.reply_days) } : null,
    invoices: (p.invoices ?? []).map((i) => ({
      milestone: line(i.milestone),
      amount: num(i.amount),
      raise_on: line(i.raise_on),
      raised_on: line(i.raised_on),
      due_on: line(i.due_on),
      paid_on: line(i.paid_on),
    })),
    deliverables: (p.deliverables ?? []).map((d) => ({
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
    milestones: (p.milestones ?? []).map((m) => ({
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
    team: (p.team ?? []).map((t) => ({ user_name: line(t.user_name), role: line(t.role) })),
  };
}

export type OverviewForModel = ReturnType<typeof overviewForModel>;
export type ProjectForModel = ReturnType<typeof projectForModel>;
