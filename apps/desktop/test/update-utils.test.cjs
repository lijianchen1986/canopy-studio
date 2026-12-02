"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  normalizeUpdateProgress,
} = require("../update-utils.cjs");

test("normalizes download progress and transfer details", () => {
  assert.deepEqual(
    normalizeUpdateProgress({
      percent: 38.4,
      transferred: 46 * 1024 * 1024,
      total: 122 * 1024 * 1024,
      bytesPerSecond: 3.2 * 1024 * 1024,
    }),
    {
      progress: 38,
      transferredBytes: 48_234_496,
      totalBytes: 127_926_272,
      bytesPerSecond: 3_355_443.2,
      etaSeconds: 24,
    },
  );
});

test("smooths download speed and derives an ETA", () => {
  const progress = normalizeUpdateProgress(
    {
      percent: 50,
      transferred: 500,
      total: 1_000,
      bytesPerSecond: 300,
    },
    100,
  );

  assert.equal(progress.bytesPerSecond, 170);
  assert.equal(progress.etaSeconds, 3);
});

test("clamps invalid progress values without exposing NaN", () => {
  assert.deepEqual(normalizeUpdateProgress({ percent: 140 }), {
    progress: 100,
    transferredBytes: null,
    totalBytes: null,
    bytesPerSecond: null,
    etaSeconds: null,
  });

  const progress = normalizeUpdateProgress({
    percent: "not-a-number",
    transferred: -1,
    total: "unknown",
    bytesPerSecond: -20,
  });
  assert.equal(progress.progress, 0);
  assert.equal(progress.transferredBytes, null);
  assert.equal(progress.totalBytes, null);
  assert.equal(progress.bytesPerSecond, null);
  assert.equal(progress.etaSeconds, null);
});
