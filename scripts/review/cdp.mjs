/**
 * Shared Headless Chrome + Chrome DevTools Protocol helpers for FastViz S0 review harnesses.
 * Zero external dependencies — relies on Node 24 built-in WebSocket and local Chrome/Chromium.
 */
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
].filter(Boolean);

export function findChromeBinary() {
  for (const candidate of CHROME_CANDIDATES) {
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

export function formatScreenshotName({ scene, theme, width, dpr, backend, state }) {
  const safe = (v) => String(v).replace(/[^a-zA-Z0-9._-]+/g, "-");
  return `${safe(scene)}-${safe(theme)}-w${safe(width)}-dpr${safe(dpr)}-${safe(backend)}-${safe(state)}.png`;
}

export function launchHeadlessChrome(chromePath, {
  windowWidth = 1050,
  windowHeight = 900,
  dpr = 1,
  enableWebGL = false,
} = {}) {
  const userDataDir = mkdtempSync(path.join(os.tmpdir(), "fastviz-review-chrome-"));
  const args = [
    "--headless=new",
    "--no-sandbox",
    "--disable-dev-shm-usage",
    "--disable-extensions",
    "--mute-audio",
    "--remote-debugging-port=0",
    `--user-data-dir=${userDataDir}`,
    `--window-size=${windowWidth},${windowHeight}`,
    `--force-device-scale-factor=${dpr}`,
  ];
  if (enableWebGL) {
    args.push(
      "--enable-webgl",
      "--ignore-gpu-blocklist",
      "--use-gl=angle",
      "--use-angle=swiftshader",
      "--enable-unsafe-swiftshader",
    );
  } else {
    args.push("--disable-gpu");
  }
  args.push("about:blank");

  return new Promise((resolve, reject) => {
    const proc = spawn(chromePath, args, { stdio: ["ignore", "pipe", "pipe"] });
    let stderrBuf = "";
    let resolved = false;

    const cleanupUserData = () => {
      try {
        rmSync(userDataDir, { recursive: true, force: true });
      } catch {
        // ignore cleanup failure
      }
    };

    const timer = setTimeout(() => {
      if (!resolved) {
        proc.kill("SIGKILL");
        cleanupUserData();
        reject(new Error(`Timed out waiting for Chrome DevTools URL.\nStderr:\n${stderrBuf}`));
      }
    }, 15_000);

    proc.stderr.on("data", (chunk) => {
      stderrBuf += chunk.toString("utf8");
      const match = /DevTools listening on (ws:\/\/[^\s]+)/.exec(stderrBuf);
      if (match && !resolved) {
        resolved = true;
        clearTimeout(timer);
        const wsUrl = new URL(match[1]);
        resolve({
          proc,
          debugPort: Number(wsUrl.port),
          userDataDir,
          async close() {
            try {
              proc.kill("SIGTERM");
            } catch {
              // ignore
            }
            await new Promise((r) => {
              const t = setTimeout(() => {
                try {
                  proc.kill("SIGKILL");
                } catch {
                  // ignore
                }
                r();
              }, 2000);
              proc.once("exit", () => {
                clearTimeout(t);
                r();
              });
            });
            cleanupUserData();
          },
        });
      }
    });

    proc.on("exit", (code) => {
      if (!resolved) {
        clearTimeout(timer);
        cleanupUserData();
        reject(new Error(`Chrome exited prematurely with code ${code}.\nStderr:\n${stderrBuf}`));
      }
    });
  });
}

export class CdpClient {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.nextId = 1;
    this.pending = new Map();
    this.eventWaiters = [];
    this.eventListeners = new Map();
    this.ws = null;
  }

  on(method, listener) {
    let list = this.eventListeners.get(method);
    if (!list) {
      list = [];
      this.eventListeners.set(method, list);
    }
    list.push(listener);
  }

  async connect() {
    await new Promise((resolve, reject) => {
      const ws = new WebSocket(this.wsUrl);
      this.ws = ws;
      ws.addEventListener("open", () => resolve());
      ws.addEventListener("error", (err) => reject(err));
      ws.addEventListener("message", (ev) => {
        const msg = JSON.parse(String(ev.data));
        if (typeof msg.id === "number") {
          const entry = this.pending.get(msg.id);
          if (entry) {
            this.pending.delete(msg.id);
            if (msg.error) entry.reject(new Error(`CDP ${entry.method}: ${msg.error.message}`));
            else entry.resolve(msg.result);
          }
        } else if (typeof msg.method === "string") {
          const listeners = this.eventListeners.get(msg.method);
          if (listeners) {
            for (const fn of listeners) fn(msg.params);
          }
          for (let i = this.eventWaiters.length - 1; i >= 0; i -= 1) {
            const waiter = this.eventWaiters[i];
            if (waiter.method === msg.method) {
              this.eventWaiters.splice(i, 1);
              waiter.resolve(msg.params);
            }
          }
        }
      });
    });
  }

  send(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { method, resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  waitForEvent(method, timeoutMs = 15_000) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error(`Timed out waiting for CDP event ${method}`));
      }, timeoutMs);
      this.eventWaiters.push({
        method,
        resolve: (params) => {
          clearTimeout(timer);
          resolve(params);
        },
      });
    });
  }

  close() {
    try {
      this.ws?.close();
    } catch {
      // ignore
    }
  }
}

export async function getPageWsUrl(debugPort) {
  const res = await fetch(`http://127.0.0.1:${debugPort}/json/list`);
  const targets = await res.json();
  const page = targets.find((t) => t.type === "page" && t.webSocketDebuggerUrl);
  if (!page) throw new Error("No inspectable Chrome page target found.");
  return page.webSocketDebuggerUrl;
}
