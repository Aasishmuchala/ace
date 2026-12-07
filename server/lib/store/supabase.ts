import type { Store } from './types';

/** Stub: T15 replaces it with the real Supabase store. Every method throws. */
export function createSupabaseStore(): Store {
  const fail = (): never => {
    throw new Error('not implemented');
  };
  return new Proxy({} as Store, { get: () => fail });
}
