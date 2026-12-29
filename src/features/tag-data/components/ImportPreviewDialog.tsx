import React, { useState } from "react";
import type { PreparedImport, ReadyImport } from "../hooks/useTagData";
import { describeImportSummary, importChangesNothing } from "../utils/tagData.importPlan";
import ImportDialog from "./ImportDialog";
import styles from "./ImportPreviewDialog.module.css";

interface ImportPreviewDialogProps {
  prepared: PreparedImport;
  onConfirm: (prepared: ReadyImport) => Promise<{ undoId: string }>;
  onUndo: (undoId: string) => Promise<void>;
  onClose: () => void;
}

type Stage =
  | { name: "review" }
  | { name: "importing" }
  | { name: "done"; undoId: string }
  | { name: "undoing"; undoId: string };

/** Shows what importing a backup file would change and saves it only once the person confirms. */
const ImportPreviewDialog: React.FC<ImportPreviewDialogProps> = ({ prepared, onConfirm, onUndo, onClose }) => {
  const [stage, setStage] = useState<Stage>({ name: "review" });
  const [error, setError] = useState<string | null>(null);
  const busy = stage.name === "importing" || stage.name === "undoing";

  const close = () => {
    if (!busy) onClose();
  };

  const confirm = async (ready: ReadyImport) => {
    setError(null);
    setStage({ name: "importing" });
    try {
      const { undoId } = await onConfirm(ready);
      setStage({ name: "done", undoId });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Tagify couldn't import this file. Nothing was changed.");
      setStage({ name: "review" });
    }
  };

  const undo = async (undoId: string) => {
    setError(null);
    setStage({ name: "undoing", undoId });
    try {
      await onUndo(undoId);
      onClose();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Tagify couldn't undo the import. Please try again.");
      setStage({ name: "done", undoId });
    }
  };

  let title: string;
  let body: React.ReactNode;
  let actions: React.ReactNode;

  if (prepared.kind === "rejected") {
    title = "This file can't be imported";
    body = (
      <>
        <p className={styles.description}>Nothing in your library was changed. Tagify found these problems in the file:</p>
        <ul className={styles.list}>
          {prepared.problems.map((problem) => <li key={problem}>{problem}</li>)}
        </ul>
      </>
    );
    actions = <button type="button" className={styles.primary} onClick={close}>Close</button>;
  } else if (stage.name === "done" || stage.name === "undoing") {
    const { undoId } = stage;
    title = "Backup imported";
    body = (
      <p className={styles.description}>
        Changed your mind? Undo puts back everything the import changed. Anything you edit after the import keeps your edit.
      </p>
    );
    actions = (
      <>
        <button type="button" onClick={() => void undo(undoId)} disabled={busy}>
          {stage.name === "undoing" ? "Undoing…" : "Undo import"}
        </button>
        <button type="button" className={styles.primary} onClick={close} disabled={busy}>Done</button>
      </>
    );
  } else if (importChangesNothing(prepared.plan)) {
    title = "Nothing to import";
    body = <p className={styles.description}>This backup matches your library, so importing it wouldn't change anything.</p>;
    actions = <button type="button" className={styles.primary} onClick={close}>Close</button>;
  } else {
    const { summary } = prepared.plan;
    title = "Import this backup?";
    body = (
      <>
        <p className={styles.description}>Importing this file makes these changes to your library:</p>
        <ul className={styles.list}>
          {describeImportSummary(summary).map((line) => <li key={line}>{line}</li>)}
        </ul>
        {prepared.notes.map((note) => <p key={note} className={styles.note}>{note}</p>)}
        {summary.strongWarning ? (
          <p className={styles.warning}>
            This import removes a lot from your library. Check the changes above before you continue.
          </p>
        ) : null}
        <p className={styles.note}>
          Tagify saves a copy of your current library to Downloads first, and you can undo the import afterwards.
        </p>
      </>
    );
    actions = (
      <>
        <button type="button" onClick={close} disabled={busy}>Cancel</button>
        <button
          type="button"
          className={summary.strongWarning ? styles.danger : styles.primary}
          onClick={() => void confirm(prepared)}
          disabled={busy}
        >
          {stage.name === "importing" ? "Importing…" : summary.strongWarning ? "Import anyway" : "Import"}
        </button>
      </>
    );
  }

  return (
    <ImportDialog titleId="import-preview-title" title={title} error={error} actions={actions} onClose={close}>
      {body}
    </ImportDialog>
  );
};

export default ImportPreviewDialog;
