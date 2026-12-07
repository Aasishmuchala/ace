import { getStore } from '../store';
import { createDomain, type Domain } from './index';

const g = globalThis as unknown as { __aceDomain?: { store: unknown; domain: Domain } };

/** One domain (and so one per-user queue) per process, shared by every route bundle. */
export function getDomain(): Domain {
  const store = getStore();
  if (!g.__aceDomain || g.__aceDomain.store !== store) g.__aceDomain = { store, domain: createDomain(store) };
  return g.__aceDomain.domain;
}
