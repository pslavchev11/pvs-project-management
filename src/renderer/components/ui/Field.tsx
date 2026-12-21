import { Checkbox as C, Select } from 'radix-ui';
import type { InputHTMLAttributes, ReactNode, Ref, TextareaHTMLAttributes } from 'react';
import { cx } from './cx';
import { CheckIcon, ChevronDownIcon } from './icons';

/** The edge and fill every text control shares: bg-control with a border-control edge (3 : 1 on the dialog). */
const CONTROL =
  'block w-full rounded-md border border-border-control bg-bg-control px-3 text-body text-fg placeholder:text-fg-muted ' +
  'transition-colors duration-150 ease-standard disabled:cursor-not-allowed disabled:opacity-50 ' +
  'aria-invalid:border-danger';

export interface FieldProps {
  label: ReactNode;
  /** The control's id, for the label. */
  htmlFor: string;
  hint?: ReactNode;
  hintId?: string;
  children: ReactNode;
  className?: string;
}

/** A label above its control, and an optional hint below (wraps; never pushes the control). */
export function Field({ label, htmlFor, hint, hintId, children, className }: FieldProps) {
  return (
    <div className={cx('flex min-w-0 flex-col gap-1.5', className)}>
      <label htmlFor={htmlFor} className="text-label text-fg">
        {label}
      </label>
      {children}
      {hint && (
        <p id={hintId} className="text-caption text-fg-muted">
          {hint}
        </p>
      )}
    </div>
  );
}

export function TextInput({
  className,
  ref,
  ...rest
}: InputHTMLAttributes<HTMLInputElement> & { ref?: Ref<HTMLInputElement> }) {
  return <input ref={ref} type="text" className={cx(CONTROL, 'h-8', className)} {...rest} />;
}

export function TextArea({
  className,
  ref,
  ...rest
}: TextareaHTMLAttributes<HTMLTextAreaElement> & { ref?: Ref<HTMLTextAreaElement> }) {
  return <textarea ref={ref} className={cx(CONTROL, 'resize-y py-2', className)} {...rest} />;
}

export interface SelectOption<T extends string> {
  value: T;
  label: string;
}

/** A form select (Radix): label it with Field. Shows the chosen value; the listbox opens below. */
export function SelectInput<T extends string>({
  id,
  value,
  onValueChange,
  options,
  disabled,
  placeholder,
  className,
  'aria-describedby': describedBy,
}: {
  id: string;
  value: T | '';
  onValueChange(value: T): void;
  options: readonly SelectOption<T>[];
  disabled?: boolean;
  placeholder?: string;
  className?: string;
  'aria-describedby'?: string | undefined;
}) {
  return (
    <Select.Root
      {...(value === '' ? {} : { value })}
      onValueChange={(v) => onValueChange(v as T)}
      {...(disabled === undefined ? {} : { disabled })}
    >
      <Select.Trigger
        id={id}
        aria-describedby={describedBy}
        className={cx(CONTROL, 'flex h-8 items-center justify-between gap-2 text-left', className)}
      >
        <span className="min-w-0 truncate">
          <Select.Value placeholder={placeholder} />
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
                className="relative flex h-8 cursor-default select-none items-center rounded-sm pr-3 pl-8 text-label text-fg outline-none data-highlighted:bg-bg-control-hover"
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

export function Checkbox({
  id,
  checked,
  onCheckedChange,
  label,
  disabled,
}: {
  id: string;
  checked: boolean;
  onCheckedChange(checked: boolean): void;
  label: ReactNode;
  disabled?: boolean;
}) {
  return (
    <div className="flex items-center gap-2">
      <C.Root
        id={id}
        checked={checked}
        onCheckedChange={(c) => onCheckedChange(c === true)}
        {...(disabled === undefined ? {} : { disabled })}
        className="inline-flex size-4 shrink-0 items-center justify-center rounded-sm border border-border-control bg-bg-control text-on-accent data-[state=checked]:border-accent data-[state=checked]:bg-accent disabled:opacity-50"
      >
        <C.Indicator>
          <CheckIcon size="sm" className="size-3.5" />
        </C.Indicator>
      </C.Root>
      <label htmlFor={id} className="text-body text-fg">
        {label}
      </label>
    </div>
  );
}
