import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';

test('declares Host services and registers source-authored handoff coordinator', async () => {
  const indexSource = await readFile(new URL('../lib/index.js', import.meta.url), 'utf8');
  const handoffSource = await readFile(new URL('../lib/session-handoff.js', import.meta.url), 'utf8');
  assert.match(indexSource, /export const inject\s*=\s*\[[^\]]*['"]sessions['"]/);
  assert.match(indexSource, /export const inject\s*=\s*\[[^\]]*['"]sessionController['"]/);
  assert.match(indexSource, /export const inject\s*=\s*\[[^\]]*['"]tokenMeter['"]/);
  assert.match(indexSource, /export const inject\s*=\s*\[[^\]]*['"]workspaceRegistry['"]/);
  assert.match(indexSource, /export const inject\s*=\s*\[[^\]]*['"]workingDirectory['"]/);
  assert.match(indexSource, /export const inject\s*=\s*\[[^\]]*['"]sessionTitle['"]/);
  assert.match(indexSource, /export const inject\s*=\s*\[[^\]]*['"]fs['"]/);
  assert.match(indexSource, /export const inject\s*=\s*\[[^\]]*['"]systemPrompt['"]/);
  assert.doesNotMatch(indexSource, /export const inject\s*=\s*\[[^\]]*['"]attachments['"]/);
  assert.match(indexSource, /registerSessionHandoff\(ctx,\s*store\)/);
  assert.match(indexSource, /disposers\.push\([\s\S]*?registerSessionHandoff/);

  assert.match(handoffSource, /sessionController\.selectModel\(/);
  assert.match(handoffSource, /sessionController\.prompt\(/);
  assert.match(handoffSource, /sessionController\.wait\(/);
  assert.match(handoffSource, /fs\.stat\(/);
  assert.match(handoffSource, /fs\.readText\(/);
  assert.match(handoffSource, /sessionController\.create\(/);
});
