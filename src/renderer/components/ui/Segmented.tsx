import { ToggleGroup } from 'radix-ui';
import type { ReactNode } from 'react';
import { cx } from './cx';

export interface SegmentedOption<T extends string> {
  value: T;
  label: ReactNode;
  disabled?: boolean;
  /** For a terse label (an abbreviation): what it means. */
  title?: string;
  lang?: string;
}

export interface SegmentedProps<T extends string> {
  /** Accessible name of the group. */
  label: string;
  value: T;
  onValueChange(value: T): void;
  options: readonly SegmentedOption<T>[];
  disabled?: boolean;
  size?: 'md' | 'sm';
  className?: string;
}

/** One choice out of a few, always one selected. Arrow keys move between segments (Radix roving focus). */
export function Segmented<T extends string>({
  label,
  value,
  onValueChange,
  options,
  disabled,
  size = 'md',
  className,
}: SegmentedProps<T>) {
  return (
    <ToggleGroup.Root
      type="single"
      aria-label={label}
      value={value}
      // Radix sends '' when the selected item is pressed again; a segmented control never empties.
      onValueChange={(next) => next && onValueChange(next as T)}
      disabled={disabled}
      className={cx(
        'inline-flex min-w-0 max-w-full items-stretch gap-0.5 rounded-md border border-border-control bg-bg-control p-0.5',
        size === 'md' ? 'h-8' : 'h-7',
        disabled && 'opacity-50',
        className,
      )}
    >
      {options.map((o) => (
        <ToggleGroup.Item
          key={o.value}
          value={o.value}
          disabled={o.disabled}
          title={o.title}
          lang={o.lang}
          className={cx(
            'inline-flex min-w-0 items-center justify-center rounded-sm px-2.5 text-label text-fg-secondary',
            'transition-colors duration-150 ease-standard hover:enabled:bg-bg-control-hover hover:enabled:text-fg',
            'data-[state=on]:bg-bg-nav-active data-[state=on]:text-fg-nav-active',
            'focus-visible:outline-offset-0 disabled:cursor-not-allowed',
          )}
        >
          <span className="truncate">{o.label}</span>
        </ToggleGroup.Item>
      ))}
    </ToggleGroup.Root>
  );
}
