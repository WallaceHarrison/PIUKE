import { ReactionId } from '../config/piukeConfig';

export type CustomMediaSlot = 'logo' | ReactionId;

const DB_NAME = 'piuke-custom-media-v1';
const STORE_NAME = 'media_blobs';

function openMediaDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function saveCustomMediaFile(
  slot: CustomMediaSlot,
  file: File
): Promise<string> {
  const db = await openMediaDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(file, slot);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
  return URL.createObjectURL(file);
}

export async function deleteCustomMediaSlot(slot: CustomMediaSlot): Promise<void> {
  const db = await openMediaDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).delete(slot);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

export async function loadAllCustomMediaUrls(): Promise<
  Partial<Record<CustomMediaSlot, string>>
> {
  if (typeof indexedDB === 'undefined') return {};
  try {
    const db = await openMediaDb();
    const result: Partial<Record<CustomMediaSlot, string>> = {};
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.openCursor();
      req.onsuccess = () => {
        const cursor = req.result;
        if (cursor) {
          const key = cursor.key as CustomMediaSlot;
          const val = cursor.value as Blob;
          if (val instanceof Blob) {
            result[key] = URL.createObjectURL(val);
          }
          cursor.continue();
        } else {
          resolve();
        }
      };
      req.onerror = () => reject(req.error);
    });
    db.close();
    return result;
  } catch {
    return {};
  }
}
