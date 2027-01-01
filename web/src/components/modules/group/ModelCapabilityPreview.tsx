import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslations } from 'use-intl';
import { apiRequest } from '@/api/client';
import { parseObjectDraft } from './editor-drafts';

type Capabilities = Record<string, unknown>;
type Sources = Record<string, { source?: string; source_type?: string } | string>;
type Preview = {
    common: Capabilities;
    effective: Capabilities;
    members: Array<{ channel_id: number; channel_name: string; automatic: Capabilities; automatic_sources: Sources; effective: Capabilities; sources: Sources; warnings: string[] }>;
};

function Values({ values, sources }: { values: Capabilities; sources?: Sources }) {
    const t = useTranslations('group.form');
    const entries = Object.entries(values);
    if (!entries.length) return <p className="text-muted-foreground">—</p>;
    return <dl className="space-y-1">
        {entries.map(([key, value]) => {
            const source = sources?.[key];
            const label = typeof source === 'string' ? source : source?.source_type === 'group' ? t('previewGroupSource') : source?.source;
            return <div key={key} className="flex flex-wrap justify-between gap-x-3">
                <dt className="font-mono break-all text-muted-foreground">{key}</dt>
                <dd className="min-w-0 break-words">{JSON.stringify(value)}{label && <span className="text-muted-foreground"> · {label}</span>}</dd>
            </div>;
        })}
    </dl>;
}

export function ModelCapabilityPreview({ modelName, grantIds, draft }: { modelName: string; grantIds: number[]; draft: string }) {
    const t = useTranslations('group.form');
    const [open, setOpen] = useState(false);
    const overrides = useMemo(() => {
        try { return parseObjectDraft(draft, 'capability_overrides'); } catch { return null; }
    }, [draft]);
    const input = { model_name: modelName, channel_grant_ids: grantIds, capability_overrides: overrides };
    const { data, error, isPending } = useQuery({
        queryKey: ['groups', 'model-capability-preview', input],
        queryFn: ({ signal }) => apiRequest<Preview>('/api/v1/group/model-capabilities/preview', { method: 'POST', body: input, signal }),
        enabled: open && overrides !== null && grantIds.length > 0,
        retry: false,
    });
    return <details className="rounded-lg bg-muted/30 p-2 text-xs" onToggle={(event) => setOpen(event.currentTarget.open)}>
        <summary className="cursor-pointer font-medium">{t('previewCapabilities')}</summary>
        {open && <div className="mt-2 space-y-3">
            {overrides === null ? <p>{t('previewInvalid')}</p> : error ? <p role="alert" className="text-destructive">{error.message}</p>
                : !grantIds.length ? <p>{t('previewNoMembers')}</p> : isPending ? <p role="status">{t('previewLoading')}</p>
                : data && (data.members.length ? <>
                    <div className="grid gap-3 md:grid-cols-2">
                        <section><h4 className="font-medium">{t('previewCommon')}</h4><Values values={data.common} /></section>
                        <section><h4 className="font-medium">{t('previewEffective')}</h4><Values values={data.effective} /></section>
                    </div>
                    {data.members.map((member) => <section key={member.channel_id} className="space-y-1 border-t border-border/60 pt-2">
                        <h4 className="font-semibold break-words">{member.channel_name}</h4>
                        <div className="grid gap-3 md:grid-cols-2">
                            <div><h5 className="font-medium">{t('previewAutomatic')}</h5><Values values={member.automatic} sources={member.automatic_sources} /></div>
                            <div><h5 className="font-medium">{t('previewMemberEffective')}</h5><Values values={member.effective} sources={member.sources} /></div>
                        </div>
                        {member.warnings.length > 0 && <ul className="list-disc space-y-1 pl-4 text-muted-foreground">{member.warnings.map((warning, index) => <li key={index}>{warning}</li>)}</ul>}
                    </section>)}
                </> : <p>{t('previewNoMembers')}</p>)}
        </div>}
    </details>;
}
