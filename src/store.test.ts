import test from "node:test";
import assert from "node:assert/strict";
import { emptyData } from "./seed.ts";
import { load } from "./store.ts";

test("a deleted starter step stays deleted after its delete marker expires", () => {
  const data = emptyData();
  data.steps = data.steps.slice(1);
  Object.assign(globalThis, { window: { localStorage: { getItem: () => JSON.stringify(data) } } });
  assert.deepEqual(load().steps.map((s) => s.id), data.steps.map((s) => s.id));
});
