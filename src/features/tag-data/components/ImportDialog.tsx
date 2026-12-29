import React, { useCallback, useRef } from "react";
import { Portal } from "@/components/ui";
import styles from "./ImportPreviewDialog.module.css";

interface ImportDialogProps {
  /** Unique on the page: names the dialog for screen readers. */
  titleId: string;
  title: string;
  error: string | null;
  actions: React.ReactNode;
  children: React.ReactNode;
  /** Escape or a click outside. */
  onClose: () => void;
}

/** The box that importing a backup and undoing an import share. */
const ImportDialog: React.FC<ImportDialogProps> = ({ titleId, title, error, actions, children, onClose }) => {
  const dialogRef = useRef<HTMLDivElement | null>(null);

  const attachDialog = useCallback((element: HTMLDivElement | null) => {
    dialogRef.current = element;
    element?.focus();
  }, []);

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    // Keep Spotify and Tagify shortcuts from reacting while the dialog is open.
    event.stopPropagation();
    if (event.key === "Escape") {
      onClose();
      return;
    }
    if (event.key !== "Tab") return;
    const controls = Array.from(dialogRef.current?.querySelectorAll<HTMLElement>("button:not([disabled])") ?? []);
    const first = controls[0];
    const last = controls[controls.length - 1];
    if (event.shiftKey && (document.activeElement === first || document.activeElement === dialogRef.current)) {
      event.preventDefault();
      last?.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first?.focus();
    }
  };

  return (
    <Portal>
      <div className={styles.overlay} onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
        <div
          className={styles.dialog}
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          tabIndex={-1}
          ref={attachDialog}
          onKeyDown={handleKeyDown}
        >
          <h2 id={titleId} className={styles.title}>{title}</h2>
          {children}
          {error ? <p className={styles.error} role="alert">{error}</p> : null}
          <div className={styles.actions}>{actions}</div>
        </div>
      </div>
    </Portal>
  );
};

export default ImportDialog;
