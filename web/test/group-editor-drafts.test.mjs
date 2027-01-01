import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

function loadDrafts() {
  const source = readFileSync(new URL('../src/components/modules/group/editor-drafts.ts', import.meta.url), 'utf8');
  const compiled = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
  const module = { exports: {} };
  vm.runInThisContext(`(function(exports, module) { ${compiled} })`)(module.exports, module);
  return module.exports;
}

test('incomplete JSON stays in the editable draft and is rejected only on submit', () => {
  const drafts = loadDrafts();
  const initial = drafts.createGroupModelDrafts([{ model_name: 'vendor/m', capability_overrides: {}, parameters: {} }]);
  const edited = drafts.updateGroupModelDraft(initial, 'vendor/m', 'parameters', '{"temperature":');
  assert.equal(edited['vendor/m'].parameters, '{"temperature":');
  assert.throws(() => drafts.buildGroupModelConfigs(edited, ['vendor/m']), /valid JSON/);
  assert.equal(initial['vendor/m'].parameters, '{}');
});

test('group model draft serialization keeps actual model keys and excludes removed members', () => {
  const drafts = loadDrafts();
  const initial = drafts.createGroupModelDrafts([
    { model_name: 'vendor/one', display_name: 'Public One', capability_overrides: {}, parameters: {} },
    { model_name: 'vendor/removed', display_name: '', capability_overrides: {}, parameters: {} },
  ]);
  const edited = drafts.updateGroupModelDraft(initial, 'vendor/one', 'parameters', '{"temperature":0.4}');
  const payload = drafts.buildGroupModelConfigs(edited, ['vendor/one']);
  assert.deepEqual(JSON.parse(JSON.stringify(payload)), [{
    model_name: 'vendor/one', display_name: 'Public One', capability_overrides: {}, parameters: { temperature: 0.4 },
  }]);
});

test('retry-status draft preserves blank and rejects partial, forbidden, or invalid ranges', () => {
  const drafts = loadDrafts();
  assert.deepEqual(drafts.parseRetryStatusDraft(''), []);
  assert.deepEqual(drafts.parseRetryStatusDraft('408, 429, 500, 502-504, 429'), [408, 429, 500, 502, 503, 504]);
  assert.throws(() => drafts.parseRetryStatusDraft('408, 50'), /invalid retry status token/);
  assert.throws(() => drafts.parseRetryStatusDraft('401'), /not allowed/);
  assert.throws(() => drafts.parseRetryStatusDraft('504-502'), /reversed/);
});
