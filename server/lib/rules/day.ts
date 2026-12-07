// Day-fit card of 4.6. Pure.
import type { Button, DayCard } from '../contract';
import { istMinutes } from './time';
import { durationLabel, freeLabel, lowerFirst, numberWord, short } from './text';

type Win = { start_min: number; end_min: number } | { day_start_min: number; day_end_min: number } | { start: number; end: number };
type Block = { start_min: number; end_min: number } | readonly [number, number];

export interface DayItemInput {
  id?: string;
  item_id?: string;
  title: string;
  short_title?: string | null;
  est_minutes?: number | null;
  slot?: number | null;
  status?: string;
}

function bounds(w: Win): [number, number] {
  if ('start_min' in w) return [w.start_min, w.end_min];
  if ('day_start_min' in w) return [w.day_start_min, w.day_end_min];
  return [w.start, w.end];
}

const tick = (m: number): string => String(Math.floor(Math.round(m / 60) % 12) || 12);

export function dayCard(a: {
  now: Date;
  window: Win;
  blocks: readonly Block[] | null;
  todayItems: readonly DayItemInput[];
  dismissed: boolean;
}): DayCard {
  const [ws, we] = bounds(a.window);
  const known = a.blocks !== null && a.blocks.length > 0;

  // Merge busy blocks clipped to the window.
  const clipped = (a.blocks ?? [])
    .map((b) => (Array.isArray(b) ? ([b[0], b[1]] as [number, number]) : ([(b as any).start_min, (b as any).end_min] as [number, number])))
    .map(([s, e]) => [Math.max(s, ws), Math.min(e, we)] as [number, number])
    .filter(([s, e]) => e > s)
    .sort((x, y) => x[0] - y[0]);
  const merged: [number, number][] = [];
  for (const b of clipped) {
    const last = merged[merged.length - 1];
    if (last && b[0] <= last[1]) last[1] = Math.max(last[1], b[1]);
    else merged.push([b[0], b[1]]);
  }

  const segments: { minutes: number; free: boolean }[] = [];
  let cursor = ws;
  for (const [s, e] of merged) {
    if (s > cursor) segments.push({ minutes: s - cursor, free: true });
    segments.push({ minutes: e - s, free: false });
    cursor = e;
  }
  if (cursor < we) segments.push({ minutes: we - cursor, free: true });

  const from = Math.max(istMinutes(a.now), ws);
  let busyAfter = 0;
  for (const [s, e] of merged) busyAfter += Math.max(0, e - Math.max(s, from));
  const freeMinutes = Math.max(0, we - from - busyAfter);

  const open = a.todayItems.filter((i) => (i.status ?? 'open') === 'open');
  const needed = open.reduce((n, i) => n + (i.est_minutes ?? 0), 0);

  const lineAccent =
    open.length === 0
      ? ''
      : open.length === 1
        ? `One needs ${durationLabel(needed)}.`
        : `${numberWord(open.length)} need ${durationLabel(needed)}.`;

  let lineRest: string;
  let buttons: Button[] = [];
  if (open.length === 0) lineRest = 'Nothing set for today.';
  else if (!known) lineRest = 'Connect your calendar to check the fit.';
  else if (needed <= freeMinutes) lineRest = 'It fits.';
  else if (a.dismissed) lineRest = 'Tight, your call.';
  else {
    let pick = open[0] as DayItemInput;
    for (const i of open) {
      const em = i.est_minutes ?? 0;
      const pm = pick.est_minutes ?? 0;
      if (em > pm || (em === pm && (i.slot ?? 0) > (pick.slot ?? 0))) pick = i;
    }
    const id = (pick.item_id ?? pick.id ?? '') as string;
    lineRest = `Move the ${lowerFirst(short(pick))}?`;
    buttons = [
      {
        id: `day:move:${id}`,
        label: 'Move it',
        style: 'primary',
        icon: null,
        action: { type: 'op', op: 'schedule', args: { item_id: id, day: 'tomorrow' } },
      },
      {
        id: 'day:keep',
        label: 'Keep',
        style: 'outline',
        icon: null,
        action: { type: 'op', op: 'dismiss_suggestion', args: {} },
      },
    ];
  }

  return {
    calendar_known: known,
    free_minutes: freeMinutes,
    free_label: freeLabel(freeMinutes),
    segments,
    tick_labels: [tick(ws), tick(ws + (we - ws) / 3), tick(ws + (2 * (we - ws)) / 3), tick(we)],
    needed_minutes: needed,
    line_accent: lineAccent,
    line_rest: lineRest,
    buttons,
  };
}
