import { useTranslation } from 'react-i18next';

export function Placeholder({ titleKey }: { titleKey: string }) {
  const { t } = useTranslation();
  return (
    <section className="mx-auto max-w-5xl p-8">
      <h1 className="text-2xl font-semibold text-zinc-900 dark:text-zinc-50">{t(titleKey)}</h1>
      <p className="mt-2 text-sm text-zinc-500 dark:text-zinc-400">{t('placeholder.body')}</p>
    </section>
  );
}
