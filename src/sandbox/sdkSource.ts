export const SDK_SOURCE = String.raw`(function () {
  "use strict";
  var parentWin = window.parent;
  var post = function (msg) { try { parentWin.postMessage(msg, "*"); } catch (e) {} };

  // Electron may expose Node globals to nested frames even when the frame is sandboxed.
  ["require", "process", "module", "exports", "Buffer", "setImmediate", "__dirname", "__filename"].forEach(function (name) {
    try { Object.defineProperty(window, name, { value: undefined, writable: false, configurable: false }); }
    catch (e) { try { window[name] = undefined; } catch (e2) {} }
  });

  ["localStorage", "sessionStorage"].forEach(function (name) {
    try { void window[name]; } catch (e) {
      var data = {};
      var mem = {
        getItem: function (k) { return Object.prototype.hasOwnProperty.call(data, k) ? data[k] : null; },
        setItem: function (k, v) { data[k] = String(v); },
        removeItem: function (k) { delete data[k]; },
        clear: function () { data = {}; },
        key: function (i) { return Object.keys(data)[i] || null; },
        get length() { return Object.keys(data).length; }
      };
      try { Object.defineProperty(window, name, { value: mem, configurable: true }); } catch (e2) {}
    }
  });

  var origGetContext = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (type, attrs) {
    if (type === "webgl" || type === "webgl2" || type === "experimental-webgl") {
      attrs = Object.assign({}, attrs || {}, { preserveDrawingBuffer: true });
    }
    return origGetContext.call(this, type, attrs);
  };

  var suspended = false, queue = [], nextId = 1, origRaf = window.requestAnimationFrame.bind(window),
      origCaf = window.cancelAnimationFrame.bind(window), idMap = {};
  window.requestAnimationFrame = function (cb) {
    var id = nextId++;
    if (suspended) { queue.push({ id: id, cb: cb }); return id; }
    idMap[id] = origRaf(function (t) { delete idMap[id]; cb(t); });
    return id;
  };
  window.cancelAnimationFrame = function (id) {
    if (idMap[id] !== undefined) { origCaf(idMap[id]); delete idMap[id]; }
    queue = queue.filter(function (q) { return q.id !== id; });
  };
  var listeners = { suspend: [], resume: [] };
  function setSuspended(v) {
    if (suspended === v) return;
    suspended = v;
    (v ? listeners.suspend : listeners.resume).forEach(function (f) { try { f(); } catch (e) {} });
    if (!v) {
      var q = queue; queue = [];
      q.forEach(function (item) { idMap[item.id] = origRaf(function (t) { delete idMap[item.id]; item.cb(t); }); });
    }
  }

  var lastH = 0, pending = false;
  function reportHeight() {
    pending = false;
    var de = document.documentElement, b = document.body;
    var h = Math.max(de ? de.scrollHeight : 0, b ? b.scrollHeight : 0);
    if (h !== lastH) { lastH = h; post({ type: "fastviz:resize", height: h }); }
  }
  function scheduleHeight() { if (!pending) { pending = true; origRaf(reportHeight); } }
  window.addEventListener("load", scheduleHeight);
  if (typeof ResizeObserver !== "undefined") {
    var ro = new ResizeObserver(scheduleHeight);
    var start = function () { ro.observe(document.documentElement); if (document.body) ro.observe(document.body); };
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start); else start();
  }

  function snapshot(reqId) {
    var best = null, area = 0;
    document.querySelectorAll("canvas").forEach(function (c) {
      var a = c.width * c.height; if (a > area) { area = a; best = c; }
    });
    var url = null;
    try { if (best && area > 0) url = best.toDataURL("image/png"); } catch (e) {}
    post({ type: "fastviz:snapshot", id: reqId, url: url });
  }

  var theme = null;
  function applyTheme(t) {
    theme = t;
    var s = document.documentElement.style;
    document.documentElement.setAttribute("data-fastviz-theme", t.mode);
    s.setProperty("--fv-text", t.textColor); s.setProperty("--fv-muted", t.mutedColor);
    s.setProperty("--fv-accent", t.accentColor); s.setProperty("--fv-bg", t.backgroundColor);
    window.dispatchEvent(new CustomEvent("fastviz:theme", { detail: t }));
  }

  window.addEventListener("message", function (ev) {
    if (ev.source !== parentWin) return;
    var d = ev.data;
    if (!d || typeof d.type !== "string") return;
    if (d.type === "fastviz:suspend") setSuspended(true);
    else if (d.type === "fastviz:resume") setSuspended(false);
    else if (d.type === "fastviz:snapshot-request") snapshot(d.id);
    else if (d.type === "fastviz:theme" && d.theme) applyTheme(d.theme);
  });

  window.fastviz = {
    get suspended() { return suspended; },
    get theme() { return theme; },
    onSuspend: function (f) { listeners.suspend.push(f); },
    onResume: function (f) { listeners.resume.push(f); }
  };
  post({ type: "fastviz:ready" });
})();`;
