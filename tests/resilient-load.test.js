import test from "node:test";
import assert from "node:assert/strict";
import {
  isTransientLoadError,
  mapWithConcurrency,
  retryTransientRequest,
} from "../src/lib/resilient-load.js";

test("retries a transient service failure and returns the successful result", async () => {
  let calls = 0;
  const result = await retryTransientRequest(async () => {
    calls += 1;
    if (calls < 3) {
      const error = new Error("temporary unavailable");
      error.status = 503;
      throw error;
    }
    return "ready";
  }, { delays: [0, 0] });

  assert.equal(result, "ready");
  assert.equal(calls, 3);
});

test("does not retry permission or other permanent client errors", async () => {
  let calls = 0;
  const operation = async () => {
    calls += 1;
    const error = new Error("forbidden");
    error.status = 403;
    throw error;
  };

  await assert.rejects(retryTransientRequest(operation, { delays: [0, 0, 0] }), /forbidden/);
  assert.equal(calls, 1);
  assert.equal(isTransientLoadError({ status: 401 }), false);
  assert.equal(isTransientLoadError({ status: 404 }), false);
  assert.equal(isTransientLoadError({ status: 429 }), true);
  assert.equal(isTransientLoadError({ status: 503 }), true);
});

test("limits parallel requests so a workspace does not flood the database pool", async () => {
  let active = 0;
  let maximumActive = 0;

  const results = await mapWithConcurrency(
    Array.from({ length: 11 }, (_, index) => index),
    async (value) => {
      active += 1;
      maximumActive = Math.max(maximumActive, active);
      await new Promise(resolve => setTimeout(resolve, 2));
      active -= 1;
      return value * 2;
    },
    3,
  );

  assert.deepEqual(results, Array.from({ length: 11 }, (_, index) => index * 2));
  assert.equal(maximumActive, 3);
});

test("preserves result ordering when jobs complete at different speeds", async () => {
  const results = await mapWithConcurrency([80, 5, 30], async (delay) => {
    await new Promise(resolve => setTimeout(resolve, delay));
    return delay;
  }, 3);

  assert.deepEqual(results, [80, 5, 30]);
});
