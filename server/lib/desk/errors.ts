// Desk error codes and their fixed sentences (4.12). No message ever carries input, an address or a desk answer.

export const DESK_MESSAGES = {
  bad_code: 'That is not a desk code.',
  bad_address: 'That code points somewhere else. Not connected.',
  desk_key_off: 'That key is switched off. Make a new one in the desk.',
  desk_busy: 'The desk is busy. Try again in a few minutes.',
  desk_unreachable: 'The desk did not answer. Try again.',
  desk_not_ready: 'The desk connection is not set up yet.',
  desk_not_connected: 'The desk is not connected.',
  not_found: 'Not on the desk.',
  // Not in 4.12's list of sentences: the desk client refuses any path it does not serve with this code.
  bad_request: 'That is not a request the desk accepts.',
} as const;

export type DeskErrorCode = keyof typeof DESK_MESSAGES;

export class DeskError extends Error {
  readonly code: DeskErrorCode;
  readonly retryInS?: number;

  constructor(code: DeskErrorCode, retryInS?: number) {
    super(DESK_MESSAGES[code]);
    this.name = 'DeskError';
    this.code = code;
    if (retryInS !== undefined) this.retryInS = retryInS;
  }
}
