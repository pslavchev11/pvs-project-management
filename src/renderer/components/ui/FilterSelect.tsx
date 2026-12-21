import { Select } from 'radix-ui';
import { cx } from './cx';
import { CheckIcon, ChevronDownIcon } from './icons';

export interface FilterOption<T extends string> {
  value: T;
  label: string;
}

export interface FilterSelectProps<T extends string> {
  /** What is filtered ("System"); shown before the value and part of the accessible name. */
  label: string;
  value: T;
  onValueChange(value: T): void;
  options: readonly FilterOption<T>[];
  disabled?: boolean;
  className?: string;
}

/** A secondary button showing "Label: value" that opens a listbox. The value truncates; the label never wraps. */
export function FilterSelect<T extends string>({
  label,
  value,
  onValueChange,
  options,
  disabled,
  className,
}: FilterSelectProps<T>) {
  return (
    <Select.Root value={value} onValueChange={(v) => onValueChange(v as T)} disabled={disabled}>
      <Select.Trigger
        // A combobox does not take its name from its content: say both the label and the current value.
        aria-label={`${label}: ${options.find((o) => o.value === value)?.label ?? value}`}
        className={cx(
          'inline-flex h-8 min-w-0 max-w-64 items-center gap-1.5 rounded-md border border-border-control bg-bg-control px-3',
          'text-label transition-colors duration-150 ease-standard hover:enabled:bg-bg-control-hover',
          'disabled:cursor-not-allowed disabled:opacity-50',
          className,
        )}
      >
        <span className="shrink-0 whitespace-nowrap text-fg-secondary">{label}:</span>
        <span className="min-w-0 truncate text-fg">
          <Select.Value />
        </span>
        <Select.Icon className="text-fg-muted">
          <ChevronDownIcon size="sm" />
        </Select.Icon>
      </Select.Trigger>
      <Select.Portal>
        <Select.Content
          position="popper"
          sideOffset={4}
          collisionPadding={8}
          className="z-50 max-h-80 min-w-(--radix-select-trigger-width) animate-fade-in overflow-hidden rounded-lg border border-border bg-bg-raised p-1 shadow-overlay"
        >
          <Select.Viewport>
            {options.map((o) => (
              <Select.Item
                key={o.value}
                value={o.value}
                className={cx(
                  'relative flex h-8 cursor-default select-none items-center rounded-sm pr-3 pl-8 text-label text-fg outline-none',
                  'data-highlighted:bg-bg-control-hover data-disabled:opacity-50',
                )}
              >
                <Select.ItemIndicator className="absolute left-2 text-accent">
                  <CheckIcon size="sm" />
                </Select.ItemIndicator>
                <Select.ItemText>{o.label}</Select.ItemText>
              </Select.Item>
            ))}
          </Select.Viewport>
        </Select.Content>
      </Select.Portal>
    </Select.Root>
  );
}
