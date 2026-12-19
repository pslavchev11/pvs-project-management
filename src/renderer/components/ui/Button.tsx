import type { ButtonHTMLAttributes, ReactNode, Ref } from 'react';
import { cx } from './cx';
import { Spinner } from './icons';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';
export type ButtonSize = 'md' | 'sm';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** Keeps the width, shows a spinner, sets aria-busy and ignores clicks. */
  loading?: boolean;
  /** Leading icon. */
  icon?: ReactNode;
  ref?: Ref<HTMLButtonElement>;
}

export const BUTTON_BASE =
  'relative inline-flex min-w-0 max-w-full shrink-0 select-none items-center justify-center rounded-md text-label ' +
  'transition-colors duration-150 ease-standard disabled:cursor-not-allowed disabled:opacity-50 aria-busy:cursor-progress';

export const BUTTON_VARIANT: Record<ButtonVariant, string> = {
  primary: 'bg-accent text-on-accent hover:enabled:bg-accent-hover',
  secondary: 'border border-border-control bg-bg-control text-fg hover:enabled:bg-bg-control-hover',
  ghost: 'text-fg-secondary hover:enabled:bg-bg-control-hover hover:enabled:text-fg',
  danger: 'border border-border-control bg-bg-control text-danger hover:enabled:bg-bg-control-hover',
};

export const BUTTON_SIZE: Record<ButtonSize, string> = {
  md: 'h-8 gap-2 px-3',
  sm: 'h-7 gap-1.5 px-2.5',
};

/** One loud (primary) per view; everything else secondary or ghost. See DESIGN.md → Components → Buttons. */
export function Button({
  variant = 'secondary',
  size = 'md',
  loading = false,
  icon,
  type = 'button',
  className,
  children,
  onClick,
  ...rest
}: ButtonProps) {
  return (
    <button
      type={type}
      aria-busy={loading || undefined}
      onClick={loading ? undefined : onClick}
      className={cx(BUTTON_BASE, BUTTON_VARIANT[variant], BUTTON_SIZE[size], className)}
      {...rest}
    >
      {loading && <Spinner className="absolute" />}
      <span className={cx('inline-flex min-w-0 items-center gap-[inherit]', loading && 'invisible')}>
        {icon}
        <span className="truncate">{children}</span>
      </span>
    </button>
  );
}
