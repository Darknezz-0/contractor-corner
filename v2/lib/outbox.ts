// Offline-first capture outbox, backed by IndexedDB (spec decision —
// NOT localStorage). Each capture carries its own client-generated ID,
// so retries are safe: the server dedupes on (workspace_id, client_id)
// and never applies the same capture twice.
//
// Kinds and payload shapes must match lib/actions/sync.ts:
//   customer:    { clientRef, name, phone, email, address, notes }
//   job:         { clientRef, customerId? | customerClientRef, title,
//                  description, address, scheduledDate }
//   voice_note:  { jobId, transcript, memberName }
//   note:        { jobId, transcript, memberName } (same as voice_note)
//   photo:       { jobId, photoKind, caption, dataBase64, mimeType }
//   cost:        { jobId, description, amountCents, kind }
//   status_change:{ jobId, status, baseStatus } — baseStatus is the job's
//                status when the change was queued; the server turns a
//                stale baseStatus / illegal transition into a sync
//                conflict (never a silent overwrite or silent fail).

export type CaptureKind =
  | "voice_note"
  | "photo"
  | "cost"
  | "status_change"
  | "note"
  | "customer"
  | "job";

export interface Capture {
  clientId: string;
  kind: CaptureKind;
  payload: Record<string, unknown>;
  queuedAt: number;
}

const DB_NAME = "contractor-corner-outbox";
const STORE = "captures";
const DB_VERSION = 1;

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("Offline storage isn't available on this device."));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) {
        req.result.createObjectStore(STORE, { keyPath: "clientId" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("Could not open offline storage."));
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("Offline storage write failed."));
    tx.onabort = () => reject(tx.error ?? new Error("Offline storage write failed."));
  });
}

export async function idbListCaptures(): Promise<Capture[]> {
  const db = await openDb();
  try {
    const list = await new Promise<Capture[]>((resolve, reject) => {
      const req = db.transaction(STORE, "readonly").objectStore(STORE).getAll();
      req.onsuccess = () => resolve((req.result as Capture[]) ?? []);
      req.onerror = () => reject(req.error);
    });
    return list.sort((a, b) => a.queuedAt - b.queuedAt);
  } finally {
    db.close();
  }
}

export async function idbAddCapture(capture: Capture): Promise<void> {
  const db = await openDb();
  try {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).put(capture);
    await txDone(tx);
  } finally {
    db.close();
  }
}

export async function idbRemoveCaptures(clientIds: string[]): Promise<void> {
  if (clientIds.length === 0) return;
  const db = await openDb();
  try {
    const tx = db.transaction(STORE, "readwrite");
    const store = tx.objectStore(STORE);
    for (const id of clientIds) store.delete(id);
    await txDone(tx);
  } finally {
    db.close();
  }
}
