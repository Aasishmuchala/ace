import type { DeskDigest } from '../contract/desk';
import { parseDeliverables, parseOverview } from './shape';

/** Rebuild the digest from `/overview` and `/deliverables` answers. Names the kept fields; nothing else gets through. */
export function toDigest(overview: unknown, deliverables: unknown): DeskDigest {
  const o = parseOverview(overview);
  const d = parseDeliverables(deliverables);
  const row = (r: { project_code: string; project_name: string; name: string; due_on: string; words: string }) => ({
    project_code: r.project_code,
    project_name: r.project_name,
    name: r.name,
    due_on: r.due_on,
    words: r.words,
  });
  return {
    counts: {
      projects: o.counts.projects,
      on_time: o.counts.on_time,
      late: o.counts.late,
      waiting_on_client: o.counts.waiting_on_client,
      changes_open: o.counts.changes_open,
      invoices_to_chase: o.counts.invoices_to_chase,
    },
    projects: o.projects.slice(0, 50).map((p) => ({
      code: p.code,
      name: p.name,
      client_name: p.client_name,
      late: p.late,
      late_days: p.late_days,
      delivery: p.delivery,
    })),
    deadlines: {
      late: o.deadlines.late.slice(0, 20).map(row),
      week: o.deadlines.week.slice(0, 20).map(row),
    },
    replies_due: d.items
      .filter((x) => x.status === 'with_client' && !x.client_replied_on && !!x.reply_due_on)
      .slice(0, 20)
      .map((x) => ({
        deliverable_id: x.id,
        project_code: x.project_code,
        kind: x.kind,
        reply_due_on: x.reply_due_on as string,
      })),
  };
}
