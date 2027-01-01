import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import ts from 'typescript';

const compile = path => ts.transpileModule(readFileSync(new URL(path, import.meta.url), 'utf8'), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
const plain = value => JSON.parse(JSON.stringify(value));
const require = createRequire(import.meta.url);
const loadState = () => {
  const source = compile('../src/components/modules/channel/state.ts');
  const module = { exports: {} };
  const run = vm.runInThisContext(`(function(exports, require, module) { ${source} })`);
  const protocolSource = compile('../src/lib/protocol.ts');
  const protocolModule = { exports: {} };
  const runProtocol = vm.runInThisContext(`(function(exports, require, module) { ${protocolSource} })`);
  runProtocol(protocolModule.exports, require, protocolModule);
  run(module.exports, specifier => specifier === '@/lib/protocol' ? protocolModule.exports : require(specifier), module);
  return module.exports;
};

test('channel default and per-model protocol overrides roundtrip without changing grant permissions', async () => {
  const state = loadState();
  const input = {
    ...state.toChannelDetail(state.emptyFormState, 9),
    default_protocol: 'google-gemini',
    models: ['alpha', 'beta'],
    model_protocols: [
      { name: 'alpha', protocol_override: 'anthropic-messages' },
      { name: 'beta', protocol_override: null },
    ],
    keys: [{ name: 'primary', key: 'secret', enabled: true }],
    grants: [{ model_name: 'alpha', key_name: 'primary', protocols: 2 }],
  };
  const draft = state.fromChannel(input);
  assert.equal(draft.default_protocol, 'google-gemini');
  assert.equal(draft.model_protocols.get('alpha'), 'anthropic-messages');
  assert.equal(draft.model_protocols.get('beta'), null);
  draft.model_protocols.set('beta', 'openai-responses');
  const saved = state.toChannelDetail(draft, 9);
  assert.equal(saved.default_protocol, 'google-gemini');
  assert.deepEqual(plain(saved.model_protocols), [
    { name: 'alpha', protocol_override: 'anthropic-messages' },
    { name: 'beta', protocol_override: 'openai-responses' },
  ]);
  assert.deepEqual(plain(saved.grants), [{ model_name: 'alpha', key_name: 'primary', protocols: 2 }]);
});

test('older channel details inherit Chat and no overrides; removed models lose override payloads', async () => {
  const state = loadState();
  const old = { ...state.toChannelDetail(state.emptyFormState, 1), models: ['alpha'] };
  delete old.default_protocol;
  delete old.model_protocols;
  const draft = state.fromChannel(old);
  assert.equal(draft.default_protocol, 'openai-chat-completions');
  assert.equal(draft.model_protocols.get('alpha'), null);
  draft.model_protocols.set('gone', 'google-gemini');
  draft.models = [];
  assert.deepEqual(plain(state.toChannelDetail(draft, 1).model_protocols), []);
});

test('manual model grants use the selected channel default protocol bit', () => {
  const state = loadState();
  const expected = new Map([
    ['openai-chat-completions', 1 << 1],
    ['openai-responses', 1 << 2],
    ['anthropic-messages', 1 << 3],
    ['google-gemini', 1 << 5],
  ]);
  for (const [protocol, mask] of expected) {
    const draft = { ...state.emptyFormState, default_protocol: protocol, grants: new Map() };
    const grants = state.addModelGrants(draft, 'manual-model', ['primary', 'backup']);
    assert.equal(grants.get(state.grantKey('manual-model', 'primary')), mask, protocol);
    assert.equal(grants.get(state.grantKey('manual-model', 'backup')), mask, protocol);
  }
});

test('model display names roundtrip without replacing upstream model names', () => {
  const state = loadState();
  const input = { ...state.toChannelDetail(state.emptyFormState, 9), models: ['vendor/model'], model_display_names: [{ name: 'vendor/model', display_name: 'Public Name' }] };
  const draft = state.fromChannel(input);
  assert.equal(draft.model_display_names.get('vendor/model'), 'Public Name');
  const saved = state.toChannelDetail(draft, 9);
  assert.deepEqual(plain(saved.models), ['vendor/model']);
  assert.deepEqual(plain(saved.model_display_names), [{ name: 'vendor/model', display_name: 'Public Name' }]);
});

test('channel concurrency and capability summary use normalized channel fields', () => {
  const state = loadState();
  const draft = { ...state.emptyFormState, name: 'One', max_concurrent_requests: 4, models: ['vendor/model'], model_display_names: new Map([['vendor/model', 'Public Name']]) };
  const saved = state.toChannelDetail(draft, 9);
  assert.equal(saved.max_concurrent_requests, 4);
  assert.deepEqual(plain(saved.model_display_names), [{ name: 'vendor/model', display_name: 'Public Name' }]);
  const restored = state.fromChannel(saved);
  assert.equal(restored.max_concurrent_requests, 4);
  assert.equal(restored.model_display_names.get('vendor/model'), 'Public Name');
  const source = readFileSync(new URL('../src/components/modules/channel/FormGrants.tsx', import.meta.url), 'utf8');
  assert.match(source, /import \{ ModelCapabilityEditor \} from '\.\/ModelCapabilityEditor';/);
  assert.match(source, /<ModelCapabilityEditor modelName=\{modelName\} channelId=\{channelId\} \/>/);
  const editor = readFileSync(new URL('../src/components/modules/channel/ModelCapabilityEditor.tsx', import.meta.url), 'utf8');
  assert.match(editor, /useModelCapabilityConfig\(modelName, channelId\)/);
  assert.match(editor, /data\.automatic\[key\]/);
  assert.match(editor, /data\.overrides\[key\]/);
  assert.match(editor, /data\.effective\[key\]/);
});
