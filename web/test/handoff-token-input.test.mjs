import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

const helperUrl = new URL('../src/components/modules/channel/handoff-token-input.ts', import.meta.url);

function loadHelper() {
  assert.equal(existsSync(helperUrl), true, 'handoff token input helper should exist');
  const load = path => {
    const source = readFileSync(new URL(path, import.meta.url), 'utf8');
    const compiled = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
    const module = { exports: {} };
    const run = vm.runInThisContext(`(function(exports, require, module) { ${compiled} })`);
    run(module.exports, specifier => {
      assert.equal(specifier, './capability-input');
      return load('../src/components/modules/channel/capability-input.ts');
    }, module);
    return module.exports;
  };
  return load('../src/components/modules/channel/handoff-token-input.ts');
}

test('handoff token draft keeps the original spelling and returns the canonical count', () => {
  const { parseHandoffTokenInputDraft } = loadHelper();
  for (const [draft, value] of [['1K', 1_000], ['256k', 256_000], ['1M', 1_000_000], ['1m', 1_000_000]]) {
    assert.deepEqual(parseHandoffTokenInputDraft(draft), { draft, value, valid: true });
  }
});

test('invalid handoff token draft is preserved but has no canonical value', () => {
  const { parseHandoffTokenInputDraft } = loadHelper();
  assert.deepEqual(parseHandoffTokenInputDraft('1.5k'), { draft: '1.5k', value: undefined, valid: false });
  assert.deepEqual(parseHandoffTokenInputDraft(''), { draft: '', value: undefined, valid: false });
});

test('turning handoff off resets an invalid token draft before it is re-enabled', () => {
  const { handoffTokenDraftAfterToggle, parseHandoffTokenInputDraft } = loadHelper();
  const invalid = parseHandoffTokenInputDraft('1.5k');
  const disabled = handoffTokenDraftAfterToggle(false, invalid.draft, invalid.value ?? Number.NaN, 250_000);
  const enabled = handoffTokenDraftAfterToggle(true, disabled.draft, disabled.value, 250_000);
  assert.deepEqual(disabled, { draft: '250000', value: 250_000 });
  assert.deepEqual(enabled, disabled);
});

test('turning handoff off preserves a valid token draft and its value', () => {
  const { handoffTokenDraftAfterToggle } = loadHelper();
  assert.deepEqual(handoffTokenDraftAfterToggle(false, '1k', 1_000, 250_000), { draft: '1k', value: 1_000 });
});
