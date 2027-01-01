import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

function loadCapabilityInput() {
  const source = readFileSync(new URL('../src/components/modules/channel/capability-input.ts', import.meta.url), 'utf8');
  const compiled = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
  const module = { exports: {} };
  vm.runInThisContext(`(function(exports, module) { ${compiled} })`)(module.exports, module);
  return module.exports;
}

test('capability token counts accept decimal k/m suffixes and ordinary positive safe integers', () => {
  const { parseCapabilityTokenCount } = loadCapabilityInput();
  for (const [input, expected] of [
    ['1M', 1_000_000],
    ['1m', 1_000_000],
    ['1K', 1_000],
    ['256k', 256_000],
    ['256K', 256_000],
    ['4096', 4096],
    [' 42 ', 42],
    ['9007199254740991', Number.MAX_SAFE_INTEGER],
  ]) {
    assert.equal(parseCapabilityTokenCount(input), expected, `parses ${input}`);
  }
});

test('blank capability token counts clear the override', () => {
  const { parseCapabilityTokenCount } = loadCapabilityInput();
  assert.equal(parseCapabilityTokenCount(''), undefined);
  assert.equal(parseCapabilityTokenCount('   '), undefined);
});

test('invalid or unsafe capability token counts are rejected', () => {
  const { parseCapabilityTokenCount } = loadCapabilityInput();
  for (const input of ['0', '-1', '1.5', '1.5k', '1x', '1kk', '9007199254740992', '9007199254740991k']) {
    assert.throws(() => parseCapabilityTokenCount(input), Error, `rejects ${input}`);
  }
});

test('reasoning effort lists split on English comma, Chinese comma, and whitespace then deduplicate', () => {
  const { parseReasoningEfforts } = loadCapabilityInput();
  assert.deepEqual(parseReasoningEfforts('low, medium，high\nmax low'), ['low', 'medium', 'high', 'max']);
});

test('reasoning effort lists reject tokens outside the capability schema', () => {
  const { parseReasoningEfforts } = loadCapabilityInput();
  for (const input of ['Low', 'low,bad!', '1st', '_low', `${'a'.repeat(41)}`]) {
    assert.throws(() => parseReasoningEfforts(input), Error, `rejects ${input}`);
  }
});
