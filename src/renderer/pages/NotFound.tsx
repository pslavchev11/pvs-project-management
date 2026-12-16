import { useTranslation } from 'react-i18next';
import { DEFAULT_PATH, href } from '../app/router';

export function NotFound({ path }: { path: string }) {
  const { t } = useTranslation();
  return (
    <section className="mx-auto max-w-5xl p-8">
      <h1 className="text-2xl font-semibold text-zinc-900 dark:text-zinc-50">{t('notFound.title')}</h1>
      <p className="mt-2 text-sm text-zinc-500 dark:text-zinc-400">{t('notFound.body', { path })}</p>
      <a
        href={href(DEFAULT_PATH)}
        className="mt-4 inline-block text-sm font-medium text-indigo-600 hover:underline dark:text-indigo-400"
      >
        {t('notFound.back')}
      </a>
    </section>
  );
}
