import assert from "node:assert/strict";
import { test } from "node:test";
import { emptyData } from "../seed.ts";
import { keepPhoto, photoPath, pullPhotos, pushPhotos } from "./journalPhotos.ts";
import type { PhotoStore } from "./journalPhotos.ts";
import { ConflictError, parseData, syncGarden } from "./remote.ts";
import type { Remote } from "./remote.ts";
import type { GardenData, LogEntry } from "./types.ts";

const PIC = "data:image/jpeg;base64," + "A".repeat(40_000);
const note = (id: string, extra: Partial<LogEntry> = {}): LogEntry => ({ id, date: "2026-12-01", kind: "note", plantId: "", text: id, qty: 0, unit: "", updated: 1, ...extra });
const data = (...logs: LogEntry[]): GardenData => ({ ...emptyData(), items: [], steps: [], logs });
const phone = (): PhotoStore & { m: Map<string, string> } => {
  const m = new Map<string, string>();
  return { m, async get(id) { return m.get(id) ?? null; }, async put(id, d) { m.set(id, d); } };
};
const dropbox = () => {
  const files = new Map<string, { text: string; rev: number }>();
  const box = { files, down: false, writes: 0, removed: 0 };
  const remote: Remote = {
    async read(p) { const f = files.get(p); return f ? { text: f.text, rev: String(f.rev) } : null; },
    async write(p, text, rev) {
      if (box.down && p.startsWith("/photos")) throw new Error("offline");
      const f = files.get(p);
      if ((rev === null && f) || (rev !== null && String(f?.rev) !== rev)) throw new ConflictError();
      files.set(p, { text, rev: (f?.rev ?? 0) + 1 }); box.writes++;
      return { rev: String((f?.rev ?? 0) + 1) };
    },
    async list(d) { return [...files.keys()].filter((p) => p.startsWith(d + "/")).map((path) => ({ path, modified: "", size: 0 })); },
    async remove(p) { box.removed++; files.delete(p); },
  };
  return { box, remote };
};

test("a photo reaches the other phone as its own file and data.json stays small", async () => {
  const { box, remote } = dropbox(), a = phone(), b = phone();
  assert.ok(await keepPhoto(a, "pic1", PIC));
  const d = data(note("n1", { photo: "pic1" }));
  assert.equal(await pushPhotos(remote, d.logs, a, new Set()), 0);
  await syncGarden(remote, d);
  assert.ok(box.files.get("/data.json")!.text.length < 2_000);
  const other = await syncGarden(remote, data());
  assert.equal(await pullPhotos(remote, other.data.logs, b), 1);
  assert.equal(b.m.get("pic1"), PIC);
});

test("old notes with the picture inline load, sync and stay untouched", async () => {
  const { box, remote } = dropbox();
  const old = data(note("old", { picture: PIC }));
  box.files.set("/data.json", { text: JSON.stringify(old), rev: 1 });
  assert.equal(parseData(box.files.get("/data.json")!.text).logs[0].picture, PIC);
  const s = phone(), r = await syncGarden(remote, data(note("new", { photo: "pic1" })));
  assert.equal(r.data.logs.find((l) => l.id === "old")!.picture, PIC);
  assert.equal(parseData(box.files.get("/data.json")!.text).logs.find((l) => l.id === "old")!.picture, PIC);
  assert.equal(await pushPhotos(remote, [note("old", { picture: PIC })], s, new Set()), 0);
});

test("a failed upload is retried, and a photo is never overwritten or removed", async () => {
  const { box, remote } = dropbox(), a = phone(), known = new Set<string>();
  await keepPhoto(a, "pic1", PIC);
  const logs = [note("n1", { photo: "pic1" })];
  box.down = true;
  assert.equal(await pushPhotos(remote, logs, a, known), 1);
  box.down = false;
  assert.equal(await pushPhotos(remote, logs, a, known), 0);
  const w = box.writes;
  await a.put("pic1", "data:image/jpeg;base64,changed");
  await pushPhotos(remote, logs, a, new Set());
  assert.equal(box.writes, w);
  assert.equal(box.files.get(photoPath("pic1"))!.text, PIC);
  assert.equal(box.removed, 0);
});

test("a photo not uploaded yet is not marked as sent; bad ids and non-images are ignored", async () => {
  const { box, remote } = dropbox(), b = phone(), known = new Set<string>();
  await pushPhotos(remote, [note("n1", { photo: "pic1" })], b, known);
  assert.equal(known.size, 0);
  box.files.set("/photos/evil.txt", { text: "<script>", rev: 1 });
  assert.equal(await pullPhotos(remote, [note("x", { photo: "evil" }), note("y", { photo: "../data" })], b), 0);
});

test("a store that cannot keep the photo says so, so the note keeps it inline", async () => {
  const broken: PhotoStore = { async get() { return null; }, async put() { throw new Error("quota"); } };
  assert.equal(await keepPhoto(broken, "pic1", PIC), false);
});
