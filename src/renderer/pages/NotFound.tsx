import { useTranslation } from 'react-i18next';
import { DEFAULT_PATH, href } from '../app/router';

export function NotFound({ path }: { path: string }) {
  const { t } = useTranslation();
  return (
    <section className="mx-auto max-w-5xl p-8">
      <h1 className="text-title text-fg">{t('notFound.title')}</h1>
      <p className="mt-2 text-body text-fg-secondary">{t('notFound.body', { path })}</p>
      <a href={href(DEFAULT_PATH)} className="mt-4 inline-block text-label text-accent hover:underline">
        {t('notFound.back')}
      </a>
    </section>
  );
}
