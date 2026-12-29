// Deterministic interruptions. Every save that has reached disk (an IndexedDB write transaction that
// finished, or a localStorage change) counts as one boundary, numbered from when the drill arms it.

/** Runs before any page script. The page calls /__drill/… synchronously, so nothing runs after a stop. */
export function installFaults() {
  const state = { armed: false, stopAt: null, failAt: null, stopInside: null, log: [], attempts: 0 };
  Object.assign(window, { __drill: state });
  const boundary = (label) => {
    if (!state.armed) return;
    state.log.push(label);
    // `stopAt` is the number of the save to stop after, or part of its name.
    if (typeof state.stopAt === "string" ? label.includes(state.stopAt) : state.stopAt === state.log.length) stop(label);
  };
  const stop = (label) => {
    // The drill never answers this request: the page is stuck exactly here until it is closed.
    const request = new XMLHttpRequest();
    open.call(request, "POST", `/__drill/stopped?label=${encodeURIComponent(label)}`, false);
    request.send();
  };
  const open = XMLHttpRequest.prototype.open;
  /** `failAt` makes the numbered attempt to save fail as a full disk does. */
  const full = () => state.armed && ++state.attempts === state.failAt;
  const quota = () => new DOMException("The drill's disk is full.", "QuotaExceededError");

  const transaction = IDBDatabase.prototype.transaction;
  IDBDatabase.prototype.transaction = function (stores, mode, options) {
    const tx = transaction.call(this, stores, mode, options);
    if (mode !== "readwrite") return tx;
    const label = `database: ${[...tx.objectStoreNames].join(", ")}`;
    // Registered first, so it runs before Tagify learns that the save finished.
    tx.addEventListener("complete", () => boundary(label));
    // `stopInside` stops halfway through the named save: after `writes` records, before it can finish.
    if (state.armed && state.stopInside && label.includes(state.stopInside.save)) tx.__writes = state.stopInside.writes;
    if (full()) { tx.__full = true; state.failed = label; }
    return tx;
  };
  for (const method of ["put", "add"]) {
    const original = IDBObjectStore.prototype[method];
    IDBObjectStore.prototype[method] = function (...args) {
      if (this.transaction.__full) {
        // A real full disk accepts the request and then aborts the transaction with this error.
        const tx = this.transaction;
        Object.defineProperty(tx, "error", { configurable: true, get: quota });
        const request = original.apply(this, args);
        queueMicrotask(() => { try { tx.abort(); } catch { /* already aborted */ } });
        return request;
      }
      const request = original.apply(this, args);
      if (this.transaction.__writes && --this.transaction.__writes === 0) stop("halfway through the import");
      return request;
    };
  }
  const setItem = Storage.prototype.setItem;
  Storage.prototype.setItem = function (key, value) {
    if (this !== localStorage) return setItem.call(this, key, value);
    if (full()) { state.failed = `setting: ${key}`; throw quota(); }
    setItem.call(this, key, value);
    boundary(`setting: ${key}`);
  };
  const removeItem = Storage.prototype.removeItem;
  Storage.prototype.removeItem = function (key) {
    const present = this === localStorage && this.getItem(key) !== null;
    removeItem.call(this, key);
    if (present) boundary(`setting removed: ${key}`);
  };
}
