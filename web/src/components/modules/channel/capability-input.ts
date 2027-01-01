const REASONING_EFFORT_TOKEN = /^[a-z][a-z0-9_-]{0,39}$/;

export function parseCapabilityTokenCount(input: string): number | undefined {
    const value = input.trim();
    if (value === '') return undefined;

    const match = /^(\d+)([km])?$/i.exec(value);
    if (!match) throw new Error('请输入正整数，可使用 k 或 m 后缀');

    const base = Number(match[1]);
    const multiplier = match[2]?.toLowerCase() === 'm' ? 1_000_000 : match[2] ? 1_000 : 1;
    const result = base * multiplier;
    if (!Number.isSafeInteger(result) || result <= 0) {
        throw new Error('数值必须为正安全整数');
    }
    return result;
}

export function parseReasoningEfforts(input: string): string[] {
    const tokens = input.trim() === '' ? [] : input.trim().split(/[,，\s]+/);
    const unique = [...new Set(tokens)];
    if (unique.some((token) => !REASONING_EFFORT_TOKEN.test(token))) {
        throw new Error('推理等级格式无效');
    }
    return unique;
}
