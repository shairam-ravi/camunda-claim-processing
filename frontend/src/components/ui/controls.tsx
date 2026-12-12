import { cloneElement, isValidElement, useId, useState, type ComponentProps, type ReactElement, type ReactNode } from 'react';

export type ButtonVariant = 'primary' | 'secondary' | 'danger-outline' | 'ghost' | 'link-danger';

/**
 * UI-SPEC 4: a real button in one of five variants. A disabled button with a `disabledReason`
 * shows the reason next to it and links it as the button's description: never a silent disable.
 */
export function Button({ variant = 'primary', small = false, disabledReason, className, children, ...rest }:
  ComponentProps<'button'> & { variant?: ButtonVariant; small?: boolean; disabledReason?: string }) {
  const reasonId = useId();
  const showReason = Boolean(rest.disabled && disabledReason);
  const classes = ['btn', `btn--${variant}`, small ? 'btn--small' : '', className ?? ''].filter(Boolean).join(' ');
  const button = (
    <button type="button" {...rest} className={classes} aria-describedby={showReason ? reasonId : rest['aria-describedby']}>
      {children}
    </button>
  );
  if (!showReason) return button;
  return (
    <span className="btn-with-reason">
      {button}
      <span id={reasonId} className="btn-reason">{disabledReason}</span>
    </span>
  );
}

/** UI-SPEC 1.6, 4: a reference or claim number in the mono font that never wraps, optionally copyable. */
export function MonoId({ value, copy = false }: { value: string; copy?: boolean }) {
  const [copied, setCopied] = useState(false);
  const doCopy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // clipboard not available: nothing to do
    }
  };
  return (
    <span className="mono-id-wrap">
      <span className="mono-id">{value}</span>
      {copy && (
        <button type="button" className="icon-button" onClick={doCopy} aria-label={`${copied ? 'Copied' : 'Copy'} ${value}`}>
          {copied ? <CheckIcon /> : <CopyIcon />}
        </button>
      )}
    </span>
  );
}

/**
 * UI-SPEC 4, 8: a visible label, the control, and optional helper text linked as its description.
 * Wraps one native control (input, select, textarea).
 */
export function Field({ label, helper, children }: { label: ReactNode; helper?: ReactNode; children: ReactElement }) {
  const id = useId();
  const helperId = `${id}-helper`;
  const control = isValidElement(children)
    ? cloneElement(children as ReactElement<Record<string, unknown>>, {
        id,
        'aria-describedby': helper ? helperId : undefined,
      })
    : children;
  return (
    <div className="field">
      <label htmlFor={id} className="field-label">{label}</label>
      {helper && <span id={helperId} className="field-helper">{helper}</span>}
      {control}
    </div>
  );
}

function CopyIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <rect x="9" y="9" width="12" height="12" rx="2" />
      <path d="M5 15V5a2 2 0 0 1 2-2h10" />
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <path d="M20 6 9 17l-5-5" />
    </svg>
  );
}
