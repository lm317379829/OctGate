import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import ts from 'typescript';

const require = createRequire(import.meta.url);
const compile = path => ts.transpileModule(
  readFileSync(new URL(path, import.meta.url), 'utf8'),
  { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } },
).outputText;

function loadState() {
  const source = compile('../src/components/modules/channel/state.ts');
  const protocolSource = compile('../src/lib/protocol.ts');
  const protocolModule = { exports: {} };
  const runProtocol = vm.runInThisContext(`(function(exports, require, module) { ${protocolSource} })`);
  runProtocol(protocolModule.exports, require, protocolModule);
  const module = { exports: {} };
  const run = vm.runInThisContext(`(function(exports, require, module) { ${source} })`);
  run(module.exports, specifier => specifier === '@/lib/protocol' ? protocolModule.exports : require(specifier), module);
  return module.exports;
}

test('channel handoff settings default to independent disabled skills and documented limits', () => {
  const state = loadState();
  assert.equal(state.emptyFormState.handoff_skill_enabled, false);
  assert.equal(state.emptyFormState.fixed_subsession_skill_enabled, false);
  assert.equal(state.emptyFormState.handoff_max_turns, 100);
  assert.equal(state.emptyFormState.handoff_max_tokens, 250_000);
});

test('channel handoff settings survive detail-to-form-to-config roundtrip', () => {
  const state = loadState();
  const detail = {
    ...state.toChannelDetail(state.emptyFormState, 7),
    handoff_skill_enabled: true,
    fixed_subsession_skill_enabled: true,
    handoff_max_turns: 75,
    handoff_max_tokens: 125_000,
  };
  const draft = state.fromChannel(detail);
  assert.equal(draft.handoff_skill_enabled, true);
  assert.equal(draft.fixed_subsession_skill_enabled, true);
  assert.equal(draft.handoff_max_turns, 75);
  assert.equal(draft.handoff_max_tokens, 125_000);
  const saved = state.toChannelDetail(draft, 7);
  assert.equal(saved.handoff_skill_enabled, true);
  assert.equal(saved.fixed_subsession_skill_enabled, true);
  assert.equal(saved.handoff_max_turns, 75);
  assert.equal(saved.handoff_max_tokens, 125_000);
});

test('Advanced form exposes independent switches, minimum turns, and threshold preview', () => {
  const source = readFileSync(new URL('../src/components/modules/channel/Form.tsx', import.meta.url), 'utf8');
  for (const key of [
    'sessionHandoffSkill',
    'fixedSubsessionSkill',
    'handoffMaxTurns',
    'handoffMaxTokens',
    'handoffThresholdPreview',
  ]) assert.match(source, new RegExp(`t\\(['"]${key}['"]\\s*[,)]`));
  assert.match(source, /handoff_skill_enabled/);
  assert.match(source, /fixed_subsession_skill_enabled/);
  assert.match(source, /min=\{5\}/);
  assert.match(source, /handoff_max_turns/);
  assert.match(source, /handoff_max_tokens/);
  assert.match(source, /Math\.floor|handoffThreshold/);
});

test('handoff token limit keeps a text draft and converts it through the token parser', () => {
  const source = readFileSync(new URL('../src/components/modules/channel/Form.tsx', import.meta.url), 'utf8');
  assert.match(source, /type="text"/);
  assert.match(source, /parseHandoffTokenInputDraft\(event\.target\.value\)/);
  assert.match(source, /setHandoffTokenDraft\(parsed\.draft\)/);
  assert.match(source, /value=\{handoffTokenDraft\}/);
});

test('handoff toggle synchronizes the visible token draft with its reset value', () => {
  const source = readFileSync(new URL('../src/components/modules/channel/Form.tsx', import.meta.url), 'utf8');
  assert.match(source, /handoffTokenDraftAfterToggle\(\s*checked,\s*handoffTokenDraft,\s*state\.handoff_max_tokens,\s*emptyFormState\.handoff_max_tokens,\s*\)/);
  assert.match(source, /setHandoffTokenDraft\(tokenInput\.draft\)/);
  assert.match(source, /handoff_max_tokens:\s*tokenInput\.value/);
});

test('English, simplified Chinese, and traditional Chinese include handoff settings copy', () => {
  const expected = {
    en: {
      fixedSubsessionSkill: 'Enable sub-sessions',
      customHeader: 'Custom request headers',
      customHeaderKey: 'Header key',
      customHeaderValue: 'Header value',
    },
    zh_hans: {
      fixedSubsessionSkill: '启用子会话',
      customHeader: '自定义请求头',
      customHeaderKey: 'Header 键',
      customHeaderValue: 'Header 值',
    },
    zh_hant: {
      fixedSubsessionSkill: '啟用子會話',
      customHeader: '自訂請求標頭',
      customHeaderKey: 'Header 鍵',
      customHeaderValue: 'Header 值',
    },
  };
  const keys = [
    'sessionHandoffSkill',
    'fixedSubsessionSkill',
    'handoffMaxTurns',
    'handoffMaxTokens',
    'handoffThresholdPreview',
  ];
  for (const locale of ['en', 'zh_hans', 'zh_hant']) {
    const messages = JSON.parse(readFileSync(new URL(`../src/locales/${locale}.json`, import.meta.url), 'utf8'));
    for (const key of keys) {
      assert.equal(typeof messages.channel?.form?.[key], 'string', `${locale}.${key}`);
      assert.notEqual(messages.channel.form[key].trim(), '', `${locale}.${key}`);
    }
    for (const [key, value] of Object.entries(expected[locale])) assert.equal(messages.channel.form[key], value, `${locale}.${key}`);
    assert.match(messages.channel.form.handoffThresholdPreview, /\{turns,\s*number\}/);
    assert.match(messages.channel.form.handoffThresholdPreview, /\{tokens,\s*number\}/);
  }
});
