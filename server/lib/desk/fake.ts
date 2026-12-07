import type { DeskClient } from './client';
import { isDeskPath } from './client';
import { DESK_KEY_PATTERN } from './connect';
import { DeskError } from './errors';
// Copies of contract/fixtures/desk kept inside server/, so the server builds on its own
// (scripts/sync-fixtures.sh refreshes them; test/desk/fixture-copy.test.ts fails if they differ).
import clients from './fixtures/clients.json';
import deliverables from './fixtures/deliverables.json';
import overview from './fixtures/overview.json';
import overviewLate from './fixtures/overview.late.json';
import project from './fixtures/project.STH-26-015.json';
import projects from './fixtures/projects.json';
import root from './fixtures/root.json';

// The desk of memory mode (4.12): serves the fixtures, accepts any well-formed key, counts its calls,
// and has one process-wide mode set by `POST /api/dev/desk` and reset to `ok` by `POST /api/dev/reset`.

export const FAKE_DESK_MODES = ['ok', 'late', 'key_off', 'busy', 'down'] as const;
export type FakeDeskMode = (typeof FAKE_DESK_MODES)[number];

const g = globalThis as unknown as { __aceFakeDesk?: { mode: FakeDeskMode; calls: number } };
const state = () => (g.__aceFakeDesk ??= { mode: 'ok', calls: 0 });

export function fakeDeskStatus(): { mode: FakeDeskMode; calls: number } {
  const s = state();
  return { mode: s.mode, calls: s.calls };
}
export function setFakeDeskMode(mode: FakeDeskMode): void {
  state().mode = mode;
}
/** Back to mode `ok` with no calls counted. */
export function resetFakeDesk(): void {
  const s = state();
  s.mode = 'ok';
  s.calls = 0;
}

const copy = (v: unknown): unknown => JSON.parse(JSON.stringify(v));

/** The fake desk. `key`, when given, must be well formed, like any key the real desk would accept. */
export function fakeDesk(opts: { key?: string } = {}): DeskClient {
  return {
    async get(path: string): Promise<unknown> {
      if (!isDeskPath(path)) throw new DeskError('bad_request');
      const s = state();
      s.calls += 1;
      if (opts.key !== undefined && !DESK_KEY_PATTERN.test(opts.key)) throw new DeskError('desk_key_off');
      switch (s.mode) {
        case 'key_off':
          throw new DeskError('desk_key_off');
        case 'busy':
          throw new DeskError('desk_busy', 120);
        case 'down':
          throw new DeskError('desk_unreachable');
        default:
          break;
      }
      switch (path) {
        case '':
          return copy(root);
        case '/overview':
          return copy(s.mode === 'late' ? overviewLate : overview);
        case '/deliverables':
          return copy(deliverables);
        case '/projects':
          return copy(projects);
        case '/clients':
          return copy(clients);
        case '/projects/STH-26-015':
          return copy(project);
        default:
          throw new DeskError('not_found');
      }
    },
  };
}
