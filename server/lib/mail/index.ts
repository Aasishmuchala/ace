export { maskText, MASK_INPUT_MAX } from './mask';
export { cleanBody, htmlToText } from './body';
export { parseMailboxes, displayName, decodeHeader, isSafeAddress, type Mailbox } from './address';
export { buildReply, encodeSubject, replySubject, type ReplyInput } from './mime';
export { inboxQuery, WAITING_LIST } from './query';
export { mailWhen } from './when';
export { MailError, MAIL_ID, MAIL_TOKEN, TOOL_MS, gmailBase, gmailOutcome, type CallOptions, type MailCode } from './gmail';
export { mailToken, requireMailToken } from './header';
export { inbox, read, type InboxResult, type InboxThread, type ReadMessage, type ReadResult } from './reader';
export { draft, resolve, replyPlan, MAX_OTHERS, type Resolved } from './reply';
// The ticket (`./ticket`) is imported from its own file: it reads the turn secret of `../assistant/relay`, and
// re-exporting it here would close an import loop once the assistant imports this index.
