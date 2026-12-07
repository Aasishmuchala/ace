import { randomUUID } from 'node:crypto';
import type { Store } from '../store/types';

/**
 * The design seed uses readable ids ("item-final-cut"); Postgres wants uuids. This wraps a store so
 * the seed functions can run unchanged: each seed id becomes a fresh uuid, and references to it
 * (an item's person, ids quoted inside message blocks) follow. `reset` is hidden, so seeding can
 * never wipe a store.
 */
export function rekeyed(store: Store): Store {
  const ids = new Map<string, string>();
  const map = (id: string) => {
    let v = ids.get(id);
    if (v === undefined) {
      v = randomUUID();
      ids.set(id, v);
    }
    return v;
  };
  const over: Record<string, unknown> = {
    reset: undefined,
    createPerson: (userId: string, input: Parameters<Store['createPerson']>[1]) =>
      store.createPerson(userId, { ...input, ...(input.id !== undefined ? { id: map(input.id) } : {}) }),
    insertItem: (userId: string, item: Parameters<Store['insertItem']>[1]) =>
      store.insertItem(userId, { ...item, id: map(item.id), person_id: item.person_id === null ? null : map(item.person_id) }),
    insertMessage: (userId: string, msg: Parameters<Store['insertMessage']>[1]) => {
      let text = JSON.stringify(msg.blocks);
      for (const [from, to] of ids) text = text.split(from).join(to);
      return store.insertMessage(userId, { ...msg, ...(msg.id !== undefined ? { id: map(msg.id) } : {}), blocks: JSON.parse(text) });
    },
  };
  return new Proxy(store, {
    get(target, prop, receiver) {
      if (typeof prop === 'string' && prop in over) return over[prop];
      const v = Reflect.get(target, prop, receiver);
      return typeof v === 'function' ? v.bind(target) : v;
    },
  });
}
