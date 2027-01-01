export type ConcurrencyLimitDraft = {
    draft: string;
    value: number | undefined;
    valid: boolean;
};

export function parseConcurrencyLimitDraft(input: string): ConcurrencyLimitDraft {
    if (input === '') return { draft: input, value: 0, valid: true };
    if (!/^\d+$/.test(input)) return { draft: input, value: undefined, valid: false };
    const value = Number(input);
    if (!Number.isSafeInteger(value) || value < 0) return { draft: input, value: undefined, valid: false };
    return { draft: input, value, valid: true };
}
