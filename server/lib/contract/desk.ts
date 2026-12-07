import { z } from 'zod';
import { Day } from './primitives';

// DeskCard and DeskSuggestion (4.5) live with the other state shapes; they are re-exported here so the desk code has one import.
export { DeskCard, DeskSuggestion } from './shapes';

/* ---- Digest (4.12): the only desk data ACE stores. No money, contacts or tax ids. ---- */

const Count = z.number().int().min(0);

export const DeskDigestDeadline = z.object({
  project_code: z.string(),
  project_name: z.string(),
  name: z.string(),
  due_on: Day,
  words: z.string(),
});
export type DeskDigestDeadline = z.infer<typeof DeskDigestDeadline>;

export const DeskDigest = z.object({
  counts: z.object({
    projects: Count,
    on_time: Count,
    late: Count,
    waiting_on_client: Count,
    changes_open: Count,
    invoices_to_chase: Count,
  }),
  projects: z
    .array(
      z.object({
        code: z.string(),
        name: z.string(),
        client_name: z.string(),
        late: z.boolean(),
        late_days: Count,
        delivery: z.string(),
      }),
    )
    .max(50),
  deadlines: z.object({
    late: z.array(DeskDigestDeadline).max(20),
    week: z.array(DeskDigestDeadline).max(20),
  }),
  replies_due: z
    .array(
      z.object({
        deliverable_id: z.string(),
        project_code: z.string(),
        kind: z.string(),
        reply_due_on: Day,
      }),
    )
    .max(20),
});
export type DeskDigest = z.infer<typeof DeskDigest>;
