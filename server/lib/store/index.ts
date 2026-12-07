import { memoryStore, type MemoryStore } from './memory';
import { createSupabaseStore } from './supabase';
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
