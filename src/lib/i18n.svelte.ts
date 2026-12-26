export type Language = 'ja' | 'en';

export const i18n = $state({
  lang: 'ja' as Language,
  dict: {} as Record<Language, Record<string, string>>,
});

let loading: Promise<void> | null = null;

export async function loadLocales(): Promise<void> {
  if (i18n.dict.ja && i18n.dict.en) return;
  if (!loading) {
    loading = Promise.all(
      (['ja', 'en'] as const).map(async (lang) => {
        try {
          const response = await fetch(`/locales/${lang}.json`);
          if (response.ok) return [lang, (await response.json()) as Record<string, string>] as const;
        } catch {
          // fall through
        }
        return [lang, {}] as const;
      }),
    )
      .then((entries) => {
        i18n.dict = Object.fromEntries(entries) as Record<Language, Record<string, string>>;
      })
      .finally(() => {
        loading = null;
      });
  }
  await loading;
}

export function setLocale(lang: Language): void {
  i18n.lang = lang;
  if (typeof document !== 'undefined') document.documentElement.lang = lang;
}

export function t(key: string, vars?: Record<string, string | number>): string {
  let out = i18n.dict[i18n.lang]?.[key] ?? key;
  if (vars) {
    for (const name in vars) out = out.replaceAll(`{${name}}`, String(vars[name]));
  }
  return out;
}
