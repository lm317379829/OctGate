import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

const readJson = path => JSON.parse(readFileSync(new URL(`../${path}`, import.meta.url), 'utf8'));

test('localized plugin metadata uses the approved brand titles', () => {
  assert.equal(readJson('locale/en.json').meta.title, 'Octo Gateway');
  assert.equal(readJson('locale/zh.json').meta.title, '章鱼网关');
  assert.equal(readJson('locale/zh-Hant.json').meta.title, '章魚網關');
});

test('localized plugin descriptions tell users where to configure a group provider', () => {
  const descriptions = [
    ['locale/en.json', 'left sidebar', 'octo-g<ID>'],
    ['locale/zh.json', '左侧导航栏', 'octo-g<ID>'],
    ['locale/zh-Hant.json', '左側導覽列', 'octo-g<ID>'],
  ];
  for (const [path, firstStep, providerId] of descriptions) {
    const description = readJson(path).meta.description;
    assert.equal(typeof description, 'string', `${path} description`);
    assert.ok(description.trim().length >= 60, `${path} description should explain capability and first use`);
    assert.ok(description.includes(firstStep), `${path} should name the sidebar entry`);
    assert.ok(description.includes(providerId), `${path} should show the group provider ID`);
    assert.ok(description.includes('dsh-octo-gateway'), `${path} should name the new package`);
    assert.ok(description.includes('dsh-octopus-gateway'), `${path} should explain the original-plugin lineage`);
  }
});

test('manifest name and default metadata are available', () => {
  const manifest = readJson('package.json');
  assert.equal(manifest.name, 'dsh-octo-gateway');
  assert.equal(manifest.version, '1.2.2');
  assert.equal(typeof manifest.description, 'string');
  assert.ok(manifest.description.trim().length >= 40);
});

test('README uses the independent package identity and explains the original-plugin lineage', () => {
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
  assert.match(readme, /^# 章鱼网关$/m);
  assert.match(readme, /基于.{0,80}dsh-octopus-gateway.{0,80}继续修改开发/s);
  assert.match(readme, /dsh-octo-gateway-1\.2\.2\.tgz/);
  assert.match(readme, /"target":\s*"dsh-octo-gateway"/);
  assert.match(readme, /octo-g<ID>/);
  assert.match(readme, /octo_gateway/);
  assert.match(readme, /octo_image_generation/);
  assert.match(readme, /octo_image_edit/);
  assert.match(readme, /不自动迁移|不会自动迁移|独立安装/);
  assert.doesNotMatch(readme, /plugin --profile (?:desktop|web) add dsh-octopus-gateway/);
});

test('visible product labels use the new Octo Gateway brand', () => {
  const shareCard = readFileSync(new URL('../web/src/components/modules/home/index.tsx', import.meta.url), 'utf8');
  const shell = readFileSync(new URL('../web/src/components/app-shell.tsx', import.meta.url), 'utf8');
  const tools = readFileSync(new URL('../lib/image-tools.js', import.meta.url), 'utf8');
  const adapter = readFileSync(new URL('../lib/adapter.js', import.meta.url), 'utf8');
  const login = readFileSync(new URL('../web/src/components/modules/login/index.tsx', import.meta.url), 'utf8');
  const dashboard = readFileSync(new URL('../web/src/components/modules/apikey-dashboard/index.tsx', import.meta.url), 'utf8');
  const settingsApi = readFileSync(new URL('../web/src/api/setting.ts', import.meta.url), 'utf8');
  assert.match(shareCard, /font-bold">Octo Gateway<\/span>/);
  assert.match(shareCard, /octo-gateway-\$\{dayjs\(\)/);
  assert.match(shell, /Octo Gateway v\$\{version\}/);
  assert.doesNotMatch(tools, /toolError\('(?:Octopus|Selected Octopus|No available Octopus)/);
  assert.doesNotMatch(adapter, /error: `Octopus model|failure: \{ message: `Octopus model/);
  assert.match(login, /<h1 className="text-2xl font-bold">Octo Gateway<\/h1>/);
  assert.match(dashboard, /tracking-tight">Octo Gateway<\/h1>/);
  assert.match(settingsApi, /octo-gateway-export-/);
});
