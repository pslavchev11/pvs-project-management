import type { ButtonHTMLAttributes, ReactNode, Ref } from 'react';
import { BUTTON_BASE, BUTTON_VARIANT, guardClick } from './Button';
import { cx } from './cx';
import { Spinner } from './icons';
import { Tooltip } from './Tooltip';

export interface IconButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'aria-label'> {
  /** Accessible name, also shown as the tooltip. */
  label: string;
  children: ReactNode;
  variant?: 'ghost' | 'secondary';
  size?: 'md' | 'sm';
  loading?: boolean;
  /** Off when a parent supplies its own trigger behaviour (Dialog.Close, Toast.Close). */
  tooltip?: boolean;
  ref?: Ref<HTMLButtonElement>;
}

export function IconButton({
  label,
  children,
  variant = 'ghost',
  size = 'md',
  loading = false,
  tooltip = true,
  type = 'button',
  className,
  onClick,
  ...rest
}: IconButtonProps) {
  const button = (
    <button
      type={type}
      aria-label={label}
      aria-busy={loading || undefined}
      className={cx(BUTTON_BASE, BUTTON_VARIANT[variant], size === 'md' ? 'size-8' : 'size-7', className)}
      {...rest}
      onClick={guardClick(loading || rest['aria-disabled'] === true || rest['aria-disabled'] === 'true', onClick)}
    >
      {loading ? <Spinner /> : children}
    </button>
  );
  return tooltip ? <Tooltip content={label}>{button}</Tooltip> : button;
}
