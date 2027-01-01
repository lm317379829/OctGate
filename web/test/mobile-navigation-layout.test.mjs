import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

const shell = readFileSync(new URL('../src/components/app-shell.tsx', import.meta.url), 'utf8');

test('embedded mobile navigation is positioned against the full app surface', () => {
  assert.match(shell, /embedded \? 'relative h-full min-h-0' : 'h-dvh'/);
  assert.match(shell, /className="octo-nav-column z-50/);
  assert.doesNotMatch(shell, /className="octo-nav-column relative z-50/);
  assert.match(shell, /embedded \? 'absolute bottom-2/);
});
