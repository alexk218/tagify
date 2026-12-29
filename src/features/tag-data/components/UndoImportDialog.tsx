import React, { useState } from "react";
import type { LastImport } from "../hooks/useImportUndo";
import ImportDialog from "./ImportDialog";
import styles from "./ImportPreviewDialog.module.css";

interface UndoImportDialogProps {
  lastImport: LastImport;
  onUndo: (undoId: string) => Promise<void>;
  onClose: () => void;
}

/** Asks before undoing the last import, which can be long after it was made. */
const UndoImportDialog: React.FC<UndoImportDialogProps> = ({ lastImport, onUndo, onClose }) => {
  const [undoing, setUndoing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const importedAt = new Date(lastImport.createdAt).toLocaleString(undefined, { dateStyle: "long", timeStyle: "short" });

  const close = () => {
    if (!undoing) onClose();
  };

  const undo = async () => {
    setError(null);
    setUndoing(true);
    try {
      await onUndo(lastImport.id);
      onClose();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Tagify couldn't undo the import. Please try again.");
      setUndoing(false);
    }
  };

  return (
    <ImportDialog
      titleId="undo-import-title"
      title="Undo your last import?"
      error={error}
      onClose={close}
      actions={
        <>
          <button type="button" onClick={close} disabled={undoing}>Cancel</button>
          <button type="button" className={styles.primary} onClick={() => void undo()} disabled={undoing}>
            {undoing ? "Undoing…" : "Undo import"}
          </button>
        </>
      }
    >
      <p className={styles.description}>You imported a backup on {importedAt}.</p>
      <p className={styles.description}>
        Undo puts back everything that import changed. Anything you&apos;ve edited since then keeps your edit.
      </p>
    </ImportDialog>
  );
};

export default UndoImportDialog;
