'use strict';

// popup.js — TewwwwyTyper popup controller.
// Talks to the content script in the Docs tab via chrome.tabs.sendMessage;
// receives progress pushes via chrome.runtime.onMessage (sender.tab.id).

const $ = (id) => document.getElementById(id);

const DEFAULTS = { targetRatio: 1, typoRate: 0.035, wordByWord: false, breaks: true, seed: '' };

let runningTabId = null;
let pollTimer = null;
let htEstimate = null;
let htTargetDirty = false;
let htTargetRatio = 1;

// ---------------------------------------------------------------- utilities

function fmtMs(ms) {
  if (!isFinite(ms) || ms < 0) return '—';
  const s = Math.round(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const mm = h > 0 ? String(m).padStart(2, '0') : String(m);
  return (h > 0 ? h + ':' : '') + mm + ':' + String(sec).padStart(2, '0');
}

function updateCounts() {
  const text = $('essay').value;
  const words = text.trim() ? text.trim().split(/\s+/).length : 0;
  $('wordcount').textContent = words + (words === 1 ? ' word' : ' words');
  $('charcount').textContent = text.length + ' chars';
}

function clamp(n, lo, hi) {
  return Math.min(hi, Math.max(lo, n));
}

function refreshTimeUI() {
  const slider = $('targetTime');
  const est = (typeof HTEngine !== 'undefined' && typeof HTEngine.estimateTimes === 'function')
    ? HTEngine.estimateTimes($('essay').value)
    : null;
  htEstimate = est;

  if (!est || est.netChars === 0) {
    $('timeval').textContent = '—';
    $('naturline').textContent = '—';
    $('recline').textContent = '—';
    $('bandline').textContent = '—';
    $('wpmEq').textContent = '—';
    $('fastest').textContent = '—';
    $('slowest').textContent = '—';
    slider.disabled = true;
    $('recfill').style.left = '0%';
    $('recfill').style.width = '0%';
    $('recmark').style.left = '0%';
    return;
  }

  const lo = Math.round(est.minPossibleMs / 1000);
  const hi = Math.max(Math.round((2 * est.avgMs) / 1000), lo + 1);
  const step = (hi - lo) > 600 ? 5 : 1;

  slider.min = lo;
  slider.max = hi;
  slider.step = step;
  slider.disabled = false;

  let value = htTargetDirty
    ? Math.round((htTargetRatio * est.avgMs) / 1000)
    : Math.round(est.avgMs / 1000);
  value = clamp(value, lo, hi);
  slider.value = value;
  value = parseInt(slider.value, 10) || lo;

  $('timeval').textContent = fmtMs(value * 1000);
  $('fastest').textContent = 'fastest ' + fmtMs(est.minPossibleMs);
  $('slowest').textContent = 'slowest ' + fmtMs(hi * 1000);

  $('naturline').textContent = 'Natural time for this essay: ' + fmtMs(est.avgMs) +
    ' (≈' + est.avgWpm + ' WPM avg)';
  $('recline').textContent = 'Recommended: ' + fmtMs(est.minRecMs) + ' – ' +
    fmtMs(est.maxRecMs) + ' (85–115% of natural)';

  const targetMs = value * 1000;
  $('bandline').textContent = 'Finishes between ' + fmtMs(targetMs * 0.85) + ' and ' +
    fmtMs(targetMs * 1.15) + ' (±15% of target)';

  if (typeof HTEngine !== 'undefined' && typeof HTEngine.wpmForTime === 'function') {
    const eq = HTEngine.wpmForTime(est.netChars, targetMs);
    $('wpmEq').textContent = eq ? '≈ ' + Math.round(eq) + ' WPM equivalent' : '—';
  } else {
    $('wpmEq').textContent = '—';
  }

  const pctMin = clamp(((est.minRecMs / 1000 - lo) / (hi - lo)) * 100, 0, 100);
  const pctMax = clamp(((est.maxRecMs / 1000 - lo) / (hi - lo)) * 100, 0, 100);
  const pctMark = clamp(((value - lo) / (hi - lo)) * 100, 0, 100);
  $('recfill').style.left = pctMin + '%';
  $('recfill').style.width = (pctMax - pctMin) + '%';
  $('recmark').style.left = pctMark + '%';
}

function setStatus(text, isErr, isDone) {
  const el = $('pstatus');
  el.textContent = text;
  el.classList.toggle('err', !!isErr);
  el.classList.toggle('done', !!isDone);
}

function setButtons(mode) {
  // mode: 'idle' | 'running'
  const running = mode === 'running';
  $('start').disabled = running;
  $('pauseResume').disabled = !running;
  $('stop').disabled = !running;
  if (!running) {
    $('pauseResume').textContent = 'Pause';
    $('pauseResume').dataset.paused = '0';
  }
}

function showProgress(show) {
  $('progress').classList.toggle('hidden', !show);
}

// ---------------------------------------------------------------- settings

function readConfig() {
  const seedRaw = $('seed').value.trim();
  return {
    targetMs: (parseInt($('targetTime').value, 10) || 0) * 1000,
    typoRate: (parseFloat($('typos').value) || 0) / 100,
    wordByWord: $('wordByWord').checked,
    breaks: $('breaks').checked,
    seed: seedRaw === '' ? undefined : parseInt(seedRaw, 10),
  };
}

async function loadSettings() {
  const stored = await chrome.storage.local.get(['htSettings', 'htDraft']);
  const s = Object.assign({}, DEFAULTS, stored.htSettings || {});
  htTargetRatio = typeof s.targetRatio === 'number' && s.targetRatio > 0 ? s.targetRatio : 1;
  htTargetDirty = !!(stored.htSettings && typeof stored.htSettings.targetRatio === 'number');
  $('typos').value = (s.typoRate * 100).toFixed(1);
  $('typosval').textContent = (s.typoRate * 100).toFixed(1);
  $('wordByWord').checked = !!s.wordByWord;
  $('breaks').checked = s.breaks !== false;
  $('seed').value = s.seed === undefined || s.seed === null ? '' : s.seed;
  if (stored.htDraft) $('essay').value = stored.htDraft;
  updateCounts();
  refreshTimeUI();
}

async function saveSettings() {
  const seedRaw = $('seed').value.trim();
  const targetSec = parseInt($('targetTime').value, 10);
  const targetRatio = htEstimate && htEstimate.avgMs > 0 && targetSec > 0
    ? (targetSec * 1000) / htEstimate.avgMs
    : 1;
  await chrome.storage.local.set({
    htSettings: {
      targetRatio,
      typoRate: (parseFloat($('typos').value) || 0) / 100,
      wordByWord: $('wordByWord').checked,
      breaks: $('breaks').checked,
      seed: seedRaw,
    },
    htDraft: $('essay').value,
  });
}

// ---------------------------------------------------------------- messaging

function pingTab(tabId, timeoutMs) {
  return new Promise((resolve, reject) => {
    const t0 = Date.now();
    const attempt = async () => {
      try {
        const resp = await chrome.tabs.sendMessage(tabId, { type: 'ht-ping' });
        if (resp && resp.ok) return resolve(resp);
      } catch (e) { /* content script not ready yet */ }
      if (Date.now() - t0 > timeoutMs) return reject(new Error('Content script did not respond.'));
      setTimeout(attempt, 500);
    };
    attempt();
  });
}

async function waitForEditor(tabId, timeoutMs) {
  return new Promise((resolve, reject) => {
    const t0 = Date.now();
    const attempt = async () => {
      try {
        const resp = await chrome.tabs.sendMessage(tabId, { type: 'ht-ping' });
        if (resp && resp.ok && resp.editorReady) return resolve(resp);
      } catch (e) { /* not ready */ }
      if (Date.now() - t0 > timeoutMs) {
        return reject(new Error('Google Doc editor did not become ready in time.'));
      }
      setTimeout(attempt, 700);
    };
    attempt();
  });
}

function renderProgress(p) {
  const total = p.total || 0;
  const done = Math.min(p.done || 0, total);
  const pct = total > 0 ? (done / total) * 100 : 0;
  $('barfill').style.width = pct.toFixed(1) + '%';
  $('pchars').textContent = done + ' / ' + total + ' chars';
  $('petime').textContent = fmtMs(p.elapsedMs);
  $('peeta').textContent = p.status === 'typing' ? 'ETA ' + fmtMs(p.etaMs) : 'ETA —';
  $('pslips').textContent = (p.slips || 0) + ' slips';

  const statusMap = {
    calibrating: 'Calibrating input strategy…',
    focusing: 'Placing caret…',
    typing: 'Typing…',
    paused: 'Paused',
    stopped: 'Stopped',
    done: 'Done — check the Doc, then share/version-history as usual.',
    error: 'Error: ' + (p.error || 'unknown'),
    idle: 'idle',
  };
  const label = statusMap[p.status] || p.status;
  setStatus(label, p.status === 'error', p.status === 'done');

  if (p.status === 'done' || p.status === 'stopped' || p.status === 'error') {
    setButtons('idle');
    runningTabId = null;
    if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
  }
}

chrome.runtime.onMessage.addListener((msg, sender) => {
  if (!msg || msg.type !== 'ht-progress') return;
  const fromTab = sender.tab && sender.tab.id;
  if (runningTabId !== null && fromTab !== runningTabId) return;
  if (runningTabId === null && fromTab !== undefined) runningTabId = fromTab;
  renderProgress(msg);
});

function startPolling(tabId) {
  if (pollTimer) clearInterval(pollTimer);
  pollTimer = setInterval(async () => {
    try {
      const resp = await chrome.tabs.sendMessage(tabId, { type: 'ht-status' });
      if (resp && resp.ok) renderProgress(resp);
    } catch (e) {
      if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
    }
  }, 2000);
}

// ---------------------------------------------------------------- actions

async function start() {
  const text = $('essay').value;
  if (!text.trim()) {
    setStatus('Paste some text first.', true);
    showProgress(true);
    return;
  }
  await saveSettings();
  const cfg = readConfig();

  const target = document.querySelector('input[name="target"]:checked').value;
  setButtons('running');
  showProgress(true);
  setStatus(target === 'new' ? 'Opening a new Google Doc…' : 'Connecting to Doc…');

  try {
    let tabId;
    if (target === 'new') {
      const tab = await chrome.tabs.create({ url: 'https://docs.google.com/document/create' });
      tabId = tab.id;
      await waitForEditor(tabId, 45000);
    } else {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!tab || !/^https:\/\/docs\.google\.com\/document\//.test(tab.url || '')) {
        throw new Error('Current tab is not a Google Doc. Open a Doc, or choose "New Google Doc".');
      }
      tabId = tab.id;
      await pingTab(tabId, 5000);
    }
    runningTabId = tabId;
    setStatus('Calibrating input strategy…');
    const resp = await chrome.tabs.sendMessage(tabId, { type: 'ht-start', text, config: cfg });
    if (!resp || !resp.ok) throw new Error((resp && resp.error) || 'Start failed.');
    setStatus('Typing… ' + resp.totalSteps + ' steps, est. ' + fmtMs(resp.totalMs) +
      ' (band ' + fmtMs(cfg.targetMs * 0.85) + '–' + fmtMs(cfg.targetMs * 1.15) + ')');
    startPolling(tabId);
  } catch (e) {
    setStatus('Error: ' + e.message, true);
    setButtons('idle');
    runningTabId = null;
  }
}

async function togglePause() {
  if (runningTabId === null) return;
  const paused = $('pauseResume').dataset.paused === '1';
  try {
    await chrome.tabs.sendMessage(runningTabId, { type: paused ? 'ht-resume' : 'ht-pause' });
    $('pauseResume').dataset.paused = paused ? '0' : '1';
    $('pauseResume').textContent = paused ? 'Pause' : 'Resume';
  } catch (e) {
    setStatus('Error: ' + e.message, true);
  }
}

async function stop() {
  if (runningTabId === null) return;
  try {
    await chrome.tabs.sendMessage(runningTabId, { type: 'ht-stop' });
  } catch (e) {
    setStatus('Error: ' + e.message, true);
  }
}

// Re-attach UI if a run is already in flight when the popup opens.
async function reattach() {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab) return;
    const resp = await chrome.tabs.sendMessage(tab.id, { type: 'ht-status' });
    if (resp && resp.ok && resp.running) {
      runningTabId = tab.id;
      setButtons('running');
      showProgress(true);
      renderProgress(resp);
      startPolling(tab.id);
    }
  } catch (e) { /* no content script in this tab — fine */ }
}

// ---------------------------------------------------------------- wiring

$('start').addEventListener('click', start);
$('pauseResume').addEventListener('click', togglePause);
$('stop').addEventListener('click', stop);
$('essay').addEventListener('input', () => {
  updateCounts();
  refreshTimeUI();
});
$('targetTime').addEventListener('input', () => {
  htTargetDirty = true;
  if (htEstimate && htEstimate.avgMs > 0) {
    htTargetRatio = (parseInt($('targetTime').value, 10) * 1000) / htEstimate.avgMs;
  }
  refreshTimeUI();
});
$('typos').addEventListener('input', () => { $('typosval').textContent = parseFloat($('typos').value).toFixed(1); });

loadSettings().then(reattach);