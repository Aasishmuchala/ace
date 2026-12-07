import type { Assistant } from './index';

/** Stub: T16 replaces it with the Messages API assistant. */
export const liveAssistant: Assistant = {
  async reply() {
    throw new Error('not implemented');
  },
};
