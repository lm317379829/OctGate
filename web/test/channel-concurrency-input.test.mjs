import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

function loadParser() {
  const path = new URL('../src/components/modules/channel/concurrency-limit-input.ts', import.meta.url);
  assert.equal(existsSync(path), true, 'production concurrency-limit parser should exist');
  const source = ts.transpileModule(readFileSync(path, 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;
  const module = { exports: {} };
  const run = vm.runInThisContext(`(function(exports, require, module) { ${source} })`);
  run(module.exports, undefined, module);
  return module.exports;
}

test('concurrency draft preserves text and maps only safe non-negative digits to numeric limits', () => {
  const { parseConcurrencyLimitDraft } = loadParser();
  const cases = [
    ['', '', 0, true],
    ['0', '0', 0, true],
    ['0007', '0007', 7, true],
    [String(Number.MAX_SAFE_INTEGER), String(Number.MAX_SAFE_INTEGER), Number.MAX_SAFE_INTEGER, true],
    ['9007199254740992', '9007199254740992', undefined, false],
    ['-1', '-1', undefined, false],
    ['1.5', '1.5', undefined, false],
    ['1e3', '1e3', undefined, false],
    ['4x', '4x', undefined, false],
  ];
  for (const [input, draft, value, valid] of cases) {
    assert.deepEqual(parseConcurrencyLimitDraft(input), { draft, value, valid }, `input ${JSON.stringify(input)}`);
  }
});
