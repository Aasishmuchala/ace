import type { BriefRow, Button, ChoiceRow, CloseCard, PersonCard, State, TodayItem } from '../contract';
import {
  ageLabel,
  briefSummary,
  chaseText,
  dateLabel,
  dayCard,
  dueLabel,
  durationLabel,
  greeting,
  istDay,
  istMinutes,
  lowerFirst,
  numberWord,
  timeLabel,
  waLink,
  CHASE_BUTTON_LABEL,
} from '../rules';
import { deskCardFor } from '../desk/service';
import { storeAccess } from '../store';
import type { ItemRow, Person, Store } from '../store/types';

const byDueThenCreated = (a: ItemRow, b: ItemRow) =>
  (a.due_date ?? '9999') < (b.due_date ?? '9999')
    ? -1
    : (a.due_date ?? '9999') > (b.due_date ?? '9999')
      ? 1
      : a.created_at < b.created_at
        ? -1
        : a.created_at > b.created_at
          ? 1
          : 0;

const firstWord = (name: string) => name.trim().split(/\s+/)[0] ?? '';

function chaseButton(it: ItemRow, person: Person | undefined, today: string, opts: { label: string; style: 'primary' | 'outline' }): Button {
  const text = chaseText({ personName: person?.name ?? '', title: it.title, due: it.due_date ?? today, today });
  return {
    id: `chase:${it.id}`,
    label: opts.label,
    style: opts.style,
    icon: 'send',
    action: {
      type: 'open_url',
      url: waLink(person?.phone_e164 ?? null, text),
      then: { op: 'log_chase', args: { item_id: it.id } },
    },
  };
}

/**
 * Composes the State of 4.5 from the store with the rules of 4.6. Reads only, except that the desk digest may be
 * refreshed first (`ensureDesk`, 4.12), which never fails the read.
 *
 * `forApp: false` is for callers that are not one of the app's own screens (the connector, the assistant's
 * state block). For them no outside service is called and the card only the app draws is left out, so a
 * request from an outside program can never make the server use the desk key.
 *
 * In session access (no secret key, 4.13) the desk card is always left out, whatever `desk_prompt_dismissed`
 * says: the desk needs the secret key, so there is nothing to connect yet.
 */
export interface StateOptions {
  forApp?: boolean;
}
export async function getState(store: Store, userId: string, now: Date, opts: StateOptions = {}): Promise<State> {
  const today = istDay(now);
  const [settings, people, all, blocks] = await Promise.all([
    store.getSettings(userId),
    store.listPeople(userId),
    store.listItems(userId, { status: 'open' }),
    store.getCalendarDay(userId, today),
  ]);
  const desk = opts.forApp === false || storeAccess() === 'session' ? null : await deskCardFor(store, userId, now, settings.desk_prompt_dismissed);
  const done = await store.listItems(userId, { status: 'done', day: today });
  const personById = new Map(people.map((p) => [p.id, p]));

  const open = all;
  const decides = open.filter((i) => i.kind === 'decide').sort((a, b) => (a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : 0));
  const chasesAll = open.filter((i) => i.kind === 'chase').sort(byDueThenCreated);
  const chasesDue = chasesAll.filter((i) => (i.due_date ?? '9999') <= today);
  const choices = open.filter((i) => i.needs_choice);
  const onToday = open.filter((i) => i.day === today).sort((a, b) => (a.slot ?? 0) - (b.slot ?? 0));
  const todayAll = [...onToday, ...done].sort((a, b) => (a.slot ?? 0) - (b.slot ?? 0));

  const sum = briefSummary({ decides: decides.length, chases: chasesDue.length, choices: choices.length });

  const day = dayCard({
    now,
    window: { start_min: settings.day_start_min, end_min: settings.day_end_min },
    blocks: blocks.length > 0 ? blocks : null,
    todayItems: todayAll,
    dismissed: settings.suggestion_dismissed_on === today,
  });

  const decideRows: BriefRow[] = decides.map((i) => {
    const age = ageLabel(new Date(i.created_at), today);
    return {
      item_id: i.id,
      kind: 'decide',
      label: 'Decide',
      label_detail: age.text,
      detail_accent: age.accent,
      title: i.title,
      buttons: [
        { id: `decide:yes:${i.id}`, label: 'Yes', style: 'primary', icon: null, action: { type: 'op', op: 'decide', args: { item_id: i.id, decision: 'yes' } } },
        { id: `decide:no:${i.id}`, label: 'No', style: 'outline', icon: null, action: { type: 'op', op: 'decide', args: { item_id: i.id, decision: 'no' } } },
      ],
    };
  });
  const chaseRows: BriefRow[] = chasesDue.map((i) => {
    const p = i.person_id ? personById.get(i.person_id) : undefined;
    const due = dueLabel(i.due_date as string, today);
    return {
      item_id: i.id,
      kind: 'chase',
      label: 'Chase',
      label_detail: due.text,
      detail_accent: true,
      title: `${p?.name ?? ''} · ${lowerFirst(i.title)}`,
      buttons: [chaseButton(i, p, today, { label: CHASE_BUTTON_LABEL, style: 'outline' })],
    };
  });

  const choiceRows: ChoiceRow[] = choices.map((i) => ({
    item_id: i.id,
    label: `Slipped ${i.slip_count} times`,
    title: i.title,
    buttons: [
      { id: `choice:do:${i.id}`, label: 'Do it today', style: 'primary', icon: null, action: { type: 'op', op: 'resolve_choice', args: { item_id: i.id, choice: 'do' } } },
      { id: `choice:hand_off:${i.id}`, label: 'Hand off', style: 'outline', icon: null, action: { type: 'reply', text: `Hand off "${i.title}"` } },
      { id: `choice:drop:${i.id}`, label: 'Drop', style: 'outline', icon: null, action: { type: 'op', op: 'resolve_choice', args: { item_id: i.id, choice: 'drop' } } },
    ],
  }));

  let close: CloseCard | null = null;
  if (istMinutes(now) >= 18 * 60 + 30 && onToday.length >= 1) {
    close = {
      label: 'Close the day',
      line: `${numberWord(onToday.length)} left.`,
      rows: onToday.map((i) => ({
        item_id: i.id,
        title: i.title,
        buttons: [
          { id: `close:tomorrow:${i.id}`, label: 'Tomorrow', style: 'primary', icon: null, action: { type: 'op', op: 'schedule', args: { item_id: i.id, day: 'tomorrow' } } },
          { id: `close:drop:${i.id}`, label: 'Drop', style: 'outline', icon: null, action: { type: 'op', op: 'drop', args: { item_id: i.id } } },
        ],
      })),
    };
  }

  // Today screen
  const items: TodayItem[] = todayAll
    .filter((i) => i.slot !== null)
    .slice(0, 3)
    .map((i) => ({
      item_id: i.id,
      slot: i.slot as number,
      number_label: String(i.slot).padStart(2, '0'),
      title: i.title,
      detail: [i.est_minutes != null ? durationLabel(i.est_minutes) : '', i.window_label ?? ''].filter((s) => s !== '').join(' · '),
      done: i.status === 'done',
    }));
  const doneCount = items.filter((i) => i.done).length;

  const oldest = decides[0];
  let decisionsNote = 'None waiting';
  let decisionsAccent = false;
  if (oldest) {
    const a = ageLabel(new Date(oldest.created_at), today);
    decisionsNote = a.text === 'Today' ? 'Oldest is from today' : `Oldest waits ${a.text}`;
    decisionsAccent = a.accent;
  }
  let chaseNote = 'Nothing due';
  const lead = chasesDue[0] ?? chasesAll[0];
  if (lead) {
    const p = lead.person_id ? personById.get(lead.person_id) : undefined;
    const first = firstWord(p?.name ?? '');
    const lbl = dueLabel(lead.due_date as string, today).text;
    chaseNote = `${first}, ${lbl === 'Today' ? 'today' : lbl}`;
    if (chasesDue.length > 1) chaseNote += ` +${chasesDue.length - 1}`;
  }

  // People screen
  const people_cards: { card: PersonCard; earliest: string }[] = [];
  for (const p of people) {
    const owesYou = open.filter((i) => i.kind === 'chase' && i.person_id === p.id).sort(byDueThenCreated);
    const youOwe = open.filter((i) => i.kind !== 'chase' && i.person_id === p.id).sort(byDueThenCreated);
    if (owesYou.length === 0 && youOwe.length === 0) continue;
    const line = (i: ItemRow) => {
      const d = i.due_date ? dueLabel(i.due_date, today) : { text: '', accent: false };
      return { item_id: i.id, title: i.title, due_label: d.text, due_accent: d.accent };
    };
    const first = owesYou[0];
    people_cards.push({
      earliest: first?.due_date ?? '9999-99-99',
      card: {
        person_id: p.id,
        name: p.name,
        initial: p.name.charAt(0).toUpperCase(),
        summary: `Owes you ${owesYou.length} · you owe ${youOwe.length}`,
        owes_you_count: owesYou.length,
        you_owe_count: youOwe.length,
        owes_you: owesYou.map(line),
        you_owe: youOwe.map(line),
        chase_button: first ? chaseButton(first, p, today, { label: '', style: 'primary' }) : null,
      },
    });
  }
  people_cards.sort((a, b) => (a.earliest < b.earliest ? -1 : a.earliest > b.earliest ? 1 : a.card.name.localeCompare(b.card.name)));

  return {
    now: now.toISOString(),
    today,
    header: { date_label: dateLabel(today), time_label: timeLabel(now) },
    brief: {
      greeting: greeting(now, settings.display_name),
      count: sum.count,
      count_caption: sum.caption,
      summary: sum.summary,
      day,
      choices: choiceRows,
      close,
      rows: [...decideRows, ...chaseRows],
      // left out entirely when there is nothing to draw
      ...(desk ? { desk } : {}),
    },
    today_screen: {
      title: 'Three things.',
      subtitle: 'The rest is handed off.',
      progress_label: `${doneCount} of ${items.length} done`,
      items,
      all_done: items.length === 3 && doneCount === 3,
      closed_label: 'All three done. The day is closed.',
      tiles: {
        decisions: { count: decides.length, note: decisionsNote, note_accent: decisionsAccent },
        chase: { count: chasesDue.length, note: chaseNote, note_accent: false },
      },
      can_day_change: onToday.length >= 2,
    },
    people_screen: {
      title: 'Who owes what.',
      owed_to_you: people_cards.reduce((n, c) => n + c.card.owes_you_count, 0),
      you_owe: people_cards.reduce((n, c) => n + c.card.you_owe_count, 0),
      people: people_cards.map((c) => c.card),
    },
    later_count: open.filter((i) => i.kind === 'do' && i.day === null).length,
    profile: { display_name: settings.display_name },
  };
}
