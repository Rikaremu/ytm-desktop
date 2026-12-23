"use strict";

const http = require("node:http");
const {
  DEFAULT_COMPANION_PORT,
  clampCompanionPort,
  serializeNowPlaying,
  buildOverlayHtml,
} = require("../shared/companion-api-core");

function createCompanionApiServer({ onStatus } = {}) {
  let server = null;
  let activePort = DEFAULT_COMPANION_PORT;
  let running = false;
  let lastError = null;
  let latestState = null;
  let latestStateAt = Date.now();
  const overlayHtml = buildOverlayHtml();

  function getStatus() {
    return {
      running,
      port: activePort,
      apiUrl: `http://127.0.0.1:${activePort}/api/now-playing`,
      overlayUrl: `http://127.0.0.1:${activePort}/overlay`,
      error: lastError,
    };
  }

  function emit() {
    if (typeof onStatus === "function") onStatus(getStatus());
  }

  function handleRequest(req, res) {
    if (!req || req.method !== "GET") {
      res.writeHead(405, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Method Not Allowed");
      return;
    }
    const urlPath = (req.url || "/").split("?")[0];
    if (urlPath === "/api/now-playing") {
      const payload = serializeNowPlaying(latestState, latestStateAt, Date.now());
      res.writeHead(200, {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
        "Access-Control-Allow-Origin": "*",
      });
      res.end(JSON.stringify(payload));
      return;
    }
    if (urlPath === "/overlay" || urlPath === "/") {
      res.writeHead(200, {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
      });
      res.end(overlayHtml);
      return;
    }
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Not Found");
  }

  function stop() {
    return new Promise((resolve) => {
      if (!server) {
        running = false;
        emit();
        resolve();
        return;
      }
      const s = server;
      server = null;
      running = false;
      try {
        s.close(() => {
          emit();
          resolve();
        });
      } catch (_) {
        emit();
        resolve();
      }
    });
  }

  function start(port = DEFAULT_COMPANION_PORT) {
    const targetPort = clampCompanionPort(port);
    return stop().then(
      () =>
        new Promise((resolve) => {
          lastError = null;
          activePort = targetPort;
          const s = http.createServer(handleRequest);
          s.once("error", (err) => {
            server = null;
            running = false;
            lastError =
              err && err.code === "EADDRINUSE"
                ? `Port ${targetPort} is already in use`
                : (err && err.message) || "Failed to start local server";
            emit();
            resolve(getStatus());
          });
          // Strictly loopback-only so the companion server is never exposed to LAN
          s.listen(targetPort, "127.0.0.1", () => {
            server = s;
            const addr = s.address();
            if (addr && typeof addr.port === "number") activePort = addr.port;
            running = true;
            lastError = null;
            emit();
            resolve(getStatus());
          });
        })
    );
  }

  async function applyConfig(cfg) {
    const enabled = Boolean(cfg && cfg.enabled);
    const targetPort = clampCompanionPort(cfg && cfg.port);
    if (!enabled) {
      lastError = null;
      await stop();
      return getStatus();
    }
    if (running && activePort === targetPort) return getStatus();
    return start(targetPort);
  }

  function updateState(state) {
    latestState = state && state.type === "STATE" ? state : null;
    latestStateAt =
      latestState && Number.isFinite(latestState.timestamp) ? latestState.timestamp : Date.now();
  }

  return {
    start,
    stop,
    applyConfig,
    updateState,
    getStatus,
  };
}

module.exports = { createCompanionApiServer };
