const DB_NAME = 'chroniclevault_media_v1';
const DB_VERSION = 1;
const STORE_NAME = 'video_blobs';

interface StoredVideoRecord {
  fileHash: string;
  blob: Blob;
  filename: string;
  mimeType: string;
  size: number;
  savedAtMs: number;
}

function openVideoDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'fileHash' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Failed to open local media storage'));
  });
}

export async function saveVideoBlob(
  fileHash: string,
  blob: Blob,
  filename: string,
  mimeType: string,
): Promise<void> {
  const db = await openVideoDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const record: StoredVideoRecord = {
      fileHash,
      blob,
      filename,
      mimeType,
      size: blob.size,
      savedAtMs: Date.now(),
    };
    store.put(record);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error ?? new Error('Failed to save video file to local IndexedDB'));
    };
  });
}

export async function getVideoBlob(fileHash: string): Promise<Blob | null> {
  const db = await openVideoDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const store = tx.objectStore(STORE_NAME);
    const req = store.get(fileHash);
    req.onsuccess = () => {
      db.close();
      const rec = req.result as StoredVideoRecord | undefined;
      resolve(rec?.blob ?? null);
    };
    req.onerror = () => {
      db.close();
      reject(req.error ?? new Error('Failed to read video file from local IndexedDB'));
    };
  });
}

export async function getStoredHashSet(): Promise<Set<string>> {
  const db = await openVideoDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const store = tx.objectStore(STORE_NAME);
    const req = store.getAllKeys();
    req.onsuccess = () => {
      db.close();
      const keys = (req.result as IDBValidKey[]).map((k) => String(k));
      resolve(new Set(keys));
    };
    req.onerror = () => {
      db.close();
      reject(req.error ?? new Error('Failed to enumerate local media keys'));
    };
  });
}

export async function getLocalMediaStats(): Promise<{ count: number; totalBytes: number }> {
  const db = await openVideoDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const store = tx.objectStore(STORE_NAME);
    const req = store.getAll();
    req.onsuccess = () => {
      db.close();
      const records = (req.result as StoredVideoRecord[]) ?? [];
      const totalBytes = records.reduce((acc, r) => acc + (r.size || 0), 0);
      resolve({ count: records.length, totalBytes });
    };
    req.onerror = () => {
      db.close();
      reject(req.error ?? new Error('Failed to compute local media stats'));
    };
  });
}

export async function deleteVideoBlob(fileHash: string): Promise<void> {
  const db = await openVideoDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).delete(fileHash);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error ?? new Error('Failed to delete local video blob'));
    };
  });
}
