import type { JSONOutputFormat } from '@anthropic-ai/sdk/resources/messages';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { z } from 'zod';
import { AssistantReply, Block, REPLY_FAILURE_TEXT, type Button, type OpCall, type ReplyButton } from '../contract';
import { chaseText, deviceCard, istDay, mailReplyCard, sourceLabel, waLink, type DeviceInput, type MailCardInput } from '../rules';
import type { ItemRow, Store } from '../store/types';

/**
 * The final reply of 4.8: the schema sent as `output_config.format`, and the server rules that turn
 * the model's JSON into `Block[]`. Nothing the model says is trusted: every rule is applied here.
 */

/** `output_config.format` for the reply, built from the contract's zod schema (SDK helper, `parse` left out). */
export const REPLY_FORMAT: JSONOutputFormat = (() => {
  const { type, schema } = zodOutputFormat(AssistantReply);
  return { type, schema };
})();

export const MAX_LINES = 3;
export const MAX_ROWS = 6;
export const MAX_BUTTONS = 3;
const MAX_LABEL = 18;
const MAX_HEADLINE_LINES = 2;

/** Blocks of the fixed failure message. */
export const failureBlocks = (): Block[] => [{ type: 'text', text: REPLY_FAILURE_TEXT }];

/** Parses the model's final text against the reply schema; null on any failure. */
export function parseReply(text: string): AssistantReply | null {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  const parsed = AssistantReply.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

const OP_KINDS: Record<NonNullable<ReplyButton['op']>, ItemRow['kind'] | null> = {
  decide_yes: 'decide',
  decide_no: 'decide',
  schedule_today: 'do',
  schedule_tomorrow: 'do',
  complete: null,
  drop: null,
};

function opCall(op: NonNullable<ReplyButton['op']>, itemId: string): OpCall {
  switch (op) {
    case 'decide_yes':
      return { op: 'decide', args: { item_id: itemId, decision: 'yes' } };
    case 'decide_no':
      return { op: 'decide', args: { item_id: itemId, decision: 'no' } };
    case 'schedule_today':
      return { op: 'schedule', args: { item_id: itemId, day: 'today' } };
    case 'schedule_tomorrow':
      return { op: 'schedule', args: { item_id: itemId, day: 'tomorrow' } };
    case 'complete':
      return { op: 'complete', args: { item_id: itemId } };
    case 'drop':
      return { op: 'drop', args: { item_id: itemId } };
  }
}

const clip = (s: string, n: number) => (s.length <= n ? s : s.slice(0, n).trimEnd());

export interface ReplyContext {
  store: Store;
  userId: string;
  now: Date;
  /** "Sthyra Desk · just now" (or the stored digest's age) when a desk tool returned data in this turn; else null. */
  deskSource?: string | null;
  /**
   * The device cards the turn's `device_action` calls made (4.15), as resolved inputs. The server draws them after the
   * model's blocks and before any source block. None are drawn in a turn that read the desk (`deskSource` set).
   */
  device?: readonly DeviceInput[];
  /**
   * True when mail (or shared text) was read in this turn (4.22): of the model's buttons only `navigate` ones are
   * drawn, and `op` ones whose item was filed in this turn (`filed`); `reply` and `chase` buttons are dropped.
   */
  outside?: boolean;
  /** Ids of the items `add_item` filed in this turn. */
  filed?: readonly string[];
  /** The reply card `mail_reply` made in this turn (4.21), drawn after the device cards and before any source block. */
  mailCard?: MailCardInput | null;
  /** "Gmail · just now" when a mail tool returned data in this turn; else null. Set by the server, never by the model. */
  mailSource?: string | null;
}

/** Rule 6 of 4.22: whether the model's button may be drawn in this turn. */
function allowedInTurn(b: ReplyButton, ctx: ReplyContext): boolean {
  if (!ctx.outside) return true;
  if (b.kind === 'navigate') return true;
  if (b.kind === 'op') return b.item_id !== null && (ctx.filed ?? []).includes(b.item_id);
  return false;
}

/** One model button to a wire button, or null when the server rules drop it. */
async function toButton(b: ReplyButton, n: number, ctx: ReplyContext): Promise<Button | null> {
  const label = clip(b.label.trim(), MAX_LABEL);
  if (label === '') return null;
  const base = { id: `${b.kind}:${b.item_id ?? n}:${n}`, label, style: b.style, icon: null } as const;

  if (b.kind === 'reply') {
    const text = (b.reply_text ?? '').trim();
    return text === '' ? null : { ...base, action: { type: 'reply', text } };
  }
  if (b.kind === 'navigate') {
    return b.screen === null ? null : { ...base, action: { type: 'navigate', screen: b.screen } };
  }

  // op and chase need a real open item of this user.
  if (b.item_id === null) return null;
  const item = await ctx.store.getItem(ctx.userId, b.item_id);
  if (!item || item.status !== 'open') return null;

  if (b.kind === 'op') {
    if (b.op === null || !(b.op in OP_KINDS)) return null;
    const kind = OP_KINDS[b.op];
    if (kind !== null && item.kind !== kind) return null;
    return { ...base, action: { type: 'op', ...opCall(b.op, item.id) } };
  }

  // chase: the link is built by the 4.6 rules, never by the model.
  if (item.kind !== 'chase' || item.person_id === null || item.due_date === null) return null;
  const person = (await ctx.store.listPeople(ctx.userId)).find((p) => p.id === item.person_id);
  if (!person) return null;
  const text = chaseText({ personName: person.name, title: item.title, due: item.due_date, today: istDay(ctx.now) });
  return {
    ...base,
    icon: 'send',
    action: { type: 'open_url', url: waLink(person.phone_e164, text), then: { op: 'log_chase', args: { item_id: item.id } } },
  };
}

/** Applies the server rules of 4.8 and returns the blocks to store. Falls back to the fixed message. */
export async function buildBlocks(reply: AssistantReply, ctx: ReplyContext): Promise<Block[]> {
  const blocks: Block[] = [];

  const headline = (reply.headline ?? '')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l !== '')
    .slice(0, MAX_HEADLINE_LINES)
    .join('\n');
  if (headline !== '') blocks.push({ type: 'headline', text: headline });

  const lines = reply.lines
    .flatMap((l) => l.split('\n'))
    .map((l) => l.trim())
    .filter((l) => l !== '')
    .slice(0, MAX_LINES);
  for (const text of lines) blocks.push({ type: 'text', text });

  const rows = reply.rows.slice(0, MAX_ROWS);
  if (rows.length > 0) blocks.push({ type: 'rows', rows });

  const buttons: Button[] = [];
  for (const [i, b] of reply.buttons.entries()) {
    if (buttons.length === MAX_BUTTONS) break;
    if (!allowedInTurn(b, ctx)) continue;
    const btn = await toButton(b, i + 1, ctx);
    if (btn) buttons.push(btn);
  }
  let primarySeen = false;
  for (const btn of buttons) {
    if (btn.style !== 'primary') continue;
    if (primarySeen) btn.style = 'outline';
    primarySeen = true;
  }
  if (buttons.length > 0) blocks.push({ type: 'buttons', buttons });

  // The cards come from the server's own `deviceCard`, never from the model's reply.
  if (!ctx.deskSource) {
    for (const [n, input] of (ctx.device ?? []).entries()) blocks.push(...deviceCard(input, { n }).blocks);
    if (ctx.mailCard) blocks.push(...mailReplyCard(ctx.mailCard).blocks);
  }

  const cited: ItemRow[] = [];
  for (const id of new Set(reply.cite_item_ids)) {
    const it = await ctx.store.getItem(ctx.userId, id);
    if (it) cited.push(it);
  }
  if (cited.length > 0) {
    const text = sourceLabel(
      cited.map((it) => new Date(it.created_at)),
      cited.every((it) => it.source === 'connector'),
    );
    blocks.push({ type: 'source', text });
  }
  // The desk source is set by the server from the turn's tool results, never by the model; it comes last.
  if (ctx.deskSource) blocks.push({ type: 'source', text: ctx.deskSource });
  // Likewise the Gmail source (4.20); a turn cannot hold both (4.22 rules 1 and 2).
  if (ctx.mailSource) blocks.push({ type: 'source', text: ctx.mailSource });

  if (!blocks.some((b) => b.type === 'text' || b.type === 'headline')) return failureBlocks();
  const checked = z.array(Block).safeParse(blocks);
  return checked.success ? checked.data : failureBlocks();
}
