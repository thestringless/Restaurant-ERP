'use client';

import React, { useEffect, useId, useRef } from 'react';

export interface ModalDialogProps {
  open: boolean;
  onClose: () => void;
  eyebrow?: string;
  title: string;
  subtitle?: string;
  maxWidthPx?: number;
  children: React.ReactNode;
}

export function ModalDialog({
  open,
  onClose,
  eyebrow,
  title,
  subtitle,
  maxWidthPx = 480,
  children,
}: ModalDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const subtitleId = useId();
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    const handleClose = () => {
      // Reset returnValue so stale button values never leak across openings
      dialog.returnValue = '';
      onCloseRef.current();
    };

    dialog.addEventListener('close', handleClose);

    // Fallback for browsers without native <dialog closedby="any">
    let cleanupOutside: (() => void) | undefined;
    if (!('closedBy' in HTMLDialogElement.prototype)) {
      let pressedOutside = false;
      const isOutside = (e: PointerEvent) => {
        const rect = dialog.getBoundingClientRect();
        return (
          e.clientX < rect.left ||
          e.clientX > rect.right ||
          e.clientY < rect.top ||
          e.clientY > rect.bottom
        );
      };
      const onPointerDown = (e: PointerEvent) => {
        pressedOutside = isOutside(e);
      };
      const onPointerUp = (e: PointerEvent) => {
        if (pressedOutside && isOutside(e) && dialog.open) {
          dialog.close();
        }
        pressedOutside = false;
      };
      dialog.addEventListener('pointerdown', onPointerDown);
      dialog.addEventListener('pointerup', onPointerUp);
      cleanupOutside = () => {
        dialog.removeEventListener('pointerdown', onPointerDown);
        dialog.removeEventListener('pointerup', onPointerUp);
      };
    }

    return () => {
      dialog.removeEventListener('close', handleClose);
      cleanupOutside?.();
    };
  }, []);

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      aria-describedby={subtitle ? subtitleId : undefined}
      className="cc-dialog"
      style={{ width: `min(${maxWidthPx}px, calc(100vw - 32px))` }}
      {...({ closedby: 'any' } as Record<string, unknown>)}
    >
      <div className="cc-dialog-inner">
        <div className="cc-dialog-head">
          <div>
            {eyebrow ? <div className="cc-eyebrow">{eyebrow}</div> : null}
            <h2 id={titleId} className="cc-dialog-title">
              {title}
            </h2>
            {subtitle ? (
              <p id={subtitleId} className="cc-dialog-subtitle">
                {subtitle}
              </p>
            ) : null}
          </div>
          <button
            type="button"
            className="cc-dialog-close"
            aria-label="Close dialog"
            onClick={() => dialogRef.current?.close()}
          >
            <span aria-hidden="true">×</span>
          </button>
        </div>
        <div className="cc-dialog-body">{children}</div>
      </div>
    </dialog>
  );
}
