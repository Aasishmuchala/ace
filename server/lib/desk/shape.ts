import { z } from 'zod';
import { DeskError } from './errors';

// The parts of each desk answer that ACE reads (4.12). zod objects drop unknown keys, so a desk that adds fields never breaks ACE;
// a missing or mistyped expected field is `desk_unreachable`.

const Count = z.number().int().min(0);
const Text = z.string();
const MaybeText = z.string().nullish();
const MaybeNum = z.number().nullish();

export const DeskRoot = z.object({
  version: z.literal(1),
  today: z.string().optional(),
});
export type DeskRoot = z.infer<typeof DeskRoot>;

const DeadlineRow = z.object({
  project_code: Text,
  project_name: Text,
  name: Text,
  due_on: Text,
  words: Text,
});

export const DeskOverview = z.object({
  today: Text,
  counts: z.object({
    projects: Count,
    on_time: Count,
    late: Count,
    waiting_on_client: Count,
    changes_open: Count,
    invoices_to_chase: Count,
  }),
  projects: z.array(
    z.object({
      code: Text,
      name: Text,
      client_name: Text,
      stage: MaybeText,
      percent_done: MaybeNum,
      delivery: Text,
      forecast: MaybeText,
      late: z.boolean(),
      late_days: Count,
      waiting: MaybeText,
      waiting_on_client: z.boolean().nullish(),
    }),
  ),
  deadlines: z.object({
    late: z.array(DeadlineRow),
    week: z.array(DeadlineRow),
    next: z.array(DeadlineRow).optional(),
  }),
});
export type DeskOverview = z.infer<typeof DeskOverview>;

export const DeskDeliverables = z.object({
  items: z.array(
    z.object({
      id: Text,
      project_code: Text,
      kind: Text,
      status: Text,
      reply_due_on: MaybeText,
      client_replied_on: MaybeText,
    }),
  ),
});
export type DeskDeliverables = z.infer<typeof DeskDeliverables>;

export const DeskProjects = z.object({
  items: z.array(z.object({ code: Text, name: Text, client_name: Text })),
});
export type DeskProjects = z.infer<typeof DeskProjects>;

const Milestoneish = z.object({ name: Text, due_on: MaybeText, words: MaybeText });

export const DeskProject = z.object({
  code: Text,
  name: Text,
  client_name: Text,
  type: MaybeText,
  stage: MaybeText,
  start_on: MaybeText,
  delivery_on: MaybeText,
  delivered_on: MaybeText,
  manager_name: MaybeText,
  tasks_done: MaybeNum,
  tasks_total: MaybeNum,
  deliverables_approved: MaybeNum,
  deliverables_total: MaybeNum,
  next_milestone: Milestoneish.nullish(),
  late: z.boolean().nullish(),
  late_days: MaybeNum,
  forecast: MaybeText,
  waiting: MaybeText,
  client: z
    .object({
      contacts: z
        .array(z.object({ name: Text, role: MaybeText, access: MaybeText, phone: MaybeText }))
        .nullish(),
    })
    .nullish(),
  contract: z.object({ value: MaybeNum, status: MaybeText, signed_on: MaybeText }).nullish(),
  terms: z.object({ rounds: MaybeNum, reply_days: MaybeNum }).nullish(),
  invoices: z
    .array(
      z.object({
        milestone: MaybeText,
        amount: MaybeNum,
        raise_on: MaybeText,
        raised_on: MaybeText,
        due_on: MaybeText,
        paid_on: MaybeText,
      }),
    )
    .nullish(),
  deliverables: z
    .array(
      z.object({
        kind: Text,
        status: MaybeText,
        round: MaybeNum,
        rounds: MaybeNum,
        first_draft_on: MaybeText,
        final_on: MaybeText,
        shared_on: MaybeText,
        reply_due_on: MaybeText,
        client_replied_on: MaybeText,
        approved_on: MaybeText,
      }),
    )
    .nullish(),
  milestones: z
    .array(
      z.object({
        name: Text,
        due_on: MaybeText,
        done: z.boolean().nullish(),
        state: MaybeText,
        words: MaybeText,
        tasks_done: MaybeNum,
        tasks_total: MaybeNum,
      }),
    )
    .nullish(),
  tasks: z
    .array(
      z.object({
        title: Text,
        assignee_name: MaybeText,
        due_on: MaybeText,
        status: Text,
        note: MaybeText,
      }),
    )
    .nullish(),
  team: z.array(z.object({ user_name: Text, role: MaybeText })).nullish(),
});
export type DeskProject = z.infer<typeof DeskProject>;

export const DeskClients = z.object({
  items: z.array(
    z.object({
      name: Text,
      contacts: z.array(z.object({ name: Text, role: MaybeText, access: MaybeText, phone: MaybeText })),
      project_codes: z.array(Text),
    }),
  ),
});
export type DeskClients = z.infer<typeof DeskClients>;

function parse<T>(schema: z.ZodType<T>, raw: unknown): T {
  const r = schema.safeParse(raw);
  if (!r.success) throw new DeskError('desk_unreachable');
  return r.data;
}

export const parseRoot = (raw: unknown): DeskRoot => parse(DeskRoot, raw);
export const parseOverview = (raw: unknown): DeskOverview => parse(DeskOverview, raw);
export const parseDeliverables = (raw: unknown): DeskDeliverables => parse(DeskDeliverables, raw);
export const parseProjects = (raw: unknown): DeskProjects => parse(DeskProjects, raw);
export const parseProject = (raw: unknown): DeskProject => parse(DeskProject, raw);
export const parseClients = (raw: unknown): DeskClients => parse(DeskClients, raw);
