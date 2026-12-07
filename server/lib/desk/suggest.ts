import type { Button, DeskSuggestion } from '../contract';
import type { DeskDigest } from '../contract/desk';
import { daysBetween, lowerFirst } from '../rules';

// Fixed suggestion rules of 4.12. No model, no clock: `today` is passed in.

/** `s` when it has `n` characters or fewer, else its first `n - 1` characters plus an ellipsis. (Re-exported by card.ts.) */
export function clip(s: string, n: number): string {
  return s.length <= n ? s : s.slice(0, n - 1) + '…';
}

export type SuggestionTarget =
  | { kind: 'reply'; project_code: string; deliverable_kind: string; reply_due_on: string; client_name: string }
  | { kind: 'late'; title: string };

interface Candidate {
  suggestion: DeskSuggestion;
  target: SuggestionTarget;
}

function buttons(ref: string): Button[] {
  return [
    { id: `desk:add:${ref}`, label: 'Add', style: 'primary', icon: null, action: { type: 'op', op: 'desk_accept', args: { ref } } },
    { id: `desk:skip:${ref}`, label: 'Skip', style: 'outline', icon: null, action: { type: 'op', op: 'desk_skip', args: { ref } } },
  ];
}

function candidates(digest: DeskDigest, today: string): Candidate[] {
  const byCode = new Map(digest.projects.map((p) => [p.code, p]));
  const replies: Candidate[] = [];
  for (const r of [...digest.replies_due].sort((a, b) => (a.reply_due_on < b.reply_due_on ? -1 : a.reply_due_on > b.reply_due_on ? 1 : 0))) {
    if (r.reply_due_on > today) continue;
    const p = byCode.get(r.project_code);
    if (!p) continue;
    const ref = `reply:${r.deliverable_id}:${r.reply_due_on}`;
    const n = daysBetween(r.reply_due_on, today);
    replies.push({
      suggestion: {
        ref,
        label: 'Chase',
        label_detail: n <= 0 ? 'Today' : `${n} d late`,
        detail_accent: true,
        title: `${p.client_name} · reply on ${lowerFirst(r.kind)}`,
        sub: p.name,
        buttons: buttons(ref),
      },
      target: {
        kind: 'reply',
        project_code: r.project_code,
        deliverable_kind: r.kind,
        reply_due_on: r.reply_due_on,
        client_name: p.client_name,
      },
    });
  }
  const late: Candidate[] = [];
  for (const p of [...digest.projects].filter((x) => x.late).sort((a, b) => b.late_days - a.late_days)) {
    const ref = `late:${p.code}:${p.delivery}`;
    const title = `Move the delivery date for ${clip(p.name, 80)}?`;
    late.push({
      suggestion: {
        ref,
        label: 'Decide',
        label_detail: `${p.late_days} d late`,
        detail_accent: true,
        title,
        sub: p.client_name,
        buttons: buttons(ref),
      },
      target: { kind: 'late', title },
    });
  }
  return [...replies, ...late];
}

/** At most three: late replies (most overdue first), then late projects (largest `late_days` first); handled refs are left out. */
export function deskSuggestions(digest: DeskDigest, today: string, handledRefs: ReadonlySet<string>): DeskSuggestion[] {
  return candidates(digest, today)
    .filter((c) => !handledRefs.has(c.suggestion.ref))
    .slice(0, 3)
    .map((c) => c.suggestion);
}

/** What `desk_accept` needs for a current suggestion, or null when `ref` is not one. Not capped at three. */
export function findSuggestion(digest: DeskDigest, today: string, ref: string): SuggestionTarget | null {
  return candidates(digest, today).find((c) => c.suggestion.ref === ref)?.target ?? null;
}
