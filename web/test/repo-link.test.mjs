import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

const repository = 'https://github.com/lm317379829/OctGate';
const jsxRuntime = {
  jsx: (type, props) => ({ type, props }),
  jsxs: (type, props) => ({ type, props }),
};

function loadComponent(path, imports) {
  const source = ts.transpileModule(
    readFileSync(new URL(path, import.meta.url), 'utf8'),
    { compilerOptions: { jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true } },
  ).outputText;
  const module = { exports: {} };
  const run = vm.runInThisContext(`(function(exports, require, module) { ${source} })`);
  run(module.exports, specifier => {
    assert.ok(Object.hasOwn(imports, specifier), `unexpected import: ${specifier}`);
    return imports[specifier];
  }, module);
  return module.exports;
}

function anchorsIn(node, found = []) {
  if (Array.isArray(node)) {
    for (const child of node) anchorsIn(child, found);
  } else if (node && typeof node === 'object') {
    if (node.type === 'a') found.push(node);
    anchorsIn(node.props?.children, found);
  }
  return found;
}

test('source and settings components render links to the current repository', () => {
  const source = loadComponent('../src/components/source-link.tsx', {
    'use-intl': { useTranslations: () => key => `translated:${key}` },
    './source-icon.png': { __esModule: true, default: '/source-icon.png' },
    'react/jsx-runtime': jsxRuntime,
  }).SourceLink();

  assert.equal(source.props.href, repository);
  assert.equal(source.props.title, 'lm317379829/OctGate · GitHub');
  assert.equal(source.props['aria-label'], 'translated:sourceCode · lm317379829/OctGate · GitHub');

  const settings = loadComponent('../src/components/modules/setting/Info.tsx', {
    '@tanstack/react-query': { useQuery: () => ({ data: { version: '1.2.0' } }) },
    'use-intl': { useTranslations: () => key => `translated:${key}` },
    'lucide-react': { Info: () => null, Tag: () => null },
    '@/api/client': { apiRequest: async () => ({ version: '1.2.0' }) },
    'react/jsx-runtime': jsxRuntime,
  }).SettingInfo();
  const links = anchorsIn(settings);
  assert.equal(links.length, 1);
  assert.equal(links[0].props.href, repository);
  assert.equal(links[0].props.children, 'lm317379829/OctGate');
});

test('package repository and homepage use the current repository', () => {
  const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
  assert.equal(pkg.repository.url, 'git+https://github.com/lm317379829/OctGate.git');
  assert.equal(pkg.homepage, `${repository}#readme`);
});
