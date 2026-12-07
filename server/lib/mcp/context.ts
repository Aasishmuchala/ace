import { AsyncLocalStorage } from 'node:async_hooks';

/** Who the current connector request is for. Set by the route after `verifyConnector`, read by the tools. */
export interface ConnectorContext {
  userId: string;
  tokenId: string;
  now: Date;
}

const als = new AsyncLocalStorage<ConnectorContext>();

/** Runs `fn` with the request's caller in scope (every tool call made inside sees only this user). */
export function runWithConnector<T>(ctx: ConnectorContext, fn: () => T): T {
  return als.run(Object.freeze({ ...ctx }), fn);
}

/** The caller of the request being served. Throws outside a verified request, so a tool can never run unscoped. */
export function connectorContext(): ConnectorContext {
  const ctx = als.getStore();
  if (!ctx) throw new Error('No connector context.');
  return ctx;
}
