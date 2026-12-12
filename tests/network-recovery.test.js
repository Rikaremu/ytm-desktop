"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const { createNetworkRecovery, isNetworkErrorCode } = require("../src/main/network-recovery");

function makeRecovery({ online, startAt = 0 } = {}) {
  const env = {
    online: online ?? true,
    t: startAt,
    reloads: [],
    tickFn: null,
    reconnects: 0,
  };
  env.rec = createNetworkRecovery({
    isOnline: () => env.online,
    reload: (url) => env.reloads.push(url),
    now: () => env.t,
    setIntervalFn: (fn) => {
      env.tickFn = fn;
      return 1;
    },
    clearIntervalFn: () => {},
  });
  env.rec.onReconnect(() => {
    env.reconnects += 1;
  });
  env.rec.start();
  env.tick = () => env.tickFn();
  return env;
}

test("isNetworkErrorCode matches connectivity failures but not aborts, cert errors, or bad URLs", () => {
  for (const code of [-7, -21, -101, -102, -105, -106, -109, -118, -137]) {
    assert.equal(isNetworkErrorCode(code), true, `expected ${code} to be a network error`);
  }
  for (const code of [0, -3, -200, -202, -300]) {
    assert.equal(isNetworkErrorCode(code), false, `expected ${code} to be ignored`);
  }
});

test("reloads the failed URL once connectivity returns, and only once", () => {
  const env = makeRecovery({ online: false });
  env.rec.markLoadStart();
  env.rec.markFailed("https://music.youtube.com/watch?v=abc12345678");

  env.tick();
  assert.equal(env.reloads.length, 0, "must not reload while still offline");

  env.online = true;
  env.t = 10_000;
  env.tick();
  assert.deepEqual(env.reloads, ["https://music.youtube.com/watch?v=abc12345678"]);

  env.t = 20_000;
  env.tick();
  assert.equal(env.reloads.length, 1, "must not keep reloading after the request was made");
});

test("a page that finished loading while offline (stale cached shell) is reloaded when online", () => {
  const env = makeRecovery({ online: false });
  env.rec.markLoadStart();
  env.rec.markLoaded();

  env.online = true;
  env.t = 10_000;
  env.tick();
  assert.equal(env.reloads.length, 1);
});

test("a successful online load clears any pending reload", () => {
  const env = makeRecovery({ online: true });
  env.rec.markLoadStart();
  env.rec.markFailed("https://music.youtube.com/");
  env.rec.markLoadStart();
  env.rec.markLoaded();

  env.t = 60_000;
  env.tick();
  assert.equal(env.reloads.length, 0);
});

test("did-finish-load after a failed navigation does not cancel the retry", () => {
  const env = makeRecovery({ online: true });
  env.rec.markLoadStart();
  env.rec.markFailed("https://music.youtube.com/");
  env.rec.markLoaded(); // Chromium can still report finish for the error page

  env.t = 10_000;
  env.tick();
  assert.equal(env.reloads.length, 1);
});

test("repeated failures back off (5s, 10s, ...) instead of hammering the network", () => {
  const env = makeRecovery({ online: true, startAt: 0 });
  env.rec.markLoadStart();
  env.rec.markFailed("https://music.youtube.com/");

  env.t = 4_999;
  env.tick();
  assert.equal(env.reloads.length, 0);
  env.t = 5_000;
  env.tick();
  assert.equal(env.reloads.length, 1);

  env.rec.markLoadStart();
  env.rec.markFailed("https://music.youtube.com/");
  env.t = 10_000; // only 5s after the second failure, needs 10s
  env.tick();
  assert.equal(env.reloads.length, 1);
  env.t = 15_000;
  env.tick();
  assert.equal(env.reloads.length, 2);
});

test("onReconnect fires exactly once when the machine goes from offline to online", () => {
  const env = makeRecovery({ online: false });
  env.tick();
  assert.equal(env.reconnects, 0);

  env.online = true;
  env.tick();
  assert.equal(env.reconnects, 1);
  env.tick();
  assert.equal(env.reconnects, 1);
});
