/*!
 * docs-input.js — runtime-calibrated input primitives for Google Docs (Kix).
 * Classic script, zero dependencies. Safe to use as:
 *   - a Chrome MV3 content script (isolated world)
 *   - a DevTools-console injection on https://docs.google.com/document/...
 *   - a Node module (require('./docs-input.js').HTInput) for syntax checks only
 *
 * Exposes window.HTInput and module.exports.HTInput.
 * API: findEditor, focusEditor, calibrate, typeChar, typeText, backspace,
 *      enter, pressKey, readText, waitForText, snapshotInfo
 */
var HTInput = (function () {
  'use strict';

  var VERSION = '1.0.0';

  /* ================================================================== *
   * Utilities
   * ================================================================== */

  function sleep(ms) {
    return new Promise(function (resolve) { setTimeout(resolve, ms); });
  }

  // Sync delay for the synchronous APIs (backspace/pressKey); short only.
  function sleepSync(ms) {
    var end = Date.now() + ms;
    while (Date.now() < end) { /* spin: sync API cannot yield */ }
  }

  function shallow(o) {
    var out = {};
    if (o) {
      for (var k in o) {
        if (Object.prototype.hasOwnProperty.call(o, k)) out[k] = o[k];
      }
    }
    return out;
  }

  function winOf(el) {
    if (el && el.ownerDocument && el.ownerDocument.defaultView) return el.ownerDocument.defaultView;
    if (typeof window !== 'undefined') return window;
    return null;
  }

  function fire(el, ev) {
    if (!el || !ev || typeof el.dispatchEvent !== 'function') return false;
    try { el.dispatchEvent(ev); return true; } catch (e) { return false; }
  }

  /* ================================================================== *
   * Editor discovery — the real text sink is an off-screen <textarea>
   * inside a same-origin iframe (depth up to 2).
   * ================================================================== */

  var FIELD_SELECTORS = ['textarea', '.docs-textarea', '[role="textbox"]', 'body textarea'];

  function isField(el) {
    if (!el || el.nodeType !== 1) return false;
    var tag = el.tagName;
    if (tag === 'TEXTAREA' || tag === 'INPUT') return true;
    if (el.isContentEditable === true) return true;
    if (el.getAttribute && el.getAttribute('contenteditable') === 'true') return true;
    return false;
  }

  function findTextareaIn(doc) {
    if (!doc || typeof doc.querySelector !== 'function') return null;
    for (var i = 0; i < FIELD_SELECTORS.length; i++) {
      var el = null;
      try { el = doc.querySelector(FIELD_SELECTORS[i]); } catch (e) { el = null; }
      if (el && isField(el)) return el;
    }
    return null;
  }

  function walkDoc(doc, depth, frameEl) {
    var el = findTextareaIn(doc);
    if (el) return { frame: frameEl || null, doc: doc, textarea: el, isTop: !frameEl };
    if (depth >= 2) return null;
    var kids = [];
    try { kids = Array.prototype.slice.call(doc.querySelectorAll('iframe')); } catch (e) { kids = []; }
    for (var i = 0; i < kids.length; i++) {
      var cd = null;
      try { cd = kids[i].contentDocument; } catch (e) { cd = null; } // cross-origin throws
      if (!cd) continue;
      var hit = walkDoc(cd, depth + 1, frameEl || kids[i]);
      if (hit) return hit;
    }
    return null;
  }

  function findEditor() {
    if (typeof document === 'undefined' || !document) return null;
    var frames = [];
    try { frames = Array.prototype.slice.call(document.querySelectorAll('iframe')); } catch (e) { frames = []; }
    // Prefer an iframe hit over the top-document hit.
    for (var i = 0; i < frames.length; i++) {
      var cd = null;
      try { cd = frames[i].contentDocument; } catch (e) { cd = null; }
      if (!cd) continue;
      var hit = walkDoc(cd, 1, frames[i]);
      if (hit) { hit.isTop = false; return hit; }
    }
    var el = findTextareaIn(document);
    if (el) return { frame: null, doc: document, textarea: el, isTop: true };
    return null;
  }

  function currentTarget() {
    var ed = null;
    try { ed = findEditor(); } catch (e) { ed = null; }
    if (ed && ed.textarea) return ed.textarea;
    if (typeof document !== 'undefined' && document.activeElement) return document.activeElement;
    return null;
  }

  /* ================================================================== *
   * Focus — place the caret with synthetic mouse events, then focus.
   * ================================================================== */

  function rectCenter(el) {
    try {
      var r = el.getBoundingClientRect();
      if (r && (r.width > 0 || r.height > 0)) {
        return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
      }
    } catch (e) { /* ignore */ }
    return null;
  }

  function focusEditor() {
    if (typeof document === 'undefined' || !document) return false;
    var ed = findEditor();
    if (!ed) return false;

    var doc = document;
    var appview = null;
    try { appview = doc.querySelector('.kix-appview-editor'); } catch (e) { appview = null; }
    if (!appview && ed.doc && ed.doc !== doc) {
      try { appview = ed.doc.querySelector('.kix-appview-editor'); } catch (e) { appview = null; }
    }
    var pt = appview ? rectCenter(appview) : null;
    if (!pt && ed.frame) pt = rectCenter(ed.frame);
    if (!pt) {
      var vw = (typeof window !== 'undefined' && window.innerWidth) || 1024;
      var vh = (typeof window !== 'undefined' && window.innerHeight) || 768;
      pt = { x: Math.round(vw / 2), y: Math.round(vh / 2) };
    }

    var clickTarget = null;
    try { clickTarget = doc.elementFromPoint(pt.x, pt.y); } catch (e) { clickTarget = null; }
    if (!clickTarget) clickTarget = appview || ed.frame || doc.body || doc.documentElement;

    var w = winOf(clickTarget);
    var types = ['mousedown', 'mouseup', 'click'];
    for (var i = 0; i < types.length; i++) {
      var ev = null;
      try {
        ev = new w.MouseEvent(types[i], {
          bubbles: true, cancelable: true, composed: true, detail: 1,
          button: 0, buttons: types[i] === 'mousedown' ? 1 : 0,
          clientX: pt.x, clientY: pt.y, screenX: pt.x, screenY: pt.y, view: w
        });
      } catch (e) { ev = null; }
      fire(clickTarget, ev);
    }

    var focused = false;
    try { ed.textarea.focus(); focused = true; } catch (e) { focused = false; }
    return focused;
  }

  /* ================================================================== *
   * Event builders (constructed with the target's own window ctor so
   * events are recognized inside the iframe document).
   * ================================================================== */

  function inputEvent(target, type, init) {
    var w = winOf(target);
    var o = shallow(init);
    o.bubbles = o.bubbles !== false;
    o.cancelable = !!o.cancelable;
    o.composed = true;
    try { return new w.InputEvent(type, o); }
    catch (e) { try { return new InputEvent(type, o); } catch (e2) { return null; } }
  }

  function keyEvent(target, type, init) {
    var w = winOf(target);
    var o = shallow(init);
    o.bubbles = true;
    o.cancelable = true;
    o.composed = true;
    if (w) o.view = w;
    try { return new w.KeyboardEvent(type, o); }
    catch (e) { try { return new KeyboardEvent(type, o); } catch (e2) { return null; } }
  }

  function compositionEvent(target, type, init) {
    var w = winOf(target);
    var o = shallow(init);
    o.bubbles = true;
    o.cancelable = true;
    o.composed = true;
    try { return new w.CompositionEvent(type, o); }
    catch (e) { try { return new CompositionEvent(type, o); } catch (e2) { return null; } }
  }

  var KEYCODES = {
    Backspace: 8, Tab: 9, Enter: 13, Shift: 16, Control: 17, Alt: 18,
    Escape: 27, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40,
    Delete: 46, Home: 36, End: 35
  };

  // keyCode/code for characters that S3/S4 key-event strategies must carry.
  var CHAR_KEYCODES = {
    ' ': 32, '!': 49, '"': 51, '#': 51, '$': 52, '%': 53, '&': 55, "'": 222,
    '(': 57, ')': 48, '*': 56, '+': 187, ',': 188, '-': 189, '.': 190, '/': 191,
    ':': 186, ';': 186, '<': 188, '=': 187, '>': 190, '?': 191, '@': 50,
    '[': 219, '\\': 220, ']': 221, '^': 54, '_': 189, '`': 192,
    '{': 219, '|': 220, '}': 221, '~': 192
  };

  function keyInit(key) {
    var out = { key: key };
    var known = KEYCODES[key];
    if (known) {
      out.code = key; out.keyCode = known; out.which = known;
    } else if (/^[a-zA-Z]$/.test(key)) {
      out.code = 'Key' + key.toUpperCase();
      out.keyCode = key.toUpperCase().charCodeAt(0);
      out.which = out.keyCode;
    } else if (/^[0-9]$/.test(key)) {
      out.code = 'Digit' + key;
      out.keyCode = key.charCodeAt(0);
      out.which = out.keyCode;
    } else {
      out.code = ''; out.keyCode = 0; out.which = 0;
    }
    return out;
  }

  function charKeyInit(ch) {
    var up = ch && ch.toUpperCase ? ch.toUpperCase() : '';
    var code = up ? up.charCodeAt(0) : 0;
    var out = {
      key: ch,
      code: /^[a-zA-Z]$/.test(ch) ? 'Key' + up : '',
      keyCode: code,
      which: code
    };
    // Punctuation/space need real keycodes for key-event strategies (S3/S4).
    if (CHAR_KEYCODES[ch] != null) {
      out.keyCode = CHAR_KEYCODES[ch];
      out.which = CHAR_KEYCODES[ch];
      out.code = ch === ' ' ? 'Space' : '';
    }
    return out;
  }

  /* ================================================================== *
   * Input strategies. Each run(target, ch) dispatches for ONE character
   * and returns true if any event was dispatched.
   *   S1 execCommand('insertText')  — legacy edit command mutating the field
   *   S2 beforeinput + input        — modern input-event contract
   *   S3 keydown+keypress+input     — legacy keyboard pipeline + input nudge
   *   S4 keydown + keyup only       — pure key handling, no input event
   *   S5 input only                 — bare input event
   *   S6 beforeinput only           — beforeinput with no follow-up
   *   S7 composition                — IME insertCompositionText path
   *   S8 paste                      — ClipboardEvent with a DataTransfer payload
   * ================================================================== */

  function runS1(target, ch) {
    var doc = target.ownerDocument || (typeof document !== 'undefined' ? document : null);
    if (!doc) return false;
    try {
      if (typeof doc.execCommand === 'function') return !!doc.execCommand('insertText', false, ch);
    } catch (e) { /* fall through */ }
    return false;
  }

  function runS2(target, ch) {
    var a = fire(target, inputEvent(target, 'beforeinput', {
      inputType: 'insertText', data: ch, cancelable: true, bubbles: true
    }));
    var b = fire(target, inputEvent(target, 'input', {
      inputType: 'insertText', data: ch, bubbles: true
    }));
    return a || b;
  }

  function runS3(target, ch) {
    var init = charKeyInit(ch);
    var pressInit = shallow(init);
    pressInit.charCode = ch ? ch.charCodeAt(0) : 0;
    var a = fire(target, keyEvent(target, 'keydown', init));
    var b = fire(target, keyEvent(target, 'keypress', pressInit));
    var c = fire(target, inputEvent(target, 'input', {
      inputType: 'insertText', data: ch, bubbles: true
    }));
    return a || b || c;
  }

  function runS4(target, ch) {
    var init = charKeyInit(ch);
    var a = fire(target, keyEvent(target, 'keydown', init));
    var b = fire(target, keyEvent(target, 'keyup', init));
    return a || b;
  }

  function runS5(target, ch) {
    return fire(target, inputEvent(target, 'input', {
      inputType: 'insertText', data: ch, bubbles: true
    }));
  }

  function runS6(target, ch) {
    return fire(target, inputEvent(target, 'beforeinput', {
      inputType: 'insertText', data: ch, cancelable: true, bubbles: true
    }));
  }

  function runS7(target, ch) {
    var a = fire(target, compositionEvent(target, 'compositionstart', { data: ch }));
    var b = fire(target, inputEvent(target, 'input', {
      inputType: 'insertCompositionText', data: ch, bubbles: true
    }));
    var c = fire(target, compositionEvent(target, 'compositionend', { data: ch }));
    return a || b || c;
  }

  function runS8(target, ch) {
    var w = winOf(target);
    var dt = null;
    try { dt = (w && w.DataTransfer) ? new w.DataTransfer() : new DataTransfer(); }
    catch (e) { dt = null; }
    if (dt) { try { dt.setData('text/plain', ch); } catch (e) { /* ignore */ } }
    var ev = null;
    try {
      ev = new w.ClipboardEvent('paste', {
        bubbles: true, cancelable: true, composed: true, clipboardData: dt
      });
    } catch (e) { ev = null; }
    if (!ev) {
      try {
        ev = new w.Event('paste', { bubbles: true, cancelable: true });
        Object.defineProperty(ev, 'clipboardData', { value: dt, configurable: true });
      } catch (e2) { ev = null; }
    }
    return fire(target, ev);
  }

  var STRATEGIES = [
    { id: 'S1', label: 'execCommand(insertText)', run: runS1 },
    { id: 'S2', label: 'beforeinput+input', run: runS2 },
    { id: 'S3', label: 'keydown+keypress+input', run: runS3 },
    { id: 'S4', label: 'keydown+keyup', run: runS4 },
    { id: 'S5', label: 'input only', run: runS5 },
    { id: 'S6', label: 'beforeinput only', run: runS6 },
    { id: 'S7', label: 'composition', run: runS7 },
    { id: 'S8', label: 'paste', run: runS8 }
  ];

  function strategyFor(id) {
    for (var i = 0; i < STRATEGIES.length; i++) if (STRATEGIES[i].id === id) return STRATEGIES[i];
    return null;
  }

  /* ================================================================== *
   * Model-chunk text read (only programmatic full-text path on Docs;
   * snapshot lags 4–8 s, so treat reads as eventually-consistent).
   * ================================================================== */

  function extractBalanced(src, start) {
    var depth = 0, inString = false, escaped = false;
    for (var i = start; i < src.length; i++) {
      var c = src.charAt(i);
      if (inString) {
        if (escaped) { escaped = false; }
        else if (c === '\\') { escaped = true; }
        else if (c === '"') { inString = false; }
        continue;
      }
      if (c === '"') { inString = true; continue; }
      if (c === '{') { depth++; }
      else if (c === '}') {
        depth--;
        if (depth === 0) return src.slice(start, i + 1);
      }
    }
    return null;
  }

  // Concatenate every insert-string command's text across all parts, in order.
  // Handles both a single big insert and many small typed inserts; ignores
  // style/attribute ops (ty:"as") and deletes (ty:"ds") for verification use.
  function collectInsertText(obj) {
    var out = '';
    var parts = obj && obj.parts;
    if (!parts || !parts.length) return '';
    for (var p = 0; p < parts.length; p++) {
      var cmds = parts[p] && parts[p].commands;
      if (!cmds || !cmds.length) continue;
      for (var c = 0; c < cmds.length; c++) {
        var cmd = cmds[c];
        if (cmd && cmd.ty === 'is' && typeof cmd.s === 'string') out += cmd.s;
      }
    }
    return out;
  }

  function readText() {
    try {
      if (typeof document === 'undefined' || !document) return '';
      var scripts = document.querySelectorAll('script');
      var best = '';
      for (var i = 0; i < scripts.length; i++) {
        var s = scripts[i].textContent || '';
        if (s.indexOf('DOCS_modelChunk') === -1) continue;
        if (s.length > best.length) best = s;
      }
      if (!best) return '';
      var anchor = best.indexOf('DOCS_modelChunk');
      var brace = best.indexOf('{', anchor);
      if (brace === -1) return '';
      var json = extractBalanced(best, brace);
      if (!json) return '';

      var obj = null;
      try { obj = JSON.parse(json); } catch (e) { obj = null; }
      if (obj) {
        var txt = collectInsertText(obj);
        if (txt) return txt;
        // No insert commands yet (empty doc): return '' rather than a style op.
        return '';
      }
      // Fallback for unquoted-key JS-literal chunks: first "s":"..." string.
      var m = json.match(/"s"\s*:\s*("(?:[^"\\]|\\.)*")/);
      if (m) { try { return JSON.parse(m[1]); } catch (e2) { return ''; } }
      return '';
    } catch (e) {
      return '';
    }
  }

  function waitForText(substr, timeoutMs) {
    var limit = (timeoutMs == null) ? 10000 : timeoutMs;
    var needle = String(substr == null ? '' : substr);
    return new Promise(function (resolve) {
      var t0 = Date.now();
      function tick() {
        var txt = '';
        try { txt = readText(); } catch (e) { txt = ''; }
        if (needle === '' || txt.indexOf(needle) !== -1) { resolve(true); return; }
        if (Date.now() - t0 >= limit) { resolve(false); return; }
        setTimeout(tick, 300);
      }
      tick();
    });
  }

  function pollFor(substr, timeoutMs, pollMs) {
    return new Promise(function (resolve) {
      var t0 = Date.now();
      function tick() {
        var txt = '';
        try { txt = readText(); } catch (e) { txt = ''; }
        if (txt && txt.indexOf(substr) !== -1) { resolve(true); return; }
        if (Date.now() - t0 >= timeoutMs) { resolve(false); return; }
        setTimeout(tick, pollMs);
      }
      tick();
    });
  }

  function freshSentinel(base) {
    var txt = '';
    try { txt = readText(); } catch (e) { txt = ''; }
    var s = base, n = 0;
    while (txt && txt.indexOf(s) !== -1 && n < 5) {
      s = base + String.fromCharCode(97 + n);
      n++;
    }
    return s;
  }

  /* ================================================================== *
   * Calibration — find which strategy the live page accepts.
   * ================================================================== */

  function calibrate(opts) {
    opts = opts || {};
    var cached = api._calibration;
    if (!opts.force && cached && cached.winner) {
      return Promise.resolve({
        winner: cached.winner, tried: cached.tried || [], elapsedMs: 0, cached: true
      });
    }
    var timeoutMs = opts.timeoutMs || 2000;
    var pollMs = opts.pollMs || 250;
    var t0 = Date.now();
    var tried = [];

    return new Promise(function (resolve) {
      var idx = 0;

      function finish(winner) {
        // On current Google Docs the DOCS_modelChunk read path is a stale
        // load-time snapshot, so readText-based detection can fail even when a
        // strategy works. If nothing is confirmed, fall back to the known-good
        // default (S2 beforeinput+input) rather than returning null, so the
        // caller always has a working strategy.
        var detected = !!winner;
        if (!winner) winner = opts.defaultWinner || 'S2';
        var report = {
          winner: winner,
          detected: detected,
          tried: tried,
          elapsedMs: Date.now() - t0
        };
        api._calibration = report;
        resolve(report);
      }

      function next() {
        if (idx >= STRATEGIES.length) { finish(null); return; }
        var st = STRATEGIES[idx];
        // 4-char, lowercase+digits so autocorrect/spellcheck leave it alone.
        var sentinel = freshSentinel('zz' + (idx + 1) + 'q');
        var started = Date.now();

        try { focusEditor(); } catch (e) { /* ignore */ }
        var target = currentTarget();
        if (!target) { idx++; next(); return; }

        for (var c = 0; c < sentinel.length; c++) {
          try { st.run(target, sentinel.charAt(c)); } catch (e) { /* char failed */ }
        }

        pollFor(sentinel, timeoutMs, pollMs).then(function (found) {
          tried.push({
            id: st.id, label: st.label, sentinel: sentinel,
            found: found, ms: Date.now() - started
          });
          // Always remove the sentinel, whether or not detection confirmed it:
          // on current Docs the model-chunk read is stale, so a landed sentinel
          // would otherwise be left behind and pollute the document.
          try { backspace(sentinel.length, { delayMs: 20 }); } catch (e) { /* ignore */ }
          sleep(400).then(function () {
            if (found) { finish(st.id); } else { idx++; next(); }
          });
        });
      }

      next();
    });
  }

  /* ================================================================== *
   * Typing
   * ================================================================== */

  function typeChar(ch) {
    if (ch == null || ch === '') return false;
    if (ch === '\n' || ch === '\r') return enter();
    var target = currentTarget();
    if (!target) return false;
    var st = strategyFor(api._calibration && api._calibration.winner);
    if (!st) st = strategyFor('S2'); // provisional until calibrate() has run
    try { return !!st.run(target, ch); } catch (e) { return false; }
  }

  async function typeText(str, opts) {
    opts = opts || {};
    str = String(str == null ? '' : str);
    // typeText is async, so it can honour "calibrate first".
    if (!api._calibration || !api._calibration.winner) {
      try { await calibrate({}); } catch (e) { /* fall back to S2 */ }
    }
    var delay = opts.delayMs || 0;
    if (!currentTarget()) return false;
    var okAll = true;
    for (var i = 0; i < str.length; i++) {
      var ch = str.charAt(i);
      if (ch === '\r' && str.charAt(i + 1) === '\n') continue; // collapse CRLF
      if (typeof opts.onChar === 'function') {
        try { opts.onChar(i, ch); } catch (e) { /* ignore */ }
      }
      var ok = (ch === '\n' || ch === '\r') ? enter() : typeChar(ch);
      if (!ok) okAll = false;
      if (delay > 0) await sleep(delay);
    }
    return okAll;
  }

  /* ================================================================== *
   * Key-level operations
   * ================================================================== */

  function backspace(count, opts) {
    opts = opts || {};
    var n = Math.max(0, Math.min(parseInt(count, 10) || 0, 500));
    var delay = (opts.delayMs == null) ? 30 : Math.max(0, opts.delayMs);
    var target = currentTarget();
    if (!target || n === 0) return 0;
    // If the winning strategy was execCommand, delete through the same path.
    var winner = api._calibration && api._calibration.winner;
    var doc = target.ownerDocument || (typeof document !== 'undefined' ? document : null);
    if (winner === 'S1' && doc && typeof doc.execCommand === 'function') {
      var sentCmd = 0;
      for (var j = 0; j < n; j++) {
        try { if (doc.execCommand('delete', false, null)) sentCmd++; } catch (e) { /* ignore */ }
        if (j < n - 1 && delay > 0) sleepSync(delay);
      }
      if (sentCmd === n) return sentCmd; // fall through to key events if any failed
    }
    var init = { key: 'Backspace', code: 'Backspace', keyCode: 8, which: 8 };
    var sent = 0;
    for (var i = 0; i < n; i++) {
      fire(target, keyEvent(target, 'keydown', init));
      fire(target, keyEvent(target, 'keyup', init));
      sent++;
      if (i < n - 1 && delay > 0) sleepSync(delay);
    }
    return sent;
  }

  function enter(opts) {
    opts = opts || {};
    var target = currentTarget();
    if (!target) return false;
    if (opts.via === 'beforeinput') {
      var c = fire(target, inputEvent(target, 'beforeinput', {
        inputType: 'insertParagraph', data: null, cancelable: true, bubbles: true
      }));
      var d = fire(target, inputEvent(target, 'input', {
        inputType: 'insertParagraph', data: null, bubbles: true
      }));
      return c || d;
    }
    // Default: a full Enter key sequence (keydown+keypress+keyup), which is what
    // a real return press looks like. Real Docs honors keydown Enter to start a
    // new paragraph; beforeinput insertParagraph alone is not honored.
    var init = { key: 'Enter', code: 'Enter', keyCode: 13, which: 13 };
    var a = fire(target, keyEvent(target, 'keydown', init));
    var b = fire(target, keyEvent(target, 'keypress', init));
    var e = fire(target, keyEvent(target, 'keyup', init));
    return a || b || e;
  }

  function pressKey(key, opts) {
    opts = opts || {};
    var count = Math.min(Math.max(parseInt(opts.count, 10) || 1, 1), 20); // field-tested cap
    var delay = (opts.delayMs == null) ? 40 : Math.max(0, opts.delayMs);
    var target = currentTarget();
    if (!target) return false;
    var mods = opts.modifiers || {};
    var init = keyInit(key);
    if (mods.shift) init.shiftKey = true;
    if (mods.ctrl) init.ctrlKey = true;
    if (mods.alt) init.altKey = true;
    if (mods.meta) init.metaKey = true;
    for (var i = 0; i < count; i++) {
      fire(target, keyEvent(target, 'keydown', init));
      fire(target, keyEvent(target, 'keyup', init));
      if (i < count - 1 && delay > 0) sleepSync(delay);
    }
    return true;
  }

  /* ================================================================== *
   * Diagnostics
   * ================================================================== */

  function snapshotInfo() {
    var info = {
      hasIframes: false, iframeCount: 0, sameOriginIframes: 0,
      textareaFound: false, activeTag: '', url: ''
    };
    try {
      if (typeof document === 'undefined' || !document) return info;
      info.url = (typeof location !== 'undefined' && location.href) ? String(location.href) : '';
      var frames = document.querySelectorAll('iframe');
      info.iframeCount = frames.length;
      info.hasIframes = frames.length > 0;
      for (var i = 0; i < frames.length; i++) {
        var cd = null;
        try { cd = frames[i].contentDocument; } catch (e) { cd = null; }
        if (cd) info.sameOriginIframes++;
      }
      var ed = findEditor();
      info.textareaFound = !!(ed && ed.textarea);
      info.editorIsTop = ed ? !!ed.isTop : false;
      info.activeTag = (document.activeElement && document.activeElement.tagName) || '';
    } catch (e) { /* ignore */ }
    return info;
  }

  /* ================================================================== *
   * Public API
   * ================================================================== */

  var api = {
    version: VERSION,
    _calibration: null,
    findEditor: findEditor,
    focusEditor: focusEditor,
    calibrate: calibrate,
    typeChar: typeChar,
    typeText: typeText,
    backspace: backspace,
    enter: enter,
    pressKey: pressKey,
    readText: readText,
    waitForText: waitForText,
    snapshotInfo: snapshotInfo
  };

  return api;
})();

if (typeof module !== 'undefined' && module.exports) module.exports = { HTInput: HTInput };
if (typeof window !== 'undefined') window.HTInput = HTInput;