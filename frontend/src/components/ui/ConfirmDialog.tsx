import { useEffect, useId, useRef, type ReactNode } from 'react';
import { Button } from './controls';

/**
 * UI-SPEC 4, 8: confirmation for Reject request, Cancel request and Reassign. The title states the
 * consequence and the confirm button repeats the verb. A modal: focus moves in, Tab stays inside,
 * Escape or "Go back" cancels, and focus returns to whatever opened it.
 */
export function ConfirmDialog({ open, title, confirmLabel, cancelLabel = 'Go back', danger = true, busy = false,
  onConfirm, onCancel, children }: {
  open: boolean;
  title: string;
  confirmLabel: string;
  cancelLabel?: string;
  danger?: boolean;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  children?: ReactNode;
}) {
  const titleId = useId();
  const bodyId = useId();
  const box = useRef<HTMLDivElement>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);
  const onCancelRef = useRef(onCancel);
  onCancelRef.current = onCancel;

  useEffect(() => {
    if (!open) return;
    const opener = document.activeElement as HTMLElement | null;
    cancelButton.current?.focus(); // the safe choice gets focus first
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onCancelRef.current();
      } else if (e.key === 'Tab' && box.current) {
        const focusable = [...box.current.querySelectorAll<HTMLElement>('button:not(:disabled), [href], input, select, textarea')];
        if (focusable.length === 0) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        const active = document.activeElement;
        if (e.shiftKey && (active === first || !box.current.contains(active))) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && (active === last || !box.current.contains(active))) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      opener?.focus();
    };
  }, [open]);

  if (!open) return null;
  return (
    <div className="dialog-backdrop">
      <div ref={box} className="dialog" role="dialog" aria-modal="true" aria-labelledby={titleId}
        aria-describedby={children ? bodyId : undefined}>
        <h2 id={titleId} className="dialog-title">{title}</h2>
        {children && <div id={bodyId} className="dialog-body">{children}</div>}
        <div className="dialog-actions">
          <Button ref={cancelButton} variant="secondary" onClick={onCancel} disabled={busy}>{cancelLabel}</Button>
          <Button variant={danger ? 'danger-outline' : 'primary'} onClick={onConfirm} disabled={busy}>{confirmLabel}</Button>
        </div>
      </div>
    </div>
  );
}
