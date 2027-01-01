import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { SourceTextModule, SyntheticModule, createContext } from 'node:vm';
import ts from 'typescript';

async function fixture() {
  const calls = [], invalidations = [];
  const queryClient = { invalidateQueries: options => { invalidations.push(options); return Promise.resolve(); } };
  const imports = {
    '@tanstack/react-query': {
      useMutation: options => options,
      useQuery: options => options,
      useQueryClient: () => queryClient,
    },
    './client': {
      apiRequest: async (path, options) => { calls.push({ path, options }); return null; },
    },
    './queries': { modelListQueryOptions: { queryKey: ['models', 'list'] } },
  };
  const source = readFileSync(new URL('../src/api/model.ts', import.meta.url), 'utf8');
  const code = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText;
  const context = createContext({ Error });
  const module = new SourceTextModule(code, { context });
  await module.link(specifier => {
    assert.ok(Object.hasOwn(imports, specifier), specifier);
    const values = imports[specifier];
    return new SyntheticModule(Object.keys(values), function () { for (const [key, value] of Object.entries(values)) this.setExport(key, value); }, { context });
  });
  await module.evaluate();
  return { api: module.namespace, calls, invalidations };
}

const plain = value => JSON.parse(JSON.stringify(value));

test('model capability save posts channel-scoped overrides and invalidates only the matching capability query', async () => {
  const f = await fixture();
  const mutation = f.api.useSaveModelCapabilityConfig();
  const input = {
    name: 'vendor/model-a',
    channel_id: 27,
    overrides: { contextWindow: 1_000_000, reasoningEfforts: [] },
  };

  await mutation.mutationFn(input);
  assert.deepEqual(plain(f.calls), [{
    path: '/api/v1/model/config',
    options: { method: 'POST', body: input },
  }]);

  await mutation.onSuccess(undefined, input);
  await mutation.onSuccess(undefined, { ...input, name: 'vendor/model-b' });
  await mutation.onSuccess(undefined, { ...input, channel_id: 0 });
  assert.deepEqual(plain(f.invalidations), [
    { queryKey: ['models', 'capability-config', 27, 'vendor/model-a'] },
    { queryKey: ['models', 'capability-config', 27, 'vendor/model-b'] },
  ]);
});
