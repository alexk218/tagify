import { useCallback, useEffect, useRef, useState } from "react";
import { TAG_DATA_UPDATED_EVENT, type TagDataUpdatedDetail } from "@/constants/windowEvents";
import { indexedDBStorage } from "@/services/storage/IndexedDBStorageService";
import { getTagifyDatabaseName } from "@/services/sync/SyncLocalState";
import type { ImportUndoPoint } from "@/types/importPlan.types";

export type LastImport = Pick<ImportUndoPoint, "id" | "createdAt">;

/** The last import while it can still be undone, also after a restart. `ready`: the library has loaded. */
export function useImportUndo(ready: boolean): LastImport | null {
  const [found, setFound] = useState<{ account: string; lastImport: LastImport | null } | null>(null);
  const latestCheck = useRef(0);
  const account = getTagifyDatabaseName();

  const refresh = useCallback(async () => {
    const check = ++latestCheck.current;
    try {
      const lastImport = await indexedDBStorage.getImportUndo();
      if (check === latestCheck.current && account === getTagifyDatabaseName()) setFound({ account, lastImport });
    } catch (error) {
      console.error("Tagify: Couldn't check whether the last import can be undone", error);
    }
  }, [account]);

  useEffect(() => {
    if (!ready) return;
    void refresh();
    // Imports, undos and resets all announce themselves as "import". Other saves can't
    // change what can be undone, and reading it loads every record the import changed.
    const onUpdate = (event: Event) => {
      if ((event as CustomEvent<TagDataUpdatedDetail | undefined>).detail?.type === "import") void refresh();
    };
    window.addEventListener(TAG_DATA_UPDATED_EVENT, onUpdate);
    return () => {
      latestCheck.current++;
      window.removeEventListener(TAG_DATA_UPDATED_EVENT, onUpdate);
    };
  }, [ready, refresh]);

  return ready && found?.account === account ? found.lastImport : null;
}
