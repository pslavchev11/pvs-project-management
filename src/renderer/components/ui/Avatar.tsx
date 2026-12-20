import { Avatar as A } from 'radix-ui';
import { cx } from './cx';

export interface AvatarProps {
  name: string;
  /** Image URL (GitHub avatars are allowed by the CSP); the initials show until it loads, or if it fails. */
  src?: string;
  size?: 'md' | 'lg';
  className?: string;
}

export const initials = (name: string): string =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toLocaleUpperCase() ?? '')
    .join('');

export function Avatar({ name, src, size = 'md', className }: AvatarProps) {
  return (
    <A.Root
      role="img"
      aria-label={name}
      title={name}
      className={cx(
        'inline-flex shrink-0 select-none items-center justify-center overflow-hidden rounded-full bg-avatar',
        'text-caption font-semibold text-on-avatar',
        size === 'md' ? 'size-6' : 'size-8',
        className,
      )}
    >
      {src && <A.Image src={src} alt="" className="size-full object-cover" />}
      <A.Fallback delayMs={src ? 400 : 0} aria-hidden="true">
        {initials(name)}
      </A.Fallback>
    </A.Root>
  );
}
