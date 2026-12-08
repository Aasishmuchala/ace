import { ApiError } from '../http';
import { accessMode, getPublishableClient, getSupabaseClient } from '../store/supabase';

const unauthorized = () => new ApiError('unauthorized', 'Sign in again.');

/**
 * Checks a Supabase access token (a JWT) and returns its user. Refused without any network call:
 * a connector token (`ace_...`, which belongs to the connector path), the dev token, and anything
 * that is not shaped like a JWT. Any failure afterwards is the same `unauthorized`; the token is never logged.
 * Service access asks with the secret-key client, session access with the publishable-key client.
 */
export async function verifySession(token: string): Promise<{ userId: string }> {
  const t = typeof token === 'string' ? token.trim() : '';
  const dev = process.env.ACE_DEV_TOKEN;
  if (!t || t.length > 4096 || t.startsWith('ace_') || (dev && t === dev) || t.split('.').length !== 3) throw unauthorized();
  try {
    const client = accessMode() === 'service' ? getSupabaseClient() : getPublishableClient();
    const { data, error } = await client.auth.getUser(t);
    const id = data?.user?.id;
    if (error || typeof id !== 'string' || id === '') throw unauthorized();
    return { userId: id };
  } catch {
    throw unauthorized();
  }
}
