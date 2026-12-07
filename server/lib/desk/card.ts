import type { Button, DeskCard } from '../contract';
import type { DeskDigest } from '../contract/desk';
import { numberWord } from '../rules';
import { clip, deskSuggestions } from './suggest';

export { clip };

/** "just now" under 120 s (or negative), then "{n} min ago", "{n} h ago", "{n} d ago", rounded down. */
export function ageLabel(ms: number): string {
  if (!(ms >= 120_000)) return 'just now';
  const min = Math.floor(ms / 60_000);
  if (min < 60) return `${min} min ago`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h} h ago`;
  return `${Math.floor(h / 24)} d ago`;
}

export interface DeskConnectionView {
  status: 'ok' | 'key_off';
  digest: DeskDigest | null;
  digestAt: Date | string | null;
}

const LABEL = 'Your desk';

const dismissButton: Button = {
  id: 'desk:dismiss',
  label: 'Not now',
  style: 'outline',
  icon: null,
  action: { type: 'op', op: 'dismiss_desk_prompt', args: {} },
};

function base(over: Partial<DeskCard>): DeskCard {
  return {
    connected: true,
    status: 'ok',
    label: LABEL,
    line_accent: '',
    line_rest: '',
    stats: [],
    rows: [],
    more_label: null,
    suggestions: [],
    source: null,
    connect_label: null,
    buttons: [],
    ...over,
  };
}

/** The Brief's desk card (4.12), or null when the key is to be left out. */
export function deskCard(a: {
  connection: DeskConnectionView | null;
  promptDismissed: boolean;
  handledRefs: ReadonlySet<string>;
  today: string;
  now: Date;
}): DeskCard | null {
  const c = a.connection;
  if (!c) {
    if (a.promptDismissed) return null;
    return base({
      connected: false,
      status: 'none',
      line_rest: "Scan the desk's code once. Late work and deadlines show here.",
      connect_label: 'Connect',
      buttons: [dismissButton],
    });
  }
  if (c.status === 'key_off') {
    return base({
      status: 'key_off',
      line_accent: 'The desk key is off.',
      line_rest: 'Make a new key and scan it.',
      connect_label: 'Scan again',
    });
  }
  const d = c.digest;
  if (!d) return base({ line_rest: 'The desk did not answer yet.' });

  const { counts } = d;
  const line_accent = counts.late === 0 ? '' : counts.late === 1 ? 'One project late.' : `${numberWord(counts.late)} projects late.`;
  let line_rest = '';
  if (counts.waiting_on_client === 1) line_rest = 'One waits on a client.';
  else if (counts.waiting_on_client > 1) line_rest = `${numberWord(counts.waiting_on_client)} wait on a client.`;
  else if (counts.late === 0) line_rest = counts.projects === 0 ? 'No projects yet.' : 'All on time.';

  const all = [
    ...d.deadlines.late.map((r) => ({ r, accent: true })),
    ...d.deadlines.week.map((r) => ({ r, accent: false })),
  ];
  const rows = all.slice(0, 4).map(({ r, accent }) => ({
    label: clip(r.project_name, 24),
    value: `${clip(r.name, 28)} · ${r.words}`,
    accent,
  }));
  const left = all.length - rows.length;

  const at = c.digestAt === null ? a.now.getTime() : new Date(c.digestAt).getTime();
  return base({
    line_accent,
    line_rest,
    stats: [
      { value: String(counts.projects), label: 'Projects', accent: false },
      { value: String(counts.late), label: 'Late', accent: counts.late > 0 },
      { value: String(counts.changes_open), label: 'Changes open', accent: false },
      { value: String(counts.invoices_to_chase), label: 'Invoices to chase', accent: counts.invoices_to_chase > 0 },
    ],
    rows,
    more_label: left > 0 ? `+${left} more` : null,
    suggestions: deskSuggestions(d, a.today, a.handledRefs),
    source: `Sthyra Desk · ${ageLabel(a.now.getTime() - at)}`,
  });
}
