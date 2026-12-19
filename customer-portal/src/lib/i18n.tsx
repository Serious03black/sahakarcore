import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import { humanize } from './format';
import { en, mr } from './i18n-dict';

export type Lang = 'en' | 'mr';
type Dict = Record<string, string>;
const dicts: Record<Lang, Dict> = { en, mr };

interface I18n {
  lang: Lang;
  setLang: (l: Lang) => void;
  t: (key: string, params?: Record<string, string | number>) => string;
  /** label for a status / enum code coming from the API */
  ts: (code: string | null | undefined) => string;
  /** localized product label */
  tp: (code: string | null | undefined) => string;
  /** user-facing message for an API error */
  te: (err: unknown) => string;
  /** pick name_en / name_mr from an API record */
  tn: (rec: { name_en?: string | null; name_mr?: string | null; name?: string | null } | null | undefined) => string;
}

const Ctx = createContext<I18n | null>(null);
const STORAGE_KEY = 'sc_customer_lang';

export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(() => (localStorage.getItem(STORAGE_KEY) === 'mr' ? 'mr' : 'en'));
  const setLang = useCallback((l: Lang) => {
    localStorage.setItem(STORAGE_KEY, l);
    document.documentElement.lang = l;
    setLangState(l);
  }, []);
  const value = useMemo<I18n>(() => {
    const t = (key: string, params?: Record<string, string | number>) => {
      let s = dicts[lang][key] ?? en[key] ?? humanize(key.split('.').pop());
      if (params) for (const [k, v] of Object.entries(params)) s = s.split(`{${k}}`).join(String(v));
      return s;
    };
    return {
      lang,
      setLang,
      t,
      ts: (code) => (code ? dicts[lang][`s.${code}`] ?? en[`s.${code}`] ?? humanize(code) : '—'),
      tp: (code) => (code ? dicts[lang][`p.${code}`] ?? en[`p.${code}`] ?? humanize(code) : '—'),
      te: (err: any) => {
        const code = err?.code as string | undefined;
        if (code && (dicts[lang][`e.${code}`] || en[`e.${code}`])) return dicts[lang][`e.${code}`] ?? en[`e.${code}`];
        if (err instanceof TypeError) return t('e.NETWORK');
        return err?.message && err.message !== code ? err.message : humanize(code ?? 'ERROR');
      },
      tn: (rec) => (rec ? (lang === 'mr' ? rec.name_mr || rec.name_en || rec.name : rec.name_en || rec.name || rec.name_mr) ?? '—' : '—'),
    };
  }, [lang, setLang]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useI18n() {
  const v = useContext(Ctx);
  if (!v) throw new Error('useI18n outside provider');
  return v;
}
