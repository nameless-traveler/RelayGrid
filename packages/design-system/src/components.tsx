import * as Label from '@radix-ui/react-label';
import * as VisuallyHiddenPrimitive from '@radix-ui/react-visually-hidden';
import { useId, type ComponentPropsWithRef, type ReactNode } from 'react';

function classNames(...names: Array<string | undefined>): string {
  return names.filter(Boolean).join(' ');
}

/** Does not submit a form unless you pass `type="submit"`. */
export function Button({
  className,
  type = 'button',
  ...props
}: ComponentPropsWithRef<'button'>) {
  return (
    <button
      type={type}
      className={classNames('rg-button', className)}
      {...props}
    />
  );
}

export function Link({
  className,
  children,
  ...props
}: ComponentPropsWithRef<'a'>) {
  return (
    <a className={classNames('rg-link', className)} {...props}>
      {children}
    </a>
  );
}

/** Announced when it appears. Point an input at it with `aria-describedby`. */
export function FormError({ className, ...props }: ComponentPropsWithRef<'p'>) {
  return (
    <p
      role="alert"
      className={classNames('rg-form-error', className)}
      {...props}
    />
  );
}

/** Text that screen readers read and sighted users do not see. */
export const VisuallyHidden = VisuallyHiddenPrimitive.Root;

interface TextFieldProps extends ComponentPropsWithRef<'input'> {
  label: ReactNode;
  /** Shown under the input, linked to it, and marks the input invalid. */
  error?: string | undefined;
}

export function TextField({
  label,
  error,
  id,
  className,
  'aria-describedby': describedBy,
  ...props
}: TextFieldProps) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const errorId = `${inputId}-error`;

  return (
    <div className="rg-field">
      <Label.Root className="rg-label" htmlFor={inputId}>
        {label}
      </Label.Root>
      <input
        id={inputId}
        className={classNames('rg-input', className)}
        aria-invalid={error ? true : undefined}
        aria-describedby={
          classNames(describedBy, error ? errorId : undefined) || undefined
        }
        {...props}
      />
      {error ? <FormError id={errorId}>{error}</FormError> : null}
    </div>
  );
}

interface SelectFieldProps extends ComponentPropsWithRef<'select'> {
  label: ReactNode;
  /** Shown under the select, linked to it, and marks the select invalid. */
  error?: string | undefined;
}

/** A native select, so the keyboard and screen readers work as they always do. Pass `<option>`s as children. */
export function SelectField({
  label,
  error,
  id,
  className,
  children,
  'aria-describedby': describedBy,
  ...props
}: SelectFieldProps) {
  const generatedId = useId();
  const selectId = id ?? generatedId;
  const errorId = `${selectId}-error`;

  return (
    <div className="rg-field">
      <Label.Root className="rg-label" htmlFor={selectId}>
        {label}
      </Label.Root>
      <select
        id={selectId}
        className={classNames('rg-input', className)}
        aria-invalid={error ? true : undefined}
        aria-describedby={
          classNames(describedBy, error ? errorId : undefined) || undefined
        }
        {...props}
      >
        {children}
      </select>
      {error ? <FormError id={errorId}>{error}</FormError> : null}
    </div>
  );
}
