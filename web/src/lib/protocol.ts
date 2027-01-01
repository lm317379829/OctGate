import type { WireProtocol } from '@/api/channel';

// 位值与后端 lib/constants.js 中的 PROTOCOL 一致，不可变更。
export const Protocol = Object.freeze({
    OpenAIChatCompletion: 1 << 1,
    OpenAIResponse: 1 << 2,
    AnthropicMessage: 1 << 3,
    OpenAIImage: 1 << 4,
    GoogleGemini: 1 << 5,
} as const);

const protocolMasks: Record<WireProtocol, number> = {
    'openai-chat-completions': Protocol.OpenAIChatCompletion,
    'openai-responses': Protocol.OpenAIResponse,
    'anthropic-messages': Protocol.AnthropicMessage,
    'google-gemini': Protocol.GoogleGemini,
};

export function protocolMaskForWireProtocol(protocol: WireProtocol) {
    return protocolMasks[protocol];
}
