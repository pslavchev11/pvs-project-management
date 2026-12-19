import type { ButtonHTMLAttributes, MouseEvent, ReactNode, Ref } from 'react';
import { cx } from './cx';
import { Spinner } from './icons';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';
export type ButtonSize = 'md' | 'sm';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** Keeps the width, shows a spinner, sets aria-busy and ignores activation (clicks and form submits). */
  loading?: boolean;
  /** Leading icon. */
  icon?: ReactNode;
  ref?: Ref<HTMLButtonElement>;
}

/**
 * Two ways to switch a button off: `disabled` (skipped by Tab) or `aria-disabled` (stays focusable, so a tooltip or
 * description can say why it is off). Both look the same and neither activates.
 */
export const BUTTON_BASE =
  'relative inline-flex min-w-0 max-w-full shrink-0 select-none items-center justify-center rounded-md text-label ' +
  'transition-colors duration-150 ease-standard disabled:cursor-not-allowed disabled:opacity-50 ' +
  'aria-disabled:cursor-not-allowed aria-disabled:opacity-50 aria-busy:cursor-progress';

/** Hover only on a button that can act: not disabled, not aria-disabled. */
export const BUTTON_VARIANT: Record<ButtonVariant, string> = {
  primary: 'bg-accent text-on-accent hover:enabled:not-aria-disabled:bg-accent-hover',
  secondary: 'border border-border-control bg-bg-control text-fg hover:enabled:not-aria-disabled:bg-bg-control-hover',
  ghost:
    'text-fg-secondary hover:enabled:not-aria-disabled:bg-bg-control-hover hover:enabled:not-aria-disabled:text-fg',
  danger: 'border border-border-control bg-bg-control text-danger hover:enabled:not-aria-disabled:bg-bg-control-hover',
};

export const BUTTON_SIZE: Record<ButtonSize, string> = {
  md: 'h-8 gap-2 px-3',
  sm: 'h-7 gap-1.5 px-2.5',
};

/**
 * The click handler for a button that may be inert (loading or aria-disabled). preventDefault also stops a
 * `type="submit"` button from submitting its form.
 */
export function guardClick(
  inert: boolean,
  onClick: ((e: MouseEvent<HTMLButtonElement>) => void) | undefined,
): (e: MouseEvent<HTMLButtonElement>) => void {
  return (e) => {
    if (inert) {
      e.preventDefault();
      return;
    }
    onClick?.(e);
  };
}

const isTrue = (v: unknown) => v === true || v === 'true';

/** One loud (primary) per region; everything else secondary or ghost. See DESIGN.md → Components → Buttons. */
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
      className={cx(BUTTON_BASE, BUTTON_VARIANT[variant], BUTTON_SIZE[size], className)}
      {...rest}
      onClick={guardClick(loading || isTrue(rest['aria-disabled']), onClick)}
    >
      {loading && <Spinner className="absolute" />}
      <span className={cx('inline-flex min-w-0 items-center gap-[inherit]', loading && 'invisible')}>
        {icon}
        <span className="truncate">{children}</span>
      </span>
    </button>
  );
}
