// Run: npm test
import assert from "node:assert/strict";
import { test } from "node:test";
import { nextUsable, padRect, placeTip, TourLock, visible } from "./tour-layout.ts";

const win = { width: 400, height: 800 };

test("padRect grows the hole and clamps it to the window", () => {
  assert.deepEqual(padRect({ x: 20, y: 100, w: 100, h: 50 }, 8, win), { x: 12, y: 92, w: 116, h: 66 });
  assert.deepEqual(padRect({ x: 2, y: 2, w: 100, h: 50 }, 8, win), { x: 0, y: 0, w: 110, h: 60 });
  assert.deepEqual(padRect({ x: 300, y: 760, w: 100, h: 40 }, 8, win), { x: 292, y: 752, w: 108, h: 48 });
});

test("visible rejects empty and off-screen targets", () => {
  assert.equal(visible({ x: 10, y: 10, w: 50, h: 50 }, win), true);
  assert.equal(visible({ x: 10, y: 10, w: 0, h: 50 }, win), false);
  assert.equal(visible({ x: 10, y: 900, w: 50, h: 50 }, win), false);
  assert.equal(visible({ x: -80, y: 10, w: 50, h: 50 }, win), false);
  assert.equal(visible({ x: -20, y: 10, w: 50, h: 50 }, win), true);
});

test("placeTip: below when it fits, above when it does not, bottom when neither", () => {
  assert.deepEqual(placeTip({ x: 0, y: 100, w: 100, h: 60 }, win), { side: "below", top: 172 });
  assert.deepEqual(placeTip({ x: 0, y: 700, w: 100, h: 60 }, win), { side: "above", bottom: 112 });
  assert.deepEqual(placeTip({ x: 0, y: 100, w: 400, h: 560 }, win), { side: "bottom", bottom: 16 });
});

test("nextUsable skips steps whose target is missing", () => {
  const ok = new Set([0, 2]);
  assert.equal(nextUsable(0, 3, (i) => ok.has(i)), 0);
  assert.equal(nextUsable(1, 3, (i) => ok.has(i)), 2);
  assert.equal(nextUsable(3, 3, (i) => ok.has(i)), -1);
  assert.equal(nextUsable(0, 0, () => true), -1);
});

test("TourLock lets one tour at a time hold the screen", () => {
  const lock = new TourLock();
  const a = {};
  const b = {};
  assert.equal(lock.take(a), true);
  assert.equal(lock.take(a), true); // already the owner: moving to its next step
  assert.equal(lock.take(b), false);
  lock.release(b); // a stranger cannot release it
  assert.equal(lock.take(b), false);
  lock.release(a);
  assert.equal(lock.take(b), true);
});
