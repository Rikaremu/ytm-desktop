"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  shouldAttachAudioGraph,
  computeBandGains,
  buildRecoveryReloadUrl,
  computeEmeActive,
} = require("../src/shared/eq-core");

test("shouldAttachAudioGraph enforces strict opt-in and never double-attaches", () => {
  assert.equal(shouldAttachAudioGraph({ enabled: false }, false), false);
  assert.equal(shouldAttachAudioGraph(null, false), false);
  assert.equal(shouldAttachAudioGraph({ enabled: true }, false), true);
  assert.equal(shouldAttachAudioGraph({ enabled: true }, true), false);
});

test("computeBandGains zeroes everything when EQ disabled and clamps [-12, 12] when enabled", () => {
  const off = computeBandGains({
    enabled: false,
    preamp: 6,
    bands: [6, 5, 4, 3, 2, 1, -1, -2, -3, -4],
  });
  assert.equal(off.preampDb, 0);
  assert.deepEqual(off.gains, [0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);

  const on = computeBandGains({
    enabled: true,
    preamp: 20,
    bands: [-25, 5, 3.25, "bad", 0, 1, 2, 3, 4, 15],
  });
  assert.equal(on.preampDb, 12);
  assert.deepEqual(on.gains, [-12, 5, 3.3, 0, 0, 1, 2, 3, 4, 12]);
});

test("buildRecoveryReloadUrl constructs exact watch?v=&t= URL or safe fallback", () => {
  assert.equal(
    buildRecoveryReloadUrl("dQw4w9WgXcQ", 83.7),
    "https://music.youtube.com/watch?v=dQw4w9WgXcQ&t=83"
  );
  assert.equal(
    buildRecoveryReloadUrl("dQw4w9WgXcQ", 0),
    "https://music.youtube.com/watch?v=dQw4w9WgXcQ"
  );
  assert.equal(buildRecoveryReloadUrl("bad/id", 42), "https://music.youtube.com");
  assert.equal(buildRecoveryReloadUrl(null, 42), "https://music.youtube.com");
});

test("computeEmeActive preserves encrypted detection even before mediaKeys is populated", () => {
  assert.equal(computeEmeActive({ attached: false, hasMediaKeys: true, sawEncrypted: true }), false);
  assert.equal(computeEmeActive({ attached: true, hasMediaKeys: false, sawEncrypted: false }), false);
  assert.equal(computeEmeActive({ attached: true, hasMediaKeys: false, sawEncrypted: true }), true);
  assert.equal(computeEmeActive({ attached: true, hasMediaKeys: true, sawEncrypted: false }), true);
});
