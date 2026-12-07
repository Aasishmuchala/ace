import { readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test } from 'vitest';

// server/lib/store/fixtures holds a copy of the contract's thread seed so that server/ builds on its own.
// Run scripts/sync-fixtures.sh after changing the contract fixture.
test('the server copy of messages.design.json equals the contract fixture', () => {
  const root = path.resolve(import.meta.dirname, '../../..');
  const original = readFileSync(path.join(root, 'contract/fixtures/messages.design.json'), 'utf8');
  const copy = readFileSync(path.join(root, 'server/lib/store/fixtures/messages.design.json'), 'utf8');
  expect(copy).toBe(original);
});
