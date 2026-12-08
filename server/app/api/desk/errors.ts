import { DESK_MESSAGES, DeskError } from '../../../lib/desk';
import { ApiError } from '../../../lib/http';
import { storeAccess } from '../../../lib/store';

/** The desk needs the secret key (its tables are server-only): in session access every desk route answers 503 `desk_not_ready`. */
export function requireDeskAccess(): void {
  if (storeAccess() === 'session') throw new ApiError('desk_not_ready', DESK_MESSAGES.desk_not_ready);
}

/** A desk error becomes the error body of 4.3 with its fixed sentence; `desk_busy` carries `retry_in_s`. */
export async function deskApiError<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof DeskError) {
      throw new ApiError(e.code, e.message, e.retryInS !== undefined ? { retry_in_s: e.retryInS } : {});
    }
    throw e;
  }
}
