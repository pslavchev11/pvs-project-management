import { useTranslation } from 'react-i18next';

export function Placeholder({ titleKey }: { titleKey: string }) {
  const { t } = useTranslation();
  return (
    <section className="mx-auto max-w-5xl p-8">
      <h1 className="text-title text-fg">{t(titleKey)}</h1>
      <p className="mt-2 text-body text-fg-secondary">{t('placeholder.body')}</p>
    </section>
  );
}
