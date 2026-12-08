'use strict';

// content.js — TewwwwyTyper content-script glue (top frame of docs.google.com/document/*).
// Owns the run loop: plans keystrokes with HTEngine, dispatches them with HTInput,
// streams progress to the popup. Loaded after engine/typing-engine.js and
// engine/docs-input.js, so window.HTEngine and window.HTInput exist.

(() => {
  if (window.top !== window) return; // top frame only; editor iframe reached via contentDocument

  const state = {
    running: false,
    paused: false,
    cancelled: false,
    plan: null,
    stepIndex: 0,
    typedChars: 0,
    startedAt: 0,
    slips: 0,
    status: 'idle', // idle|calibrating|focusing|typing|paused|stopped|done|error
    error: null,
  };

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  function progressMsg() {
    const plan = state.plan;
    const total = plan ? plan.stats.netChars : 0;
    const elapsed = state.startedAt ? Date.now() - state.startedAt : 0;
    const done = state.typedChars;
    const rate = elapsed > 1000 ? done / (elapsed / 1000) : 0;
    const eta = rate > 0 ? Math.max(0, (total - done) / rate) * 1000 : 0;
    return {
      type: 'ht-progress',
      done,
      total,
      elapsedMs: elapsed,
      etaMs: eta,
      slips: state.slips,
      status: state.status,
      stepIndex: state.stepIndex,
      steps: plan ? plan.steps.length : 0,
      error: state.error,
      running: state.running,
    };
  }

  let lastPush = 0;
  function pushProgress(force) {
    const now = Date.now();
    if (!force && now - lastPush < 400) return;
    lastPush = now;
    try { chrome.runtime.sendMessage(progressMsg()); } catch (e) { /* popup closed */ }
  }

  async function runLoop() {
    const plan = state.plan;
    const steps = plan.steps;
    state.startedAt = Date.now();

    // Virtual-clock pacing: the plan's delayMs values are a schedule, not a
    // per-step sleep. Each step is due at clockStart + (sum of its delayMs);
    // we sleep only until that due time, so per-step dispatch/timer overhead
    // is absorbed by the next step instead of accumulating. This keeps the
    // real run on the plan's wall-clock total (the time constraint) even when
    // the event loop adds jitter per step. Pauses shift the anchor so paused
    // time never counts against the schedule.
    let clockStart = state.startedAt;
    let virtualMs = 0;
    let pauseStart = 0;

    state.status = 'typing';
    pushProgress(true);

    for (let i = 0; i < steps.length; i++) {
      if (state.cancelled) break;
      while (state.paused && !state.cancelled) {
        state.status = 'paused';
        pushProgress(true);
        if (!pauseStart) pauseStart = Date.now();
        await sleep(120);
      }
      if (pauseStart) {
        clockStart += Date.now() - pauseStart;
        pauseStart = 0;
      }
      state.status = 'typing';
      const s = steps[i];
      state.stepIndex = i;

      virtualMs += s.delayMs;
      const wait = clockStart + virtualMs - Date.now();
      if (wait > 0) await sleep(wait);
      if (state.cancelled) break;

      try {
        if (s.op === 'type') {
          const chars = s.data;
          if (chars.length === 1) {
            window.HTInput.typeChar(chars);
            state.typedChars += 1;
          } else {
            // word-chunk step: spread the step's scheduled window across its
            // chars, paced against real time so per-char overhead is absorbed.
            const per = s.delayMs / chars.length;
            const chunkStart = Date.now();
            for (let ci = 0; ci < chars.length; ci++) {
              const target = chunkStart + per * (ci + 1);
              const w = target - Date.now();
              if (w > 0) await sleep(w);
              window.HTInput.typeChar(chars[ci]);
              state.typedChars += 1;
            }
          }
        } else if (s.op === 'backspace') {
          window.HTInput.backspace(s.data);
        } else if (s.op === 'enter') {
          window.HTInput.enter();
        }
        // op 'pause': the delay was already applied above
      } catch (e) {
        state.error = String((e && e.message) || e);
        state.status = 'error';
        pushProgress(true);
        break;
      }

      if (i % 4 === 0 || i === steps.length - 1) pushProgress(false);
    }

    state.running = false;
    state.status = state.cancelled ? 'stopped' : (state.error ? 'error' : 'done');
    pushProgress(true);
  }

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    (async () => {
      try {
        if (msg.type === 'ht-ping') {
          const ed = window.HTInput ? window.HTInput.findEditor() : null;
          sendResponse({
            ok: true,
            role: 'content',
            href: location.href,
            hasEngine: !!window.HTEngine,
            hasInput: !!window.HTInput,
            editorReady: !!(ed && ed.textarea),
          });
        } else if (msg.type === 'ht-start') {
          if (state.running) { sendResponse({ ok: false, error: 'Already running.' }); return; }
          if (!window.HTEngine || !window.HTInput) {
            sendResponse({ ok: false, error: 'Engine not loaded (missing typing-engine.js or docs-input.js).' });
            return;
          }
          const text = String(msg.text || '');
          const config = msg.config || {};
          state.plan = window.HTEngine.planKeystrokes(text, config);
          state.stepIndex = 0;
          state.typedChars = 0;
          state.slips = state.plan.stats.slipCount;
          state.cancelled = false;
          state.paused = false;
          state.error = null;
          state.running = true;
          state.status = 'calibrating';
          pushProgress(true);
          sendResponse({
            ok: true,
            totalSteps: state.plan.steps.length,
            totalMs: Math.round(state.plan.stats.totalMs),
            kspc: state.plan.stats.kspc,
          });
          // calibrate + focus, then run (response already sent)
          (async () => {
            try {
              await window.HTInput.calibrate();
              if (state.cancelled) { state.running = false; state.status = 'stopped'; pushProgress(true); return; }
              state.status = 'focusing';
              pushProgress(true);
              window.HTInput.focusEditor();
              await sleep(400);
              await runLoop();
            } catch (e) {
              state.error = String((e && e.message) || e);
              state.status = 'error';
              state.running = false;
              pushProgress(true);
            }
          })();
        } else if (msg.type === 'ht-pause') {
          state.paused = true;
          pushProgress(true);
          sendResponse({ ok: true });
        } else if (msg.type === 'ht-resume') {
          state.paused = false;
          pushProgress(true);
          sendResponse({ ok: true });
        } else if (msg.type === 'ht-stop') {
          state.cancelled = true;
          pushProgress(true);
          sendResponse({ ok: true });
        } else if (msg.type === 'ht-status') {
          sendResponse(Object.assign({ ok: true }, progressMsg()));
        }
      } catch (e) {
        try { sendResponse({ ok: false, error: String((e && e.message) || e) }); } catch (_) { /* tab gone */ }
      }
    })();
    return true; // keep the message channel open for async sendResponse
  });

  // Console debugging handle.
  window.__HT = { state, sleep, progressMsg };
})();