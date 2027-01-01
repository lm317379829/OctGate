import assert from 'node:assert/strict';
import test from 'node:test';
import { PROTOCOL, WIRE_PROTOCOL } from '../lib/constants.js';
import { resolveGrantProtocol, selectProtocol } from '../lib/upstream.js';

const cases = [
  [WIRE_PROTOCOL.OpenAIChat, PROTOCOL.OpenAIChatCompletion],
  [WIRE_PROTOCOL.OpenAIResponses, PROTOCOL.OpenAIResponse],
  [WIRE_PROTOCOL.AnthropicMessages, PROTOCOL.AnthropicMessage],
  [WIRE_PROTOCOL.GoogleGemini, PROTOCOL.GoogleGemini],
];

test('legacy grant protocol masks preserve existing selection priority', () => {
  assert.equal(selectProtocol(PROTOCOL.OpenAIChatCompletion | PROTOCOL.OpenAIResponse), PROTOCOL.OpenAIChatCompletion);
  assert.equal(selectProtocol(PROTOCOL.OpenAIResponse | PROTOCOL.AnthropicMessage), PROTOCOL.OpenAIResponse);
  assert.equal(selectProtocol(PROTOCOL.AnthropicMessage | PROTOCOL.OpenAIImage), PROTOCOL.AnthropicMessage);
  assert.equal(selectProtocol(PROTOCOL.OpenAIImage | PROTOCOL.GoogleGemini), PROTOCOL.OpenAIImage);
  assert.equal(selectProtocol(PROTOCOL.GoogleGemini), PROTOCOL.GoogleGemini);
});

test('explicit model override wins over grant mask and channel default for all four protocols', () => {
  for (const [override, expected] of cases) {
    assert.equal(
      resolveGrantProtocol(
        { default_protocol: WIRE_PROTOCOL.OpenAIChat },
        { protocol_override: override },
        PROTOCOL.AnthropicMessage,
      ),
      expected,
    );
  }
});

test('legacy nonzero grant mask wins over the channel default when no model override exists', () => {
  assert.equal(
    resolveGrantProtocol(
      { default_protocol: WIRE_PROTOCOL.GoogleGemini },
      { protocol_override: null },
      PROTOCOL.OpenAIResponse | PROTOCOL.AnthropicMessage,
    ),
    PROTOCOL.OpenAIResponse,
  );
});

test('channel default supplies protocol only when grant has no legacy protocol bits', () => {
  for (const [default_protocol, expected] of cases) {
    assert.equal(resolveGrantProtocol({ default_protocol }, { protocol_override: null }, 0), expected);
  }
  assert.equal(resolveGrantProtocol({}, {}, 0), PROTOCOL.OpenAIChatCompletion);
});

test('unsupported protocol identifiers fail closed', () => {
  assert.throws(
    () => resolveGrantProtocol({ default_protocol: 'unknown' }, {}, 0),
    /unsupported channel protocol/,
  );
  assert.throws(
    () => resolveGrantProtocol({}, { protocol_override: 'unknown' }, 0),
    /unsupported model protocol/,
  );
});
