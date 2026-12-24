import { ConflictError } from "./remote.ts";
import type { Remote } from "./remote.ts";
import type { LogEntry } from "./types.ts";

/* Journal photos, kept out of data.json (which has a 1 MB budget). A note holds only `photo`, an id. The picture is
   one write-once file, /photos/<id>.txt (a data URL), in Dropbox, and one IndexedDB record on each phone.
   Nothing here ever deletes or overwrites a photo. Older notes with the picture inline (`picture`) are left exactly
   as they are and still show. */

export const PHOTO_DIR = "/photos";
export const photoPath = (id: string) => `${PHOTO_DIR}/${id}.txt`;
const okId = (id: unknown): id is string => typeof id === "string" && /^[a-z0-9]{4,40}$/.test(id);
const okData = (s: string) => s.startsWith("data:image/");

export interface PhotoStore {
  get(id: string): Promise<string | null>;
  put(id: string, data: string): Promise<void>;
}

const idsOf = (logs: LogEntry[]) => [...new Set(logs.map((l) => l.photo).filter(okId))];

/** Upload photos Dropbox doesn't have. Run before data.json is written, so a note never points at nothing for long.
    `known` remembers what is already there. Returns how many could not be sent (they are retried next sync). */
export async function pushPhotos(remote: Remote, logs: LogEntry[], store: PhotoStore, known: Set<string>): Promise<number> {
  const todo = idsOf(logs).filter((id) => !known.has(id));
  if (!todo.length) return 0;
  const there = new Set((await remote.list(PHOTO_DIR)).map((e) => e.path.toLowerCase()));
  let failed = 0;
  for (const id of todo) {
    if (!there.has(photoPath(id))) {
      const data = await store.get(id);
      if (!data) continue; // another phone's photo, not uploaded yet
      try {
        await remote.write(photoPath(id), data, null);
      } catch (e) {
        if (!(e instanceof ConflictError)) { failed++; continue; }
      }
    }
    known.add(id);
  }
  return failed;
}

/** Fetch photos this phone doesn't have. Returns how many arrived. */
export async function pullPhotos(remote: Remote, logs: LogEntry[], store: PhotoStore): Promise<number> {
  let got = 0;
  for (const id of idsOf(logs)) {
    if (await store.get(id)) continue;
    const f = await remote.read(photoPath(id));
    if (!f || !okData(f.text)) continue;
    await store.put(id, f.text);
    got++;
  }
  return got;
}

/** Store a new picture and check it reads back. The caller keeps the picture inline when this fails, so it is never lost. */
export async function keepPhoto(store: PhotoStore, id: string, data: string): Promise<boolean> {
  try {
    await store.put(id, data);
    return (await store.get(id)) === data;
  } catch {
    return false;
  }
}

let db: Promise<IDBDatabase> | null = null;
const open = () => (db ??= new Promise<IDBDatabase>((res, rej) => {
  const r = indexedDB.open("garden-photos", 1);
  r.onupgradeneeded = () => r.result.createObjectStore("photos");
  r.onsuccess = () => res(r.result);
  r.onerror = () => rej(r.error);
}).catch((e) => { db = null; throw e; }));

const listeners = new Set<() => void>();
export const onPhotos = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };

export const devicePhotos: PhotoStore = {
  async get(id) {
    const d = await open();
    return new Promise((res, rej) => {
      const r = d.transaction("photos").objectStore("photos").get(id);
      r.onsuccess = () => res((r.result as string | undefined) ?? null);
      r.onerror = () => rej(r.error);
    });
  },
  async put(id, data) {
    const d = await open();
    await new Promise<void>((res, rej) => {
      const t = d.transaction("photos", "readwrite");
      t.objectStore("photos").put(data, id);
      t.oncomplete = () => res();
      t.onerror = t.onabort = () => rej(t.error);
    });
    listeners.forEach((fn) => fn());
  },
};
