import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test } from 'vitest';

// server/lib/desk/fixtures holds copies of contract/fixtures/desk so that server/ builds on its own.
// Run scripts/sync-fixtures.sh after changing a contract fixture.
const root = path.resolve(import.meta.dirname, '../../..');
const contractDir = path.join(root, 'contract/fixtures/desk');
const copyDir = path.join(root, 'server/lib/desk/fixtures');

test('the server holds a copy of every desk fixture and nothing else', () => {
  const names = readdirSync(contractDir).filter((f) => f.endsWith('.json')).sort();
  expect(names).toHaveLength(7);
  expect(readdirSync(copyDir).filter((f) => f.endsWith('.json')).sort()).toEqual(names);
});

for (const name of readdirSync(contractDir).filter((f) => f.endsWith('.json'))) {
  test(`the server copy of desk/${name} equals the contract fixture`, () => {
    expect(readFileSync(path.join(copyDir, name), 'utf8')).toBe(readFileSync(path.join(contractDir, name), 'utf8'));
  });
}
