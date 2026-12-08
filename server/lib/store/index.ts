import { NotReadyError } from '../http';
import { memoryStore, type MemoryStore } from './memory';
import { accessMode, createSupabaseStore } from './supabase';
import type { Store } from './types';

const g = globalThis as unknown as { __aceSupabaseStore?: Store };

/** Chooses the store by `ACE_STORE` (`memory` by default, `supabase`). */
export function getStore(): Store {
  if (process.env.ACE_STORE === 'supabase') return (g.__aceSupabaseStore ??= createSupabaseStore());
  return memoryStore;
}

/** The memory store, or null when running on Supabase (for the dev routes). */
export function getMemoryStore(): MemoryStore | null {
  return process.env.ACE_STORE === 'supabase' ? null : memoryStore;
}

/** How the server reaches its data (4.13): `memory`, or on Supabase `service` (secret key) or `session` (his token). */
export function storeAccess(): 'memory' | 'service' | 'session' {
  return process.env.ACE_STORE === 'supabase' ? accessMode() : 'memory';
}

/** For a part that needs the secret key: in session access it is not set up yet (503 `not_ready`). */
export function requireServiceAccess(): void {
  if (storeAccess() === 'session') throw new NotReadyError();
}
