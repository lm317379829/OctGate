import assert from 'node:assert/strict';
import test from 'node:test';
import { PROTOCOL } from '../lib/constants.js';
import { applyGroupModelConfig, applyGroupParameterDefaults, normalizeGroupModelConfig } from '../lib/group-model-config.js';
import { buildUpstreamRequest } from '../lib/upstream.js';

const base = { contextWindow: 128000, maxInputTokens: 100000, maxOutputTokens: 8192, maxOutputTokensNonStreaming: 4096, reasoningEfforts: ['low', 'medium', 'high'], defaultEffort: 'high', defaultMaxTokens: 4096, thinkingMode: 'effort' };

test('group capability overrides clip to the selected member and intersect reasoning support', () => {
  const config = normalizeGroupModelConfig({ capability_overrides: { contextWindow: 200000, maxOutputTokens: 10000, reasoningEfforts: ['low', 'max'], defaultEffort: 'max' } });
  const result = applyGroupModelConfig(base, config);
  assert.equal(result.effective.contextWindow, 128000);
  assert.equal(result.effective.maxOutputTokens, 8192);
  assert.deepEqual(result.effective.reasoningEfforts, ['low']);
  assert.equal(result.effective.defaultEffort, null);
  assert.ok(result.warnings.length > 0);
});

test('narrowing group capability cannot leave inherited defaults out of bounds', () => {
  const { effective } = applyGroupModelConfig(base, { capability_overrides: { maxOutputTokens: 1024, reasoningEfforts: ['low'] } });
  assert.equal(effective.defaultMaxTokens, 1024);
  assert.equal(effective.defaultEffort, null);
  assert.equal(applyGroupModelConfig(base, { capability_overrides: { defaultEffort: null } }).effective.defaultEffort, null);
});

test('group parameter defaults preserve caller options and validate the whitelist', () => {
  const config = normalizeGroupModelConfig({ parameters: { temperature: 0.4, top_p: 0.8, top_k: 20, stop: ['DONE'], seed: 7 } });
  const options = applyGroupParameterDefaults({ temperature: 0.9, topP: 0.5 }, config.parameters);
  assert.equal(options.temperature, 0.9);
  assert.equal(options.topP, 0.5);
  assert.equal(options.top_k, 20);
  assert.throws(() => normalizeGroupModelConfig({ parameters: { unknown: true } }), /unknown/);
  assert.throws(() => normalizeGroupModelConfig({ parameters: { stop: [''] } }), /stop/);
});

test('protocol request builders map only supported group defaults and warn when omitted', () => {
  const channel = { base_url: 'https://wire.invalid', custom_header: [], param_override: '' };
  const options = { messages: [], stream: true, temperature: 0.6, top_p: 0.7, top_k: 20, stop: ['DONE'], seed: 13 };
  const config = { temperature: 0.6, top_p: 0.7, top_k: 20, stop: ['DONE'], seed: 13 };
  const make = (protocol) => buildUpstreamRequest(channel, 'key', protocol, options, 'actual/model', { groupParameters: config });
  const chat = make(PROTOCOL.OpenAIChatCompletion);
  assert.equal(chat.body.top_p, 0.7);
  assert.deepEqual(chat.body.stop, ['DONE']);
  assert.equal(chat.body.seed, 13);
  assert.ok(chat.parameterWarnings.some((warning) => warning.includes('top_k')));
  const responses = make(PROTOCOL.OpenAIResponse);
  assert.equal(responses.body.top_p, 0.7);
  assert.ok(responses.parameterWarnings.some((warning) => warning.includes('seed')));
  const anthropic = make(PROTOCOL.AnthropicMessage);
  assert.equal(anthropic.body.top_k, 20);
  assert.deepEqual(anthropic.body.stop_sequences, ['DONE']);
  assert.ok(anthropic.parameterWarnings.some((warning) => warning.includes('seed')));
  const gemini = make(PROTOCOL.GoogleGemini);
  assert.equal(gemini.body.generationConfig.topP, 0.7);
  assert.equal(gemini.body.generationConfig.topK, 20);
  assert.deepEqual(gemini.body.generationConfig.stopSequences, ['DONE']);
  assert.equal(gemini.body.generationConfig.seed, 13);
});

test('channel param_override remains higher priority than group parameter defaults', () => {
  const channel = {
    base_url: 'https://wire.invalid',
    custom_header: [],
    param_override: JSON.stringify({ top_p: 0.2, stop: ['CHANNEL'], seed: 99 }),
  };
  const request = buildUpstreamRequest(channel, 'key', PROTOCOL.OpenAIChatCompletion, {
    messages: [],
    stream: true,
    top_p: 0.7,
    stop: ['CALLER'],
    seed: 13,
  }, 'actual/model', { groupParameters: { top_p: 0.6, stop: ['GROUP'], seed: 7 } });

  assert.equal(request.body.top_p, 0.2);
  assert.deepEqual(request.body.stop, ['CHANNEL']);
  assert.equal(request.body.seed, 99);
});

test('channel param_override cannot restore reasoning removed by request policy', () => {
  const channel = {
    base_url: 'https://wire.invalid',
    custom_header: [],
    param_override: JSON.stringify({
      reasoning: { effort: 'high' },
      reasoning_effort: 'high',
      thinking: { type: 'enabled' },
      output_config: { effort: 'high' },
    }),
  };
  const request = buildUpstreamRequest(channel, 'key', PROTOCOL.OpenAIChatCompletion, {
    messages: [], stream: true, reasoningEffort: 'high',
  }, 'actual/model', { stripReasoning: true });

  assert.equal('reasoning' in request.body, false);
  assert.equal('reasoning_effort' in request.body, false);
  assert.equal('thinking' in request.body, false);
  assert.equal('output_config' in request.body, false);
});

test('Anthropic out-of-range caller temperature is omitted with a warning', () => {
  const request = buildUpstreamRequest({ base_url: 'https://wire.invalid', custom_header: [] }, 'key',
    PROTOCOL.AnthropicMessage, { messages: [], stream: true, temperature: 1.5 }, 'actual/model');
  assert.equal('temperature' in request.body, false);
  assert.ok(request.parameterWarnings.some(warning => warning.includes('temperature')));

  const overridden = buildUpstreamRequest({ base_url: 'https://wire.invalid', custom_header: [],
    param_override: JSON.stringify({ temperature: 1.5 }) }, 'key', PROTOCOL.AnthropicMessage,
  { messages: [], stream: true }, 'actual/model');
  assert.equal('temperature' in overridden.body, false);
  assert.ok(overridden.parameterWarnings.some(warning => warning.includes('temperature')));
});
