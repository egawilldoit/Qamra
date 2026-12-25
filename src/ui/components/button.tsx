import { forwardRef } from 'react'
import type {
  ButtonHTMLAttributes,
  InputHTMLAttributes,
  ReactNode,
  SelectHTMLAttributes,
  TextareaHTMLAttributes,
} from 'react'
import { Check, ChevronDown, LoaderCircle } from 'lucide-react'

function cx(...values: Array<string | false | null | undefined>): string {
  return values.filter(Boolean).join(' ')
}

export type ButtonVariant = 'primary' | 'quiet' | 'danger'
export type ButtonSize = 'sm' | 'md'

export type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant
  size?: ButtonSize
  pending?: boolean
}

const buttonBase =
  'inline-flex min-h-11 items-center justify-center gap-2 rounded-control border font-medium transition-colors duration-[160ms] ease-out active:translate-y-px disabled:pointer-events-none disabled:opacity-55'

const buttonVariant: Record<ButtonVariant, string> = {
  primary: 'border-transparent bg-accent text-accent-ink hover:bg-accent/90',
  quiet: 'border-line bg-transparent text-ink hover:bg-line/35',
  danger: 'border-transparent bg-danger text-ground hover:bg-danger/90',
}

const buttonSize: Record<ButtonSize, string> = {
  sm: 'px-3 text-sm',
  md: 'px-4 text-base',
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  {
    variant = 'primary',
    size = 'md',
    pending = false,
    disabled,
    type = 'button',
    className,
    children,
    ...props
  },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      disabled={disabled || pending}
      aria-busy={pending || undefined}
      className={cx(buttonBase, buttonVariant[variant], buttonSize[size], className)}
      {...props}
    >
      {pending ? (
        <LoaderCircle aria-hidden="true" className="size-4 shrink-0 animate-spin" />
      ) : null}
      {children}
    </button>
  )
})

export type IconButtonVariant = 'quiet' | 'primary' | 'danger'

export type IconButtonProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'aria-label'> & {
  label: string
  variant?: IconButtonVariant
  pending?: boolean
  pressed?: boolean
}

const iconButtonVariant: Record<IconButtonVariant, string> = {
  quiet: 'border-transparent bg-transparent text-ink-soft hover:bg-line/35 hover:text-ink',
  primary: 'border-transparent bg-accent text-accent-ink hover:bg-accent/90',
  danger: 'border-transparent bg-danger text-ground hover:bg-danger/90',
}

export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  {
    label,
    variant = 'quiet',
    pending = false,
    pressed,
    disabled,
    type = 'button',
    className,
    children,
    ...props
  },
  ref,
) {
  const resolvedVariant =
    variant === 'quiet' && pressed
      ? 'border-transparent bg-transparent text-accent hover:bg-line/35'
      : iconButtonVariant[variant]
  return (
    <button
      ref={ref}
      type={type}
      disabled={disabled || pending}
      aria-label={label}
      title={label}
      aria-pressed={pressed}
      aria-busy={pending || undefined}
      className={cx(
        'inline-flex size-11 shrink-0 items-center justify-center rounded-control border transition-colors duration-[160ms] ease-out active:translate-y-px disabled:pointer-events-none disabled:opacity-55',
        resolvedVariant,
        className,
      )}
      {...props}
    >
      {pending ? (
        <LoaderCircle aria-hidden="true" className="size-4 animate-spin" />
      ) : (
        children
      )}
    </button>
  )
})

export type FieldProps = {
  label: string
  htmlFor?: string
  hint?: string
  error?: string
  className?: string
  children: ReactNode
}

export function Field({
  label,
  htmlFor,
  hint,
  error,
  className,
  children,
}: FieldProps) {
  return (
    <div className={cx('space-y-1.5', className)}>
      <label htmlFor={htmlFor} className="block text-sm font-medium text-ink">
        {label}
      </label>
      {children}
      {hint ? <p className="text-xs text-ink-soft">{hint}</p> : null}
      {error ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}
    </div>
  )
}

export type SelectProps = SelectHTMLAttributes<HTMLSelectElement>

export const Select = forwardRef<HTMLSelectElement, SelectProps>(function Select(
  { className, children, ...props },
  ref,
) {
  return (
    <span className="relative inline-flex w-full min-w-0">
      <select
        ref={ref}
        className={cx(
          'min-h-11 w-full appearance-none rounded-control border border-line bg-surface py-2 pl-3 pr-9 text-base text-ink transition-colors duration-[160ms] ease-out hover:border-ink-soft disabled:opacity-55',
          className,
        )}
        {...props}
      >
        {children}
      </select>
      <ChevronDown
        aria-hidden="true"
        className="pointer-events-none absolute right-3 top-1/2 size-4 -translate-y-1/2 text-ink-soft"
      />
    </span>
  )
})

export type TextInputProps = InputHTMLAttributes<HTMLInputElement>

export const TextInput = forwardRef<HTMLInputElement, TextInputProps>(function TextInput(
  { className, ...props },
  ref,
) {
  return (
    <input
      ref={ref}
      className={cx(
        'min-h-11 w-full rounded-control border border-line bg-surface px-3 py-2 text-base text-ink transition-colors duration-[160ms] ease-out placeholder:text-ink-soft hover:border-ink-soft disabled:opacity-55 aria-[invalid=true]:border-danger',
        className,
      )}
      {...props}
    />
  )
})

export type TextAreaProps = TextareaHTMLAttributes<HTMLTextAreaElement>

export const TextArea = forwardRef<HTMLTextAreaElement, TextAreaProps>(function TextArea(
  { className, ...props },
  ref,
) {
  return (
    <textarea
      ref={ref}
      className={cx(
        'min-h-11 w-full resize-y rounded-control border border-line bg-surface px-3 py-2 text-base text-ink transition-colors duration-[160ms] ease-out placeholder:text-ink-soft hover:border-ink-soft disabled:opacity-55',
        className,
      )}
      {...props}
    />
  )
})

export type ChipProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'aria-pressed'> & {
  pressed: boolean
  onPressedChange?: (pressed: boolean) => void
}

export const Chip = forwardRef<HTMLButtonElement, ChipProps>(function Chip(
  {
    pressed,
    onPressedChange,
    onClick,
    type = 'button',
    className,
    children,
    ...props
  },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      aria-pressed={pressed}
      onClick={(event) => {
        onClick?.(event)
        if (!event.defaultPrevented) onPressedChange?.(!pressed)
      }}
      className={cx(
        'inline-flex min-h-11 items-center gap-1.5 rounded-chip border px-3 text-sm font-medium transition-colors duration-[160ms] ease-out active:translate-y-px disabled:pointer-events-none disabled:opacity-55',
        pressed
          ? 'border-accent bg-accent-soft text-ink'
          : 'border-line bg-transparent text-ink-soft hover:bg-surface hover:text-ink',
        className,
      )}
      {...props}
    >
      {pressed ? <Check aria-hidden="true" className="size-3.5 shrink-0" /> : null}
      {children}
    </button>
  )
})
