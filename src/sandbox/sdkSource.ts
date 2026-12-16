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

  var boot = null;
  try {
    var rawBoot = window.__FASTVIZ_BOOTSTRAP__;
    try { delete window.__FASTVIZ_BOOTSTRAP__; } catch (e) {}
    if (typeof rawBoot === "string" && rawBoot.length > 0) {
      boot = JSON.parse(rawBoot);
    }
  } catch (e) {
    boot = null;
  }

  var props = (boot && boot.props && typeof boot.props === "object" && !Array.isArray(boot.props))
    ? boot.props
    : {};

  var params = {};
  var paramsInitialized = false;
  function cloneParams() {
    var out = {};
    Object.keys(params).forEach(function (k) {
      out[k] = params[k];
    });
    return out;
  }
  function writeParams(source) {
    if (!source || typeof source !== "object" || Array.isArray(source)) return false;
    var next = {};
    Object.keys(source).forEach(function (k) {
      if (k === "__proto__" || k === "constructor" || k === "prototype") return;
      var v = source[k];
      if (typeof v === "number" || typeof v === "boolean") {
        next[k] = v;
      }
    });
    params = next;
    return true;
  }
  if (boot && boot.params && typeof boot.params === "object" && !Array.isArray(boot.params)) {
    if (writeParams(boot.params) && Object.keys(params).length > 0) {
      paramsInitialized = true;
    }
  }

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
  var listeners = { suspend: [], resume: [], theme: [], params: [], visibility: [] };
  function setSuspended(v) {
    if (suspended === v) return;
    suspended = v;
    (v ? listeners.suspend : listeners.resume).forEach(function (f) { try { f(); } catch (e) {} });
    listeners.visibility.forEach(function (f) { try { f(!v); } catch (e) {} });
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

  var activeStyle = (boot && typeof boot.style === "string")
    ? boot.style
    : (boot && boot.palette && typeof boot.palette.style === "string" ? boot.palette.style : "fresh");
  var theme = null;
  var palette = (boot && boot.palette && typeof boot.palette === "object") ? boot.palette : null;

  function applyPaletteVars(p) {
    if (!p || typeof p !== "object") return;
    palette = p;
    if (typeof p.style === "string") activeStyle = p.style;
    var de = document.documentElement;
    if (!de) return;
    if (activeStyle) de.setAttribute("data-fastviz-style", activeStyle);
    var s = de.style;
    if (typeof p.accent === "string") { s.setProperty("--fv-accent", p.accent); s.setProperty("--accent", p.accent); }
    if (typeof p.surface === "string") s.setProperty("--fv-surface", p.surface);
    if (typeof p.panel === "string") s.setProperty("--fv-panel", p.panel);
    if (typeof p.border === "string") s.setProperty("--fv-border", p.border);
    if (typeof p.c1 === "string") s.setProperty("--fv-c1", p.c1);
    if (typeof p.c2 === "string") s.setProperty("--fv-c2", p.c2);
    if (typeof p.c3 === "string") s.setProperty("--fv-c3", p.c3);
    if (typeof p.c4 === "string") s.setProperty("--fv-c4", p.c4);
    if (typeof p.c5 === "string") s.setProperty("--fv-c5", p.c5);
    if (typeof p.c6 === "string") s.setProperty("--fv-c6", p.c6);
  }

  function applyTheme(t, p, silent) {
    theme = t;
    if (p && typeof p === "object") {
      palette = p;
      if (typeof p.style === "string") activeStyle = p.style;
    }
    var de = document.documentElement;
    if (de) {
      de.setAttribute("data-fastviz-theme", t.mode);
      de.setAttribute("data-theme", t.mode);
      if (palette && typeof palette.style === "string") {
        de.setAttribute("data-fastviz-style", palette.style);
      } else if (activeStyle) {
        de.setAttribute("data-fastviz-style", activeStyle);
      }
      var s = de.style;
      s.setProperty("--fv-bg", t.backgroundColor);
      s.setProperty("--bg", t.backgroundColor);
      s.setProperty("--fv-text", t.textColor);
      s.setProperty("--fg", t.textColor);
      s.setProperty("--fv-muted", t.mutedColor);
      s.setProperty("--muted", t.mutedColor);
      s.setProperty("--fv-grid", t.gridColor);
      s.setProperty("--grid", t.gridColor);
      var accent = (palette && palette.accent) || t.accentColor;
      s.setProperty("--fv-accent", accent);
      s.setProperty("--accent", accent);
      s.setProperty("--fv-font", t.fontFamily);
      s.setProperty("--font", t.fontFamily);
      if (palette) applyPaletteVars(palette);
    }
    if (!silent) {
      listeners.theme.forEach(function (f) { try { f(t); } catch (e) {} });
      window.dispatchEvent(new CustomEvent("fastviz:theme", { detail: t }));
    }
  }

  function applyParams(nextParams) {
    if (!writeParams(nextParams)) return;
    paramsInitialized = true;
    listeners.params.forEach(function (f) { try { f(cloneParams()); } catch (e) {} });
  }

  if (boot && boot.theme) {
    applyTheme(boot.theme, palette, true);
  } else if (palette) {
    applyPaletteVars(palette);
  } else if (activeStyle && document.documentElement) {
    document.documentElement.setAttribute("data-fastviz-style", activeStyle);
  }

  window.addEventListener("message", function (ev) {
    if (ev.source !== parentWin) return;
    var d = ev.data;
    if (!d || typeof d.type !== "string") return;
    if (d.type === "fastviz:suspend") setSuspended(true);
    else if (d.type === "fastviz:resume") setSuspended(false);
    else if (d.type === "fastviz:snapshot-request") snapshot(d.id);
    else if (d.type === "fastviz:theme" && d.theme) applyTheme(d.theme, d.palette || null, false);
    else if (d.type === "fastviz:params" && d.params) applyParams(d.params);
  });

  window.fastviz = {
    get props() { return props; },
    get params() { return cloneParams(); },
    get style() { return activeStyle; },
    get theme() { return theme; },
    get suspended() { return suspended; },
    onParams: function (f) {
      if (typeof f !== "function") return;
      listeners.params.push(f);
      if (paramsInitialized) { try { f(cloneParams()); } catch (e) {} }
    },
    onTheme: function (f) {
      if (typeof f !== "function") return;
      listeners.theme.push(f);
      if (theme) { try { f(theme); } catch (e) {} }
    },
    onVisibility: function (f) {
      if (typeof f !== "function") return;
      listeners.visibility.push(f);
    },
    setHeight: function (px) {
      if (typeof px === "number" && Number.isFinite(px)) {
        post({ type: "fastviz:resize", height: px });
      }
    },
    onSuspend: function (f) { if (typeof f === "function") listeners.suspend.push(f); },
    onResume: function (f) { if (typeof f === "function") listeners.resume.push(f); }
  };
  post({ type: "fastviz:ready" });
})();`;
