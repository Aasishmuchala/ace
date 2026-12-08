// The reply card of 4.21: the rows and the one button the server draws for a `mail_reply`. Pure.
import { createHash } from 'node:crypto';
import type { Block, Button } from '../contract';
import { says } from './device';

/**
 * What one `mail_reply` resolved to. Holds no address: `toName` is the masked display name, `subject` the reply
 * subject as it may be shown and sent to a model. The relay carries it between steps in the turn's notes.
 */
export interface MailCardInput {
  threadId: string;
  /** 1 to 40 characters. */
  toName: string;
  /** The reply subject ("Re: …"), 1 or more characters; cut to 60 on the card and to 200 in the action. */
  subject: string;
  /** His reply as the model wrote it, 1 to 2000 characters. */
  text: string;
  /** How many more people a reply-to-all would reach, 0 to 50. */
  others: number;
  /** False when `ACE_MAIL_SEND=off`. */
  send: boolean;
}

export interface MailCard {
  /** One rows block, then one buttons block. */
  blocks: Block[];
  /** The rows as "Label: value" joined by "; " (the tool result). */
  shown: string;
}

/** `clip(s, n)` of 4.12: `s` when it has `n` characters or fewer, else its first `n − 1` characters plus "…". */
function clip(s: string, n: number): string {
  return s.length <= n ? s : `${s.slice(0, n - 1)}…`;
}

/** The first 8 hex characters of the SHA-256 of the text (UTF-8): the last part of the button id. */
export function replyHash(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex').slice(0, 8);
}

const row = (label: string, value: string) => ({ label, value, accent: false });

/** The card of 4.21: "Reply to", "Subject", "Says", and one "Review reply" button with the `mail_reply` action. */
export function mailReplyCard(input: MailCardInput): MailCard {
  const rows = [row('Reply to', input.toName), row('Subject', clip(input.subject, 60)), row('Says', says(input.text))];
  const button: Button = {
    id: `mail:reply:${input.threadId}:${replyHash(input.text)}`,
    label: 'Review reply',
    style: 'primary',
    icon: null,
    action: {
      type: 'mail_reply',
      thread_id: input.threadId,
      to_name: input.toName,
      subject: clip(input.subject, 200),
      body: input.text,
      others: Math.max(0, Math.min(50, Math.trunc(input.others))),
      send: input.send,
    },
  };
  return {
    blocks: [
      { type: 'rows', rows },
      { type: 'buttons', buttons: [button] },
    ],
    shown: rows.map((r) => `${r.label}: ${r.value}`).join('; '),
  };
}
