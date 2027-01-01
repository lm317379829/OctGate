import type { GroupModelConfig } from '@/api/group';

export interface GroupModelDraft {
    display_name: string;
    capability_overrides: string;
    parameters: string;
}

export type GroupModelDrafts = Record<string, GroupModelDraft>;

export function createGroupModelDrafts(configs: GroupModelConfig[] = []): GroupModelDrafts {
    return Object.fromEntries(configs.map((config) => [config.model_name, {
        display_name: config.display_name || '',
        capability_overrides: JSON.stringify(config.capability_overrides || {}),
        parameters: JSON.stringify(config.parameters || {}),
    }]));
}

export function updateGroupModelDraft(drafts: GroupModelDrafts, modelName: string, field: keyof GroupModelDraft, value: string): GroupModelDrafts {
    const previous = drafts[modelName] || { display_name: '', capability_overrides: '{}', parameters: '{}' };
    return { ...drafts, [modelName]: { ...previous, [field]: value } };
}

export function parseObjectDraft(text: string, field: string): Record<string, unknown> {
    let value: unknown;
    try {
        value = JSON.parse(text || '{}');
    } catch {
        throw new Error(`${field} must be valid JSON`);
    }
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${field} must be a JSON object`);
    return value as Record<string, unknown>;
}

export function buildGroupModelConfigs(drafts: GroupModelDrafts, selectedModelNames: string[]): GroupModelConfig[] {
    return [...new Set(selectedModelNames)].map((modelName) => {
        const draft = drafts[modelName] || { display_name: '', capability_overrides: '{}', parameters: '{}' };
        return {
            model_name: modelName,
            display_name: draft.display_name.trim(),
            capability_overrides: parseObjectDraft(draft.capability_overrides, 'capability_overrides'),
            parameters: parseObjectDraft(draft.parameters, 'parameters'),
        };
    });
}

export function parseRetryStatusDraft(text: string): number[] {
    const input = text.trim();
    if (!input) return [];
    const statuses = new Set<number>();
    for (const raw of input.split(',')) {
        const token = raw.trim();
        if (!/^\d{3}(?:-\d{3})?$/.test(token)) throw new Error(`invalid retry status token: ${token}`);
        const [startPart, endPart = startPart] = token.split('-');
        const start = Number(startPart);
        const end = Number(endPart);
        if (start > end) throw new Error(`retry status range is reversed: ${token}`);
        for (let status = start; status <= end; status++) {
            if (status < 400 || status > 599 || status === 401 || status === 403) throw new Error(`retry status ${status} is not allowed`);
            statuses.add(status);
        }
    }
    return [...statuses].sort((a, b) => a - b);
}
