export interface BackgroundImage {
  id: string;
  blob: Blob;
  order: number;
  createdAt: number;
}

const DB_NAME = "pomodoro-backgrounds";
const DB_VERSION = 1;
const STORE_NAME = "images";

function ensureIndexedDb(): IDBFactory {
  if (typeof indexedDB === "undefined") {
    throw new Error("IndexedDB is not available in this browser.");
  }

  return indexedDB;
}

function openDb(): Promise<IDBDatabase> {
  const dbFactory = ensureIndexedDb();

  return new Promise((resolve, reject) => {
    const request = dbFactory.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;

      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: "id" });
        store.createIndex("order", "order", { unique: false });
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function listBackgroundImages(): Promise<BackgroundImage[]> {
  const db = await openDb();

  return new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE_NAME, "readonly");
    const store = transaction.objectStore(STORE_NAME);
    const request = store.getAll();

    request.onsuccess = () => {
      const rows = (request.result as BackgroundImage[]).sort((a, b) => {
        if (a.order !== b.order) {
          return a.order - b.order;
        }

        return a.createdAt - b.createdAt;
      });

      resolve(rows);
    };

    request.onerror = () => reject(request.error);
    transaction.oncomplete = () => db.close();
  });
}

export async function addBackgroundImage(blob: Blob, order: number): Promise<void> {
  const db = await openDb();

  await new Promise<void>((resolve, reject) => {
    const transaction = db.transaction(STORE_NAME, "readwrite");
    const store = transaction.objectStore(STORE_NAME);
    const request = store.put({
      id: crypto.randomUUID(),
      blob,
      order,
      createdAt: Date.now(),
    } satisfies BackgroundImage);

    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
    transaction.oncomplete = () => db.close();
  });
}

export async function updateBackgroundImageOrders(
  entries: Array<{ id: string; order: number }>,
): Promise<void> {
  if (entries.length === 0) {
    return;
  }

  const db = await openDb();

  await new Promise<void>((resolve, reject) => {
    const transaction = db.transaction(STORE_NAME, "readwrite");
    const store = transaction.objectStore(STORE_NAME);

    entries.forEach(({ id, order }) => {
      const getRequest = store.get(id);

      getRequest.onsuccess = () => {
        const record = getRequest.result as BackgroundImage | undefined;

        if (!record) {
          return;
        }

        store.put({ ...record, order });
      };
    });

    transaction.oncomplete = () => {
      db.close();
      resolve();
    };
    transaction.onerror = () => reject(transaction.error);
  });
}

export async function deleteBackgroundImage(id: string): Promise<void> {
  const db = await openDb();

  await new Promise<void>((resolve, reject) => {
    const transaction = db.transaction(STORE_NAME, "readwrite");
    const store = transaction.objectStore(STORE_NAME);
    const request = store.delete(id);

    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
    transaction.oncomplete = () => db.close();
  });
}
