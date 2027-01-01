import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { SourceTextModule, SyntheticModule, createContext } from 'node:vm';
import ts from 'typescript';

const compile = path => ts.transpileModule(readFileSync(new URL(path, import.meta.url), 'utf8'), {
  compilerOptions: { jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
}).outputText;
const labels = {
  'zh_hans': { contextWindow: '上下文窗口', maxOutputTokens: '最大输出令牌数', thinkingMode: '思考模式', reasoningEfforts: '可选推理等级' },
  'zh_hant': { contextWindow: '上下文視窗', maxOutputTokens: '最大輸出令牌數', thinkingMode: '思考模式', reasoningEfforts: '可選推理等級' },
  en: { contextWindow: 'Context window', maxOutputTokens: 'Maximum output tokens', thinkingMode: 'Thinking mode', reasoningEfforts: 'Available reasoning efforts' },
};
const initial = {
  automatic: { contextWindow: 128000, maxOutputTokens: 8192, thinkingMode: 'effort', reasoningEfforts: ['low', 'high'] },
  automatic_sources: {},
  overrides: { contextWindow: 32000, maxOutputTokens: 4096, thinkingMode: 'budget', reasoningEfforts: ['low'], defaultEffort: 'low', customCapability: 'keep-me' },
  effective: { contextWindow: 32000, maxOutputTokens: 4096, thinkingMode: 'budget', reasoningEfforts: ['low'], defaultEffort: 'low' },
  sources: {},
  warnings: [],
};
const plain = value => JSON.parse(JSON.stringify(value));
const settle = async () => { for (let i = 0; i < 16; i++) await Promise.resolve(); };
function find(node, predicate) {
  if (!node || typeof node !== 'object') return null;
  if (Array.isArray(node)) { for (const item of node) { const result = find(item, predicate); if (result) return result; } return null; }
  if (predicate(node)) return node;
  return find(node.props?.children, predicate);
}
function text(node) {
  if (node == null || typeof node === 'boolean') return '';
  if (typeof node !== 'object') return String(node);
  if (Array.isArray(node)) return node.map(text).join(' ');
  return text(node.props?.children);
}

async function fixture(options = {}) {
  const channelId = Object.hasOwn(options, 'channelId') ? options.channelId : 27;
  const data = options.data ?? initial;
  const response = options.response ?? (async () => undefined);
  let active, cursor;
  const instance = { slots: [] };
  const saves = [], queries = [];
  const react = {
    useState(value) {
      const index = cursor++;
      if (!(index in instance.slots)) instance.slots[index] = typeof value === 'function' ? value() : value;
      return [instance.slots[index], next => { instance.slots[index] = typeof next === 'function' ? next(instance.slots[index]) : next; }];
    },
  };
  const jsx = (type, props) => ({ type, props });
  const imports = {
    react,
    'react/jsx-runtime': { jsx, jsxs: jsx, Fragment: 'fragment' },
    'use-intl': { useTranslations: () => key => ({
      capabilitySave: '保存能力',
      capabilityUnsupportedReasoning: '设为不支持推理',
      capabilitySummary: '模型有效能力',
      capabilityAuto: '自动值',
      capabilityOverride: '手动覆盖',
      capabilityEffective: '最终值',
      capabilitySaveFirst: '保存渠道后可编辑能力。',
      capabilityLoading: '正在加载能力…',
      capabilityUnavailable: '无法读取能力详情',
      capabilityResetAuto: '恢复自动',
      capabilityError: '保存能力失败',
      ...Object.fromEntries(Object.entries(labels.zh_hans).map(([name, label]) => [name, label])),
    }[key] ?? key) },
    '@/api/model': {
      useModelCapabilityConfig(name, id) { queries.push({ name, id }); return { data, isLoading: false, isError: false }; },
      useSaveModelCapabilityConfig() { return { isPending: false, mutateAsync: async input => { saves.push(input); return response(input); } }; },
    },
    '@/components/ui/input': { Input: 'input' },
    '@/components/ui/button': { Button: 'button' },
    '@/components/ui/select': { Select: 'select', SelectTrigger: 'trigger', SelectValue: 'value', SelectContent: 'content', SelectItem: 'item' },
  };
  const context = createContext({ Error });
  const helper = new SourceTextModule(compile('../src/components/modules/channel/capability-input.ts'), { context });
  await helper.link(() => { throw Error('capability input helper must not import dependencies'); });
  await helper.evaluate();
  const module = new SourceTextModule(compile('../src/components/modules/channel/ModelCapabilityEditor.tsx'), { context });
  await module.link(specifier => {
    if (specifier === './capability-input') return helper;
    assert.ok(Object.hasOwn(imports, specifier), specifier);
    const values = imports[specifier];
    return new SyntheticModule(Object.keys(values), function () { for (const [key, value] of Object.entries(values)) this.setExport(key, value); }, { context });
  });
  await module.evaluate();
  const Component = module.namespace.ModelCapabilityEditor;
  const render = () => { active = instance; cursor = 0; return Component({ modelName: 'vendor/model-a', channelId }); };
  const field = (tree, name) => find(tree, node => node.props?.['aria-label'] === labels.zh_hans[name]);
  const saveButton = tree => find(tree, node => node.type === 'button' && text(node).includes('保存能力'));
  const unsupportedButton = tree => find(tree, node => node.type === 'button' && text(node).includes('设为不支持推理'));
  return { render, field, saveButton, unsupportedButton, saves, queries };
}

test('all locales provide the four capability labels in the channel editor messages', () => {
  for (const [locale, expected] of Object.entries(labels)) {
    const messages = JSON.parse(readFileSync(new URL(`../src/locales/${locale}.json`, import.meta.url), 'utf8'));
    const form = messages.channel.form;
    for (const [key, label] of Object.entries(expected)) assert.equal(form[key], label, `${locale}.${key}`);
  }
});

test('editor shows the four capability fields with automatic and effective values for this channel', async () => {
  const f = await fixture();
  const tree = f.render();
  assert.deepEqual(plain(f.queries), [{ name: 'vendor/model-a', id: 27 }]);
  for (const name of Object.keys(labels.zh_hans)) assert.ok(f.field(tree, name), `renders ${name}`);
  assert.ok(text(tree).includes('128000'));
  assert.ok(text(tree).includes('32000'));
  assert.ok(text(tree).includes('自动值'));
  assert.ok(text(tree).includes('最终值'));
});

test('saving edited fields is channel-scoped and preserves capability overrides not edited', async () => {
  const f = await fixture();
  let tree = f.render();
  f.field(tree, 'contextWindow').props.onChange({ target: { value: '1M' } });
  tree = f.render();
  f.field(tree, 'maxOutputTokens').props.onChange({ target: { value: '256k' } });
  tree = f.render();
  find(tree, node => node.type === 'select').props.onValueChange('adaptive');
  tree = f.render();
  f.field(tree, 'reasoningEfforts').props.onChange({ target: { value: 'low, high' } });
  tree = f.render();
  f.saveButton(tree).props.onClick();
  await settle();
  assert.deepEqual(plain(f.saves), [{
    name: 'vendor/model-a', channel_id: 27,
    overrides: { contextWindow: 1_000_000, maxOutputTokens: 256_000, thinkingMode: 'adaptive', reasoningEfforts: ['low', 'high'], defaultEffort: 'low', customCapability: 'keep-me' },
  }]);
});

test('blank token and reasoning inputs remove only those overrides to restore automatic values', async () => {
  const f = await fixture();
  let tree = f.render();
  f.field(tree, 'contextWindow').props.onChange({ target: { value: '' } });
  tree = f.render();
  f.field(tree, 'reasoningEfforts').props.onChange({ target: { value: '   ' } });
  tree = f.render();
  f.saveButton(tree).props.onClick();
  await settle();
  assert.deepEqual(plain(f.saves[0].overrides), { maxOutputTokens: 4096, thinkingMode: 'budget', defaultEffort: 'low', customCapability: 'keep-me' });
});

test('explicit unsupported-reasoning action saves an empty effort list', async () => {
  const f = await fixture();
  const tree = f.render();
  f.unsupportedButton(tree).props.onClick();
  await settle();
  assert.deepEqual(plain(f.saves[0].overrides.reasoningEfforts), []);
});

test('invalid capability drafts never invoke the save mutation', async () => {
  const f = await fixture();
  let tree = f.render();
  f.field(tree, 'contextWindow').props.onChange({ target: { value: '1.5M' } });
  tree = f.render();
  f.saveButton(tree).props.onClick();
  await settle();
  assert.equal(f.saves.length, 0);
});

test('API save failure keeps the edited draft visible for retry', async () => {
  const f = await fixture({ response: async () => { throw Error('offline'); } });
  let tree = f.render();
  f.field(tree, 'contextWindow').props.onChange({ target: { value: '512k' } });
  tree = f.render();
  f.saveButton(tree).props.onClick();
  await settle();
  tree = f.render();
  assert.equal(f.field(tree, 'contextWindow').props.value, '512k');
  assert.ok(find(tree, node => node.props?.role === 'alert'));
});

test('unsaved channel exposes no capability editor or global save mutation', async () => {
  const f = await fixture({ channelId: undefined });
  const tree = f.render();
  assert.ok(text(tree).includes('保存渠道后可编辑能力。'));
  assert.equal(f.field(tree, 'contextWindow'), null);
  assert.equal(f.saveButton(tree), null);
  assert.deepEqual(plain(f.queries), [{ name: 'vendor/model-a' }]);
});

test('thinking mode automatic choice removes the channel override without using an empty SelectItem value', async () => {
  const f = await fixture();
  const tree = f.render();
  const automaticOption = find(tree, node => node.type === 'item' && node.props?.value === '__auto');
  assert.ok(automaticOption);
  assert.notEqual(automaticOption.props.value, '');
  find(tree, node => node.type === 'select').props.onValueChange('__auto');
  f.saveButton(f.render()).props.onClick();
  await settle();
  assert.equal(Object.hasOwn(f.saves[0].overrides, 'thinkingMode'), false);
});

test('automatic thinking removes an equal reasoning-effort override and keeps the row visible', async () => {
  const data = {
    ...initial,
    automatic: { ...initial.automatic, reasoningEfforts: ['low', 'high'] },
    overrides: { ...initial.overrides, thinkingMode: 'effort', reasoningEfforts: ['low', 'high'] },
  };
  const f = await fixture({ data });
  let tree = f.render();
  find(tree, node => node.type === 'select').props.onValueChange('__auto');
  tree = f.render();
  assert.ok(f.field(tree, 'reasoningEfforts'));
  f.saveButton(tree).props.onClick();
  await settle();
  assert.equal(Object.hasOwn(f.saves[0].overrides, 'thinkingMode'), false);
  assert.equal(Object.hasOwn(f.saves[0].overrides, 'reasoningEfforts'), false);
});

test('automatic thinking preserves a differing reasoning-effort override', async () => {
  const data = {
    ...initial,
    automatic: { ...initial.automatic, reasoningEfforts: ['low'] },
    overrides: { ...initial.overrides, thinkingMode: 'effort', reasoningEfforts: ['high'] },
  };
  const f = await fixture({ data });
  const tree = f.render();
  find(tree, node => node.type === 'select').props.onValueChange('__auto');
  f.saveButton(f.render()).props.onClick();
  await settle();
  assert.deepEqual(plain(f.saves[0].overrides.reasoningEfforts), ['high']);
});

test('automatic thinking preserves reasoning-effort override when automatic value is not a list', async () => {
  const data = {
    ...initial,
    automatic: { ...initial.automatic, reasoningEfforts: undefined },
    overrides: { ...initial.overrides, thinkingMode: 'effort', reasoningEfforts: ['high'] },
  };
  const f = await fixture({ data });
  const tree = f.render();
  find(tree, node => node.type === 'select').props.onValueChange('__auto');
  f.saveButton(f.render()).props.onClick();
  await settle();
  assert.deepEqual(plain(f.saves[0].overrides.reasoningEfforts), ['high']);
});
