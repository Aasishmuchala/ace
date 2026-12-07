import { DeskError } from '../../../lib/desk';
import { ApiError } from '../../../lib/http';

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
