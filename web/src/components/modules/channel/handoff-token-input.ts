import { parseCapabilityTokenCount } from './capability-input';

export type HandoffTokenInputDraft = {
    draft: string;
    value: number | undefined;
    valid: boolean;
};

export function parseHandoffTokenInputDraft(input: string): HandoffTokenInputDraft {
    try {
        const value = parseCapabilityTokenCount(input);
        return { draft: input, value, valid: value !== undefined };
    } catch {
        return { draft: input, value: undefined, valid: false };
  }
}

export function handoffTokenDraftAfterToggle(
    enabled: boolean,
    draft: string,
    value: number,
    fallbackValue: number,
): { draft: string; value: number } {
    if (!enabled && (!Number.isSafeInteger(value) || value <= 0)) {
        return { draft: String(fallbackValue), value: fallbackValue };
    }
    return { draft, value };
}
