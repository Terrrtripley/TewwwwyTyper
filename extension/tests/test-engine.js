#!/usr/bin/env node
// tests/test-engine.js — Node harness for extension/engine/typing-engine.js
// Run: node tests/test-engine.js
// Checks: selfTest() + independent distribution/statistical audits.

'use strict';

const path = require('path');
const engine = require(path.join(__dirname, '..', 'engine', 'typing-engine.js'));

const { planKeystrokes, selfTest, SAMPLE_ESSAY, estimateTimes, wpmForTime } = engine;

let failures = 0;
function check(name, ok, detail) {
  console.log((ok ? 'PASS' : 'FAIL') + '  ' + name + (detail ? '  [' + detail + ']' : ''));
  if (!ok) failures++;
}

// ---------------------------------------------------------------- selfTest
const st = selfTest();
console.log('=== engine selfTest ===');
for (const c of st.checks) check('selfTest:' + c.name, c.ok, c.detail);
check('selfTest overall', st.passed);

// ---------------------------------------------------------------- independent audits
console.log('\n=== independent audits ===');

const ESSAY = SAMPLE_ESSAY && SAMPLE_ESSAY.length > 500 ? SAMPLE_ESSAY : (
  'The development of the internet began in the late 1960s as a U.S. Department of Defense project called ARPANET. ' +
  'Initially designed to connect a handful of research universities, the network relied on packet-switching technology. ' +
  'By the 1980s, the introduction of TCP/IP protocols standardized communication across diverse networks.\n\n' +
  'Tim Berners-Lee\u2019s invention of the World Wide Web in 1989 transformed the internet into a global information space. ' +
  'By the mid-1990s, web browsers made this space accessible to ordinary people, and the growth exploded.\n\n' +
  'Today, the internet carries nearly everything: conversation, commerce, government, and memory itself. ' +
  'Its history is a reminder that infrastructure often arrives before anyone can imagine what it will carry.'
);

// 1. determinism
const a = planKeystrokes(ESSAY, { seed: 12345, wpm: 45 });
const b = planKeystrokes(ESSAY, { seed: 12345, wpm: 45 });
check('determinism same seed', JSON.stringify(a.steps) === JSON.stringify(b.steps));
const c = planKeystrokes(ESSAY, { seed: 999, wpm: 45 });
check('different seed differs', JSON.stringify(a.steps) !== JSON.stringify(c.steps));

// 2. floor + sanity
const badDelay = a.steps.filter(s => (s.op === 'type' || s.op === 'backspace') && s.delayMs < 60);
check('60ms floor on type/backspace', badDelay.length === 0, badDelay.length + ' violations');
const nan = a.steps.filter(s => !isFinite(s.delayMs) || s.delayMs < 0);
check('no NaN/negative delays', nan.length === 0);

// 3. net chars + enters
const nlCount = (ESSAY.match(/\n/g) || []).length;
const enterCount = a.steps.filter(s => s.op === 'enter').length;
check('enter count == newline count', enterCount === nlCount, enterCount + ' vs ' + nlCount);

// 3b. reconstruct the final document by applying type/backspace/enter in order;
// it must equal the source exactly (slips type wrong words then retype, so the
// raw typed-char count exceeds net chars by design — that is KSPC > 1).
function reconstruct(steps) {
  let buf = '';
  for (const s of steps) {
    if (s.op === 'type') buf += s.data;
    else if (s.op === 'backspace') buf = buf.slice(0, Math.max(0, buf.length - s.data));
    else if (s.op === 'enter') buf += '\n';
  }
  return buf;
}
const rebuilt = reconstruct(a.steps);
check('reconstructed doc == source', rebuilt === ESSAY,
  'len ' + rebuilt.length + ' vs ' + ESSAY.length);

// 4. KSPC band
check('KSPC in human band', a.stats.kspc >= 1.10 && a.stats.kspc <= 1.24,
  'kspc=' + a.stats.kspc.toFixed(3));

// 5. time budget (breaks off, so this measures the typing/pause model itself)
const noBreaks = planKeystrokes(ESSAY, { seed: 12345, wpm: 45, breaks: false });
const budgetMs = (ESSAY.length - nlCount) * (12 / 45) * 1000;
const ratio = noBreaks.stats.totalMs / budgetMs;
check('total time within 30% of budget', ratio > 0.7 && ratio < 1.3,
  'totalMs=' + Math.round(noBreaks.stats.totalMs) + ' budget=' + Math.round(budgetMs) + ' ratio=' + ratio.toFixed(2));

// 6. IKI distribution shape on pure 'type' delays (motor core)
const ikis = a.steps.filter(s => s.op === 'type' && s.data.length === 1).map(s => s.delayMs);
const mean = ikis.reduce((x, y) => x + y, 0) / ikis.length;
const sd = Math.sqrt(ikis.reduce((x, y) => x + (y - mean) ** 2, 0) / ikis.length);
const m3 = ikis.reduce((x, y) => x + (y - mean) ** 3, 0) / ikis.length;
const skew = m3 / sd ** 3;
check('IKI mean plausible (40-400ms)', mean > 40 && mean < 400, 'mean=' + mean.toFixed(1) + 'ms');
check('IKI right-skewed (ex-Gaussian)', skew > 0.5, 'skew=' + skew.toFixed(2));
check('IKI sd/mean ratio > 0.3 (heavy tail)', sd / mean > 0.3, 'cv=' + (sd / mean).toFixed(2));

// 7. slips recorded and well-formed
check('slipLog well-formed', a.stats.slipLog.every(s =>
  s.correct && s.wrong && s.correct !== s.wrong &&
  /^[a-z]+$/.test(s.correct) && /^[a-z]+$/.test(s.wrong)),
  a.stats.slipLog.length + ' slips');

// 8. wordByWord mode groups words (same seed as baseline `a` for a fair compare)
const w = planKeystrokes(ESSAY, { seed: 12345, wpm: 45, wordByWord: true });
const wRebuilt = reconstruct(w.steps);
check('wordByWord reconstructs source', wRebuilt === ESSAY, 'len ' + wRebuilt.length);
const aTyped = a.steps.filter(s => s.op === 'type').reduce((n, s) => n + s.data.length, 0);
const wTyped = w.steps.filter(s => s.op === 'type').reduce((n, s) => n + s.data.length, 0);
check('wordByWord preserves typed char count (same seed)', wTyped === aTyped, wTyped + ' vs ' + aTyped);

// 9. wpm scaling: faster wpm -> shorter total time
const slow = planKeystrokes(ESSAY, { seed: 5, wpm: 25 });
const fast = planKeystrokes(ESSAY, { seed: 5, wpm: 120 });
check('wpm scaling monotonic', fast.stats.totalMs < slow.stats.totalMs,
  'fast=' + Math.round(fast.stats.totalMs) + ' slow=' + Math.round(slow.stats.totalMs));

// 10. breaks produce pause steps on a long run
const longText = ESSAY + '\n\n' + ESSAY + '\n\n' + ESSAY + '\n\n' + ESSAY;
const withBreaks = planKeystrokes(longText, { seed: 3, wpm: 45, breaks: true });
const withoutBreaks = planKeystrokes(longText, { seed: 3, wpm: 45, breaks: false });
const pausesWith = withBreaks.steps.filter(s => s.op === 'pause').length;
const pausesWithout = withoutBreaks.steps.filter(s => s.op === 'pause').length;
check('breaks add pause steps', pausesWith > pausesWithout, pausesWith + ' vs ' + pausesWithout);

// 11. estimateTimes relationships on SAMPLE_ESSAY
const sampleEst = estimateTimes(SAMPLE_ESSAY);
const sampleNet = SAMPLE_ESSAY.split('\n').join('').length;
const sampleWords = SAMPLE_ESSAY.trim().split(/\s+/).length;
const expectedAvg = sampleNet * (12 / 45) * 1000;
check('estimateTimes avgMs formula', Math.abs(sampleEst.avgMs - expectedAvg) <= 1,
  'avgMs=' + sampleEst.avgMs.toFixed(2) + ' expected=' + expectedAvg.toFixed(2));
check('estimateTimes rec-band formulas',
  Math.abs(sampleEst.minRecMs - 0.85 * sampleEst.avgMs) <= 1 &&
  Math.abs(sampleEst.maxRecMs - 1.15 * sampleEst.avgMs) <= 1,
  'minRec=' + sampleEst.minRecMs.toFixed(2) + ' maxRec=' + sampleEst.maxRecMs.toFixed(2));
check('estimateTimes minPossible formula',
  Math.abs(sampleEst.minPossibleMs - Math.max(sampleNet * 0.175 * 1000, 3000)) <= 1,
  'minPossible=' + sampleEst.minPossibleMs.toFixed(2));
check('estimateTimes ordering',
  sampleEst.minPossibleMs < sampleEst.minRecMs &&
  sampleEst.minRecMs < sampleEst.avgMs &&
  sampleEst.avgMs < sampleEst.maxRecMs);
check('estimateTimes counts', sampleEst.words === sampleWords && sampleEst.netChars === sampleNet,
  'words=' + sampleEst.words + '/' + sampleWords + ' netChars=' + sampleEst.netChars + '/' + sampleNet);

// 12. estimateTimes on a synthetic huge essay
const BIG = Array(10000).fill('the quick brown fox jumps over the lazy dog.').join(' ');
const bigEst = estimateTimes(BIG);
const BIG_netChars = bigEst.netChars;
check('estimateTimes huge essay min > 1 hour', bigEst.minPossibleMs > 3600000,
  'minPossible=' + Math.round(bigEst.minPossibleMs) + 'ms');
check('estimateTimes huge essay rec band', bigEst.minRecMs < bigEst.maxRecMs &&
  bigEst.minRecMs > bigEst.minPossibleMs && bigEst.maxRecMs > bigEst.minPossibleMs,
  'minPossible=' + Math.round(bigEst.minPossibleMs) + ' minRec=' + Math.round(bigEst.minRecMs) +
  ' maxRec=' + Math.round(bigEst.maxRecMs));

// 13. wpmForTime
check('wpmForTime formula', Math.abs(wpmForTime(1000, 100000) - 120) <= 0.001,
  'got=' + wpmForTime(1000, 100000));
check('wpmForTime invalid inputs',
  wpmForTime(0, 5000) === 0 &&
  wpmForTime(1000, 0) === 0 &&
  wpmForTime(NaN, 1000) === 0);

// 14. targetMs landing
const essayEst = estimateTimes(ESSAY);
const targetCases = [essayEst.minPossibleMs, essayEst.avgMs, essayEst.maxRecMs];
let worstDev = 0;
for (const seed of [1, 2, 3]) {
  for (const target of targetCases) {
    const p = planKeystrokes(ESSAY, { seed, targetMs: target, breaks: false });
    const dev = Math.abs(p.stats.totalMs - target) / target;
    if (dev > worstDev) worstDev = dev;
  }
}
check('targetMs landing within 15% (breaks off)', worstDev <= 0.15,
  'worst=' + (worstDev * 100).toFixed(2) + '%');
const brCase = planKeystrokes(ESSAY, { seed: 1, targetMs: essayEst.avgMs, breaks: true });
const brDev = Math.abs(brCase.stats.totalMs - essayEst.avgMs) / essayEst.avgMs;
check('targetMs landing within 15% (breaks on)', brDev <= 0.15,
  'dev=' + (brDev * 100).toFixed(2) + '%');

// 15. targetMs determinism
const tDetA = planKeystrokes(ESSAY, { seed: 42, targetMs: essayEst.avgMs, breaks: false });
const tDetB = planKeystrokes(ESSAY, { seed: 42, targetMs: essayEst.avgMs, breaks: false });
check('targetMs determinism same seed', JSON.stringify(tDetA.steps) === JSON.stringify(tDetB.steps));
const tDetC = planKeystrokes(ESSAY, { seed: 43, targetMs: essayEst.avgMs, breaks: false });
check('targetMs different seed differs', JSON.stringify(tDetA.steps) !== JSON.stringify(tDetC.steps));

// 16. targetMs reconstruct
check('targetMs reconstructs source', reconstruct(tDetA.steps) === ESSAY,
  'len ' + reconstruct(tDetA.steps).length + ' vs ' + ESSAY.length);

// 17. targetMs + wordByWord
const wbwTarget = planKeystrokes(ESSAY, {
  seed: 7, targetMs: essayEst.avgMs, breaks: false, wordByWord: true
});
check('targetMs + wordByWord reconstructs source', reconstruct(wbwTarget.steps) === ESSAY,
  'len ' + reconstruct(wbwTarget.steps).length);
const wbwDev = Math.abs(wbwTarget.stats.totalMs - essayEst.avgMs) / essayEst.avgMs;
check('targetMs + wordByWord landing within 15%', wbwDev <= 0.15,
  'dev=' + (wbwDev * 100).toFixed(2) + '%');

// 18. targetMs stats echo
const echoed = planKeystrokes(ESSAY, { seed: 21, targetMs: essayEst.avgMs, breaks: false });
check('targetMs stats echo',
  echoed.stats.targetMs === essayEst.avgMs &&
  Number.isFinite(echoed.stats.timeScale) &&
  echoed.stats.timeScale > 0,
  'targetMs=' + echoed.stats.targetMs + ' timeScale=' + echoed.stats.timeScale);
const wpmMode = planKeystrokes(ESSAY, { seed: 21, wpm: 45, breaks: false });
check('wpm-mode stats defaults',
  wpmMode.stats.targetMs === null && wpmMode.stats.timeScale === 1,
  'targetMs=' + wpmMode.stats.targetMs + ' timeScale=' + wpmMode.stats.timeScale);

// 19. min-possible guard
// The hard bound is the 60 ms motor floor: every type step costs >= 60 ms, so a
// huge essay can never collapse to seconds. (The natural floor-limited rate is
// ~0.157 s/char, but a clamped scale factor can push the plan down toward the
// absolute 0.06 s/char keystroke floor — both are "hours", not seconds.)
const bigGuard = planKeystrokes(BIG, { seed: 11, targetMs: 10000, breaks: false });
const keystrokeFloorMs = BIG_netChars * 0.06 * 1000;
check('targetMs min-possible guard',
  bigGuard.stats.totalMs >= keystrokeFloorMs && bigGuard.stats.totalMs > 3600000,
  'total=' + (bigGuard.stats.totalMs / 60000).toFixed(1) + 'min keystrokeFloor=' +
  (keystrokeFloorMs / 60000).toFixed(1) + 'min (naive 10s expectation beaten by ' +
  Math.round(bigGuard.stats.totalMs / 10000) + 'x)');

// 20. targetMs monotonic
const avgTarget = essayEst.avgMs;
const twoX = planKeystrokes(ESSAY, { seed: 31, targetMs: avgTarget * 2, breaks: false });
const halfX = planKeystrokes(ESSAY, { seed: 31, targetMs: avgTarget * 0.5, breaks: false });
const twoDev = Math.abs(twoX.stats.totalMs - avgTarget * 2) / (avgTarget * 2);
const halfDev = Math.abs(halfX.stats.totalMs - avgTarget * 0.5) / (avgTarget * 0.5);
check('targetMs monotonic and in band',
  twoX.stats.totalMs > halfX.stats.totalMs && twoDev <= 0.15 && halfDev <= 0.15,
  '2x dev=' + (twoDev * 100).toFixed(2) + '% 0.5x dev=' + (halfDev * 100).toFixed(2) + '%');

console.log('\n' + (failures === 0 ? 'ALL CHECKS PASSED' : failures + ' CHECK(S) FAILED'));
process.exit(failures === 0 ? 0 : 1);