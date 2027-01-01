import { createContext, useContext, useLayoutEffect, useState, type ReactNode } from 'react';
import { IntlProvider } from 'use-intl';
import type { Locale } from '@/stores/setting';
import { defaultHost, type HostState } from './host';

import zh_hansMessages from '@/locales/zh_hans.json';
import zh_hantMessages from '@/locales/zh_hant.json';
import enMessages from '@/locales/en.json';

const messages: Record<Locale, typeof zh_hansMessages> = {
    zh_hans: zh_hansMessages,
    zh_hant: zh_hantMessages,
    en: enMessages,
};

const languageTags: Record<Locale, string> = {
    zh_hans: 'zh-Hans',
    zh_hant: 'zh-Hant',
    en: 'en',
};

type LocaleSelection = Locale | 'system';
const LocaleContext = createContext<{ locale: LocaleSelection; resolvedLocale: Locale; setLocale: (value: string) => void } | null>(null);

export function LocaleProvider({ children, scope, host = defaultHost }: { children: ReactNode; scope?: HTMLElement; host?: HostState }) {
    const [selection, setSelection] = useState<LocaleSelection>(() => {
        try {
            const stored = JSON.parse(localStorage.getItem('octo-gateway-settings') ?? 'null')?.state?.locale;
            if (stored === 'system' || stored === 'zh_hans' || stored === 'zh_hant' || stored === 'en') return stored;
        } catch {}
        return 'system';
    });
    const locale = selection === 'system' ? host.locale : selection;
    const setLocale = (value: string) => {
        if (value !== 'system' && value !== 'zh_hans' && value !== 'zh_hant' && value !== 'en') return;
        setSelection(value);
        try {
            let stored;
            try { stored = JSON.parse(localStorage.getItem('octo-gateway-settings') ?? 'null'); } catch {}
            localStorage.setItem('octo-gateway-settings', JSON.stringify({
                ...stored, state: { ...stored?.state, locale: value }, version: stored?.version ?? 0,
            }));
        } catch {}
    };

    useLayoutEffect(() => {
        if (scope) scope.lang = languageTags[locale];
    }, [locale, scope]);

    return (
        <LocaleContext.Provider value={{ locale: selection, resolvedLocale: locale, setLocale }}>
        <IntlProvider
            locale={languageTags[locale]}
            messages={messages[locale]}
            timeZone="Asia/Shanghai"
        >
            {children}
        </IntlProvider>
        </LocaleContext.Provider>
    );
}

export function useLocaleSelection() {
    const context = useContext(LocaleContext);
    if (!context) throw new Error('useLocaleSelection must be used within LocaleProvider');
    return context;
}
