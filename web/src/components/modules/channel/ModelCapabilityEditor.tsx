import { useState } from 'react';
import { useTranslations } from 'use-intl';
import { useModelCapabilityConfig, useSaveModelCapabilityConfig } from '@/api/model';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { parseCapabilityTokenCount, parseReasoningEfforts } from './capability-input';

type EditableField = 'contextWindow' | 'maxOutputTokens' | 'thinkingMode' | 'reasoningEfforts';
type Drafts = Partial<Record<EditableField, string>>;

function format(value: unknown): string {
    return Array.isArray(value) ? value.join(', ') : value === undefined || value === null ? '—' : String(value);
}

function source(value: unknown): string {
    return typeof value === 'string' ? value : (value as { source?: string } | undefined)?.source || '';
}

function sameList(left: unknown, right: unknown): boolean {
    return Array.isArray(left) && Array.isArray(right)
        && left.length === right.length
        && left.every((value, index) => value === right[index]);
}

export function ModelCapabilityEditor({ modelName, channelId }: { modelName: string; channelId?: number }) {
    const t = useTranslations('channel.form');
    const { data, isLoading, isError } = useModelCapabilityConfig(modelName, channelId);
    const save = useSaveModelCapabilityConfig();
    const [drafts, setDrafts] = useState<Drafts>({});
    const [error, setError] = useState('');

    if (channelId === undefined) return <p className="text-xs text-muted-foreground">{t('capabilitySaveFirst')}</p>;
    if (isLoading) return <p className="text-xs text-muted-foreground">{t('capabilityLoading')}</p>;
    if (isError || !data) return <p className="text-xs text-muted-foreground">{t('capabilityUnavailable')}</p>;

    const fields: { key: EditableField; label: string }[] = [
        { key: 'contextWindow', label: t('contextWindow') },
        { key: 'maxOutputTokens', label: t('maxOutputTokens') },
        { key: 'thinkingMode', label: t('thinkingMode') },
        { key: 'reasoningEfforts', label: t('reasoningEfforts') },
    ];
    const read = (field: EditableField) => Object.prototype.hasOwnProperty.call(drafts, field)
        ? drafts[field] ?? ''
        : format(data.overrides[field] ?? data.automatic[field]);
    const setDraft = (field: EditableField, value: string) => setDrafts((previous) => ({ ...previous, [field]: value }));

    const saveDraft = async (unsupportedReasoning = false) => {
        setError('');
        try {
            const overrides: Record<string, unknown> = { ...data.overrides };
            for (const [field, value] of Object.entries(drafts) as [EditableField, string][]) {
                if (value.trim() === '') {
                    delete overrides[field];
                } else if (field === 'contextWindow' || field === 'maxOutputTokens') {
                    const parsed = parseCapabilityTokenCount(value);
                    if (parsed === undefined) delete overrides[field];
                    else overrides[field] = parsed;
                } else if (field === 'reasoningEfforts') {
                    const parsed = parseReasoningEfforts(value);
                    if (parsed.length === 0) delete overrides[field];
                    else overrides[field] = parsed;
                } else {
                    overrides[field] = value;
                }
            }
            if (Object.prototype.hasOwnProperty.call(drafts, 'thinkingMode')
                && drafts.thinkingMode === ''
                && sameList(overrides.reasoningEfforts, data.automatic.reasoningEfforts)) {
                delete overrides.reasoningEfforts;
            }
            if (unsupportedReasoning) overrides.reasoningEfforts = [];
            await save.mutateAsync({ name: modelName, channel_id: channelId, overrides });
            setDrafts({});
        } catch (cause) {
            setError(cause instanceof Error ? cause.message : t('capabilitySaveError'));
        }
    };

    const rows = fields.map(({ key, label }) => {
        const automatic = data.automatic[key];
        const overridden = Object.prototype.hasOwnProperty.call(data.overrides, key);
        const effective = data.effective[key];
        const currentSource = source(data.sources[key]);
        return <div key={key} className="grid gap-2 rounded-md border border-border/50 p-2 sm:grid-cols-[minmax(9rem,.7fr)_minmax(0,1.3fr)]">
            <div className="min-w-0">
                <div className="text-xs font-medium">{label}</div>
                <div className="mt-1 break-words text-[11px] text-muted-foreground">{t('capabilityAuto')}: {format(automatic)}</div>
                {overridden && <div className="break-words text-[11px] text-muted-foreground">{t('capabilityOverride')}: {format(data.overrides[key])}</div>}
                <div className="break-words text-[11px] text-muted-foreground">{t('capabilityEffective')}: {format(effective)}{currentSource ? ` · ${currentSource}` : ''}</div>
            </div>
            {key === 'thinkingMode' ? <Select value={read(key) || '__auto'} onValueChange={(value) => setDraft(key, value === '__auto' ? '' : value)}>
                <SelectTrigger aria-label={label} size="sm" className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>
                    <SelectItem value="__auto">{t('capabilityUseAutomatic')}</SelectItem>
                    {(['effort', 'budget', 'adaptive', 'none', 'deepseek'] as const).map((mode) => <SelectItem key={mode} value={mode}>{t(`thinkingMode_${mode}`)}</SelectItem>)}
                </SelectContent>
            </Select> : <Input
                aria-label={label}
                value={read(key)}
                onChange={(event) => setDraft(key, event.target.value)}
                placeholder={format(automatic)}
                className="h-8 rounded-lg text-xs"
            />}
        </div>;
    });

    return <section className="space-y-2 rounded-lg border border-border/60 bg-background/60 p-2 text-xs" aria-label={t('capabilitySummary')}>
        <div className="font-medium">{t('capabilitySummary')}</div>
        <div className="grid gap-2">{rows}</div>
        {data.warnings.map((warning, index) => <p key={index} className="text-amber-700 dark:text-amber-400">{warning}</p>)}
        {error && <p role="alert" className="text-destructive">{error}</p>}
        <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" onClick={() => void saveDraft()} disabled={save.isPending}>{t('capabilitySave')}</Button>
            <Button type="button" size="sm" variant="outline" onClick={() => void saveDraft(true)} disabled={save.isPending}>{t('capabilityUnsupportedReasoning')}</Button>
        </div>
    </section>;
}
