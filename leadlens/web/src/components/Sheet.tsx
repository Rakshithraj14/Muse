import { useId, useLayoutEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Icon } from "./Icon";

interface SheetProps {
  title: string;
  description?: ReactNode;
  onClose: () => void;
  /** Room for two columns on a desktop. */
  wide?: boolean;
  children: ReactNode;
}

/** A dialog above the page. The browser keeps the focus inside and closes it on Escape. */
export function Sheet({ title, description, onClose, wide = false, children }: SheetProps) {
  const id = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);

  // Closing before the dialog is removed gives the focus back to the button that opened it.
  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);

  return createPortal(
    <dialog
      ref={dialogRef}
      aria-labelledby={`${id}-title`}
      className={`sheet ${wide ? "sm:max-w-[42rem]" : ""}`}
      onCancel={(event) => {
        if (event.target !== event.currentTarget) return;
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="space-y-5">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 space-y-1 wrap-anywhere">
            <h2 id={`${id}-title`} className="text-[1.375rem] leading-tight">
              {title}
            </h2>
            {description && <p className="text-[0.875rem] text-muted">{description}</p>}
          </div>
          <button type="button" className="icon-btn -mt-1 -mr-1" aria-label="Close" onClick={onClose}>
            <Icon name="x" className="size-4.5" strokeWidth={2.2} />
          </button>
        </div>
        {children}
      </div>
    </dialog>,
    document.body,
  );
}
