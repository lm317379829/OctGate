import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

const readJson = path => JSON.parse(readFileSync(new URL(`../${path}`, import.meta.url), 'utf8'));

test('localized plugin metadata uses the approved brand titles', () => {
  assert.equal(readJson('locale/en.json').meta.title, 'Octopus gateway');
  assert.equal(readJson('locale/zh.json').meta.title, '章鱼聚合网关');
  assert.equal(readJson('locale/zh-Hant.json').meta.title, '章鱼聚合网关');
});

test('localized plugin descriptions tell users where to configure a group provider', () => {
  const descriptions = [
    ['locale/en.json', 'left sidebar', 'octopus-g<ID>'],
    ['locale/zh.json', '左侧导航栏', 'octopus-g<ID>'],
    ['locale/zh-Hant.json', '左側導覽列', 'octopus-g<ID>'],
  ];
  for (const [path, firstStep, providerId] of descriptions) {
    const description = readJson(path).meta.description;
    assert.equal(typeof description, 'string', `${path} description`);
    assert.ok(description.trim().length >= 60, `${path} description should explain capability and first use`);
    assert.ok(description.includes(firstStep), `${path} should name the sidebar entry`);
    assert.ok(description.includes(providerId), `${path} should show the group provider ID`);
  }
});

test('manifest name and default metadata are available', () => {
  const manifest = readJson('package.json');
  assert.equal(manifest.name, 'dsh-octopus-gateway');
  assert.equal(typeof manifest.description, 'string');
  assert.ok(manifest.description.trim().length >= 40);
});
