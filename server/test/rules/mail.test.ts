import { describe, expect, it } from 'vitest';
import messages from '../../../contract/fixtures/messages.mail.json';
import expected from '../../../contract/fixtures/mail/expected.json';
import { Block } from '../../lib/contract';
import { mailReplyCard, replyHash, type MailCardInput } from '../../lib/rules';

// T64: the reply card of 4.21 (pure). The fixture card is the one the app draws.

const T1: MailCardInput = {
  threadId: '19b0c1d2e3f40001',
  toName: 'Arun Mehta',
  subject: 'Re: Render farm quote',
  text: 'Thanks Arun. Confirmed for 40 nodes.\nWill sign today.',
  others: 0,
  send: true,
};

const fixtureCard = () => {
  const a3 = messages.find((m) => m.id === 'mail-a3')!;
  // the card is what sits between the model's line and the source block
  return a3.blocks.filter((b) => b.type === 'rows' || b.type === 'buttons');
};

describe('mailReplyCard', () => {
  it('builds the card of messages.mail.json block for block', () => {
    const card = mailReplyCard(T1);
    expect(card.blocks).toEqual(fixtureCard());
    expect(card.blocks).toHaveLength(2);
    expect(card.blocks[0]).toEqual(fixtureCard()[0]);
    expect(card.blocks[1]).toEqual(fixtureCard()[1]);
  });

  it('is a valid wire block list', () => {
    expect(Block.array().safeParse(mailReplyCard(T1).blocks).success).toBe(true);
  });

  it('pins the button id of 4.21 (and expected.json)', () => {
    const btn = (mailReplyCard(T1).blocks[1] as Extract<Block, { type: 'buttons' }>).buttons[0]!;
    expect(btn.id).toBe('mail:reply:19b0c1d2e3f40001:c1a3d819');
    expect(btn.id).toBe(expected.pinned.reply_t1.button_id);
    expect(replyHash(T1.text)).toBe('c1a3d819');
  });

  it('the hash is of the UTF-8 text: one changed character changes the id', () => {
    expect(replyHash(`${T1.text}.`)).not.toBe(replyHash(T1.text));
    expect(replyHash('é')).toBe('4a99557e');
    expect(replyHash('')).toBe('e3b0c442');
  });

  it('shown is the rows as "Label: value" joined by "; "', () => {
    expect(mailReplyCard(T1).shown).toBe('Reply to: Arun Mehta; Subject: Re: Render farm quote; Says: Thanks Arun. Confirmed for 40 nodes. Will sign today.');
  });

  it('one primary button "Review reply", no icon', () => {
    const btn = (mailReplyCard(T1).blocks[1] as Extract<Block, { type: 'buttons' }>).buttons;
    expect(btn).toHaveLength(1);
    expect(btn[0]).toMatchObject({ label: 'Review reply', style: 'primary', icon: null });
  });

  it('the subject row is cut to 60 with "…"; the action keeps up to 200', () => {
    const subject = `Re: ${'s'.repeat(300)}`;
    const card = mailReplyCard({ ...T1, subject });
    const rows = (card.blocks[0] as Extract<Block, { type: 'rows' }>).rows;
    expect(rows[1]!.value).toHaveLength(60);
    expect(rows[1]!.value!.endsWith('…')).toBe(true);
    const action = (card.blocks[1] as Extract<Block, { type: 'buttons' }>).buttons[0]!.action as { subject: string };
    expect(action.subject).toHaveLength(200);
    expect(Block.array().safeParse(card.blocks).success).toBe(true);
  });

  it('"Says" is the text on one line, cut to 60; the body is the text as it is', () => {
    const text = 'Line one\n\nline   two ' + 'x'.repeat(100);
    const card = mailReplyCard({ ...T1, text });
    const rows = (card.blocks[0] as Extract<Block, { type: 'rows' }>).rows;
    expect(rows[2]!.value).toHaveLength(60);
    expect(rows[2]!.value!.startsWith('Line one line two x')).toBe(true);
    const action = (card.blocks[1] as Extract<Block, { type: 'buttons' }>).buttons[0]!.action as { body: string };
    expect(action.body).toBe(text);
  });

  it('carries others and send; others is kept within 0 to 50', () => {
    const act = (i: MailCardInput) => (mailReplyCard(i).blocks[1] as Extract<Block, { type: 'buttons' }>).buttons[0]!.action as { others: number; send: boolean };
    expect(act({ ...T1, others: 2, send: false })).toMatchObject({ others: 2, send: false });
    expect(act({ ...T1, others: 80 }).others).toBe(50);
    expect(act({ ...T1, others: -1 }).others).toBe(0);
  });

  it('the action holds no address: exactly the seven fields of 4.21', () => {
    const action = (mailReplyCard(T1).blocks[1] as Extract<Block, { type: 'buttons' }>).buttons[0]!.action;
    expect(Object.keys(action).sort()).toEqual(['body', 'others', 'send', 'subject', 'thread_id', 'to_name', 'type']);
    expect(JSON.stringify(mailReplyCard(T1))).not.toContain('@');
  });

  it('is pure: the same input gives the same card', () => {
    expect(mailReplyCard(T1)).toEqual(mailReplyCard({ ...T1 }));
  });
});
