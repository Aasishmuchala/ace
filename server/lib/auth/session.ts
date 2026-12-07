import { ApiError } from '../http';

/** Stub: T15 verifies a Supabase access token here. Until then every token is refused, so an unfinished deployment answers 401. */
export async function verifySession(_token: string): Promise<{ userId: string }> {
  throw new ApiError('unauthorized', 'Sign in again.');
}
