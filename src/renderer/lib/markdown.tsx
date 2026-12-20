/**
 * Markdown for ticket descriptions and history notes. The text is untrusted (pasted from anywhere, later sent to the
 * agent), so raw HTML is never rendered, images show only their alt text (no request leaves the app), and links do
 * not navigate: they go to main's allow-listed `app.openExternal`, never to window.open or the page itself.
 */
import type { MouseEvent } from 'react';
import { useTranslation } from 'react-i18next';
import ReactMarkdown, { type Components } from 'react-markdown';
import { isAllowedExternalUrl } from '../../shared/external-url';
import { useApi } from '../app/preferences';
import { cx, useToast } from '../components/ui';

function Link({ href, children }: { href?: string | undefined; children?: React.ReactNode }) {
  const api = useApi();
  const toast = useToast();
  const { t } = useTranslation();
  const url = href ?? '';
  const allowed = isAllowedExternalUrl(url);
  const open = async (e: MouseEvent) => {
    e.preventDefault();
    const r = await api.invoke('app.openExternal', { url });
    if (!r.ok || !r.value.opened) toast({ tone: 'danger', title: t('markdown.blocked'), description: url });
  };
  if (!allowed) {
    // Shown, not followed: the user can still read (and copy) where it pointed.
    return (
      <span className="text-fg-secondary underline decoration-dotted" title={t('markdown.blockedHint', { url })}>
        {children}
      </span>
    );
  }
  return (
    <a href={url} onClick={open} title={url} className="text-accent underline-offset-2 hover:underline">
      {children}
    </a>
  );
}

const components: Components = {
  a: ({ href, children }) => <Link href={href}>{children}</Link>,
  img: ({ alt }) => <span className="text-fg-secondary">[{alt || 'image'}]</span>,
  h1: ({ children }) => <h3 className="mt-3 mb-1 text-heading text-fg">{children}</h3>,
  h2: ({ children }) => <h3 className="mt-3 mb-1 text-heading text-fg">{children}</h3>,
  h3: ({ children }) => <h4 className="mt-3 mb-1 text-label font-semibold text-fg">{children}</h4>,
  h4: ({ children }) => <h4 className="mt-3 mb-1 text-label font-semibold text-fg">{children}</h4>,
  p: ({ children }) => <p className="my-2 first:mt-0 last:mb-0">{children}</p>,
  ul: ({ children }) => <ul className="my-2 list-disc pl-5">{children}</ul>,
  ol: ({ children }) => <ol className="my-2 list-decimal pl-5">{children}</ol>,
  blockquote: ({ children }) => (
    <blockquote className="my-2 border-l-2 border-border-control pl-3 text-fg-secondary">{children}</blockquote>
  ),
  code: ({ children }) => <code className="rounded-sm bg-bg-pill px-1 font-mono text-mono">{children}</code>,
  pre: ({ children }) => (
    <pre className="my-2 overflow-x-auto rounded-md bg-bg-pill p-3 font-mono text-mono [&_code]:bg-transparent [&_code]:p-0">
      {children}
    </pre>
  ),
  hr: () => <hr className="my-3 border-border" />,
};

export function Markdown({ children, className }: { children: string; className?: string }) {
  return (
    <div className={cx('min-w-0 text-body text-fg [overflow-wrap:anywhere]', className)}>
      <ReactMarkdown skipHtml components={components}>
        {children}
      </ReactMarkdown>
    </div>
  );
}
