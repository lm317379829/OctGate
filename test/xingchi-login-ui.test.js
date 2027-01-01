import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, readFileSync } from 'node:fs';

const legacySource = readFileSync(new URL('../src/legacy/client-prefix.js.txt', import.meta.url), 'utf8');
const legacyClient = readFileSync(new URL('../lib/client.js', import.meta.url), 'utf8');
const form = readFileSync(new URL('../web/src/components/modules/channel/Form.tsx', import.meta.url), 'utf8');
const componentPath = new URL('../web/src/components/modules/channel/FormXingchiLogin.tsx', import.meta.url);

test('channel source and legacy client contain no Xingchi web sign-in UI or API', () => {
  assert.doesNotMatch(form, /FormXingchiLogin/);
  assert.equal(existsSync(componentPath), false);
  assert.doesNotMatch(legacySource, /OctopusXingchiLogin|\/api\/v1\/channel\/xingchi-login/);
  assert.doesNotMatch(legacyClient, /OctopusXingchiLogin|\/api\/v1\/channel\/xingchi-login/);
});
