'use strict';

/*
 * typing-engine.js
 * Classic-script MV3 keystroke planner. No imports, no DOM, no dependencies.
 *
 * Calibration sources:
 *  - Dhakal et al. 2018 CHI: ex-Gaussian inter-key interval model and 60 ms floor.
 *  - simulate.py: pause mixture, target-WPM motor-mean solve, typo budget.
 *  - Field-tested Docs runner: word-slip Recipe A, clause/sentence/paragraph pauses,
 *    backspace speed, idle-break accounting.
 */

// Exact QWERTY adjacency map from the field-tested runner / research calibration.
const ADJACENTS = {
  a: 'qwsz',
  b: 'vghn',
  c: 'xdfv',
  d: 'ersfcx',
  e: 'wrsd',
  f: 'rtgdcv',
  g: 'tyfhb',
  h: 'yugjn',
  i: 'uojk',
  j: 'uihkmn',
  k: 'iojlm',
  l: 'opk',
  m: 'njk',
  n: 'bhjm',
  o: 'ipkl',
  p: 'ol',
  q: 'wsa',
  r: 'etdfg',
  s: 'awdexz',
  t: 'rygfh',
  u: 'yiojh',
  v: 'cfgb',
  w: 'qeads',
  x: 'zsdc',
  y: 'tughb',
  z: 'asx'
};

// simulate.py: time budget reserved for pause-mixture events.
const PAUSE_TIME_FRACTION = 0.18;

// simulate.py: short/medium/long pause mixture mean in seconds.
const PAUSE_MEAN = 0.60 * 0.75 + 0.30 * 2.10 + 0.10 * 9.00; // 1.98 s

// Dhakal 2018 CHI / field runner: hard reaction-time floor for IKI and backspaces.
const MIN_IKI = 0.060;

// Field-tested runner: motor mean is never allowed below this value.
const MOTOR_FLOOR = 0.075;

// Field-tested runner: backspaces run at 0.7x normal motor speed.
const BACKSPACE_SPEED = 0.7;

// Field-tested runner Recipe A: slip kinds cycle in this order.
const SLIP_KINDS = ['sub', 'dbl', 'drop'];

// Research defaults from simulate.py / field-tested runner.
const DEFAULT_WPM = 45;
const DEFAULT_TYPO_RATE = 0.035;
const DEFAULT_SPEED_VARIANCE = 30;
const DEFAULT_BREAK_FREQUENCY_SECONDS = 55;
const DEFAULT_MAX_SLIPS_PER_PARAGRAPH = 5;

// Wall-clock target mode (targetMs). Calibrated against field runs: at the
// wpm=150 clamp the plan actually lands at 1.91-2.50x the nominal budget, i.e.
// 0.153-0.170 s per net char is the engine's true minimum. 0.175 s/char includes
// that floor plus margin; the absolute floor covers very short essays.
const AVG_WPM = 45;
const MAX_WPM = 150;
const TIME_BAND = 0.15;
const MIN_SEC_PER_CHAR = 0.175;
const MIN_TARGET_MS = 3000;

// Calibration fixture: about 1,000 characters, 3 paragraphs, commas, long words,
// varied sentence lengths. Used only by selfTest().
const SAMPLE_ESSAY = [
  'Writing well is rarely a matter of inspiration arriving on schedule. It is usually the result of ordinary attention, patient revision, and a willingness to read the same sentence twice. A first draft can be messy, because the mind moves faster than the hand. A blank page is not a test of character, only a place to begin.',
  'Clear prose is built from small decisions that disappear into the final rhythm. A careful writer learns to hear the sentence as a reader would, noticing where the emphasis falls and where the thought begins to drift. The useful habit is to slow down, notice the choices on the page, and let the language settle before making another change. The work is not to sound clever, but to be understood. When a paragraph feels heavy, cut one sentence and read the rest aloud.',
  'Revision is not a punishment, and a draft is not a verdict. Read the paragraph once for shape, then again for detail. If a sentence stumbles, the problem may be ordinary clutter rather than a missing idea. Keep the useful parts, remove the noise, and trust the reader to follow a clean line of thought.'
].join('\n');

// ---------------------------------------------------------------------------
// Small numeric / RNG helpers
// ---------------------------------------------------------------------------

// Mulberry32 PRNG. Deterministic for the same unsigned 32-bit seed.
function mulberry32(seed) {
  let a = seed >>> 0;
  return function rng() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Box-Muller Gaussian helper.
function gauss(mean, sd, rng) {
  let u = rng();
  while (u <= Number.EPSILON) u = rng();
  const v = rng();
  return mean + sd * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

// simulate.py: exponential component of the ex-Gaussian IKI model.
function expMean(mean, rng) {
  let u = rng();
  while (u <= Number.EPSILON) u = rng();
  return -mean * Math.log(u);
}

function uniform(a, b, rng) {
  return a + (b - a) * rng();
}

function weightedChoice(pairs, rng) {
  let total = 0;
  for (let i = 0; i < pairs.length; i++) total += pairs[i][1];
  let r = rng() * total;
  for (let i = 0; i < pairs.length; i++) {
    r -= pairs[i][1];
    if (r < 0) return pairs[i][0];
  }
  return pairs[pairs.length - 1][0];
}

// Included for parity with the research helper set; currently not used by the plan.
function lognormalMean(mean, sigma, rng) {
  return Math.exp(gauss(Math.log(mean) - 0.5 * sigma * sigma, sigma, rng));
}

function clamp(value, min, max) {
  return value < min ? min : value > max ? max : value;
}

function finiteNumber(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

// ---------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------

function normalizeConfig(config) {
  const c = config || {};

  const wpm = clamp(finiteNumber(c.wpm, DEFAULT_WPM), 20, 150);
  const typoRate = clamp(finiteNumber(c.typoRate, DEFAULT_TYPO_RATE), 0, 0.10);
  const speedVariance = clamp(finiteNumber(c.speedVariance, DEFAULT_SPEED_VARIANCE), 0, 80);
  const wordByWord = !!c.wordByWord;
  const breaks = c.breaks === undefined ? true : !!c.breaks;
  const breakFrequencySeconds = clamp(
    finiteNumber(c.breakFrequencySeconds, DEFAULT_BREAK_FREQUENCY_SECONDS),
    10,
    600
  );
  const maxSlipsPerParagraph = Math.max(
    0,
    Math.floor(finiteNumber(c.maxSlipsPerParagraph, DEFAULT_MAX_SLIPS_PER_PARAGRAPH))
  );

  // Wall-clock mode. Only a positive finite number enables it; anything else
  // (missing, null, 0, negative, NaN) leaves the engine in pure wpm mode.
  const requestedTargetMs = Number(c.targetMs);
  const targetMs =
    Number.isFinite(requestedTargetMs) && requestedTargetMs > 0 ? requestedTargetMs : null;

  let seed;
  if (c.seed !== undefined && c.seed !== null && Number.isFinite(Number(c.seed))) {
    seed = Number(c.seed) >>> 0;
  } else {
    seed = ((Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0);
  }

  return {
    wpm,
    seed,
    typoRate,
    speedVariance,
    wordByWord,
    breaks,
    breakFrequencySeconds,
    maxSlipsPerParagraph,
    targetMs
  };
}

// ---------------------------------------------------------------------------
// Time-budget estimation helpers
// ---------------------------------------------------------------------------

// Auto-estimate: how long this text "should" take, in wall-clock ms, at the
// average human transcription rate, plus the engine's true minimum.
function estimateTimes(text) {
  const source = String(text == null ? '' : text);
  const netChars = source.split('\n').join('').length;
  const trimmed = source.trim();
  const words = trimmed ? trimmed.split(/\s+/).length : 0;
  const avgMs = netChars * (12 / AVG_WPM) * 1000;
  const minPossibleMs = Math.max(netChars * MIN_SEC_PER_CHAR * 1000, MIN_TARGET_MS);
  return {
    netChars,
    words,
    avgMs,
    minRecMs: avgMs * (1 - TIME_BAND),
    maxRecMs: avgMs * (1 + TIME_BAND),
    minPossibleMs,
    avgWpm: AVG_WPM,
    maxWpm: MAX_WPM,
    band: TIME_BAND
  };
}

// Inverse of the planner's time model: the net WPM implied by finishing
// netChars in targetMs. Returns 0 for any degenerate input.
function wpmForTime(netChars, targetMs) {
  const chars = Number(netChars);
  const ms = Number(targetMs);
  if (!Number.isFinite(chars) || !Number.isFinite(ms)) return 0;
  if (ms <= 0 || chars <= 0) return 0;
  return (chars * 12000) / ms;
}

// ---------------------------------------------------------------------------
// Ex-Gaussian IKI sampler
// ---------------------------------------------------------------------------

// Dhakal 2018 CHI parameters: mu = 0.60*motor, sigma = 0.18*motor, tau = 0.40*motor.
// Rejection sampling enforces the 60 ms research floor.
function sampleExGaussian(motorMean, rng, speedScale) {
  const scale = speedScale === undefined ? 1 : speedScale;
  const mm = motorMean * scale;
  const mu = 0.60 * mm;
  const sigma = 0.18 * mm;
  const tau = 0.40 * mm;

  for (let i = 0; i < 200; i++) {
    const x = gauss(mu, sigma, rng) + expMean(tau, rng);
    if (x >= MIN_IKI) return x;
  }
  return MIN_IKI;
}

// ---------------------------------------------------------------------------
// Word-slip candidate selection and wrong-word construction
// ---------------------------------------------------------------------------

// Slip edit position is intentionally biased toward the end of the word
// (last letter 75%, penultimate 25%). The research band for KSPC is sensitive
// to where the first mismatch occurs; this late bias is the calibrated choice.
function pickSlipIndex(wordLength, rng) {
  const idx = rng() < 0.75 ? wordLength - 1 : wordLength - 2;
  return Math.max(1, idx);
}

function makeWrongWord(word, kind, rng) {
  const i = pickSlipIndex(word.length, rng);

  if (kind === 'sub') {
    const from = word[i];
    const adj = ADJACENTS[from] || '';
    if (!adj) return null;
    const to = adj[Math.floor(rng() * adj.length)];
    return word.slice(0, i) + to + word.slice(i + 1);
  }

  if (kind === 'dbl') {
    return word.slice(0, i + 1) + word[i] + word.slice(i + 1);
  }

  if (kind === 'drop') {
    return word.slice(0, i) + word.slice(i + 1);
  }

  return null;
}

// Recipe A: try the selected kind first, then rotate through the other kinds.
// Up to 8 positions per kind are attempted as required by the calibration.
function makeSlipWord(word, startKind, rng) {
  for (let kindOffset = 0; kindOffset < 3; kindOffset++) {
    const kind = SLIP_KINDS[(startKind + kindOffset) % 3];
    for (let attempt = 0; attempt < 8; attempt++) {
      const wrong = makeWrongWord(word, kind, rng);
      if (wrong && wrong !== word && /^[A-Za-z]+$/.test(wrong)) {
        return { word, wrong, kind };
      }
    }
  }
  return null;
}

function findCandidateWords(paragraph) {
  const result = [];
  const re = /[A-Za-z]+/g;
  let firstStart = -1;
  let match;

  while ((match = re.exec(paragraph)) !== null) {
    if (firstStart === -1) firstStart = match.index;

    const word = match[0];
    const before = match.index > 0 ? paragraph[match.index - 1] : '';
    const after = paragraph[match.index + word.length] || '';

    if (
      match.index !== firstStart &&
      word.length >= 5 &&
      word === word.toLowerCase() &&
      /^[A-Za-z]+$/.test(word) &&
      before !== '-' &&
      after !== '-'
    ) {
      result.push({ start: match.index, word });
    }
  }

  return result;
}

function buildSlipsForParagraph(paragraph, maxSlips, rng, netParagraphStart) {
  const candidates = findCandidateWords(paragraph);
  if (candidates.length === 0) return [];

  const len = paragraph.length;
  let slipTarget = 0;
  if (len >= 60) {
    slipTarget = Math.min(maxSlips, Math.round(len / 30));
  } else if (len >= 40) {
    slipTarget = Math.min(maxSlips, 1);
  }
  if (slipTarget <= 0) return [];

  const selected = [];
  const usedStarts = new Set();

  for (let j = 0; j < slipTarget; j++) {
    let idx = Math.floor(((j + 0.5) * candidates.length) / slipTarget);
    idx = clamp(idx, 0, candidates.length - 1);
    let candidate = candidates[idx];

    if (usedStarts.has(candidate.start)) {
      let found = null;
      for (let step = 1; step < candidates.length && !found; step++) {
        const afterIdx = idx + step;
        if (afterIdx < candidates.length && !usedStarts.has(candidates[afterIdx].start)) {
          found = candidates[afterIdx];
        }
        if (!found) {
          const beforeIdx = idx - step;
          if (beforeIdx >= 0 && !usedStarts.has(candidates[beforeIdx].start)) {
            found = candidates[beforeIdx];
          }
        }
      }
      candidate = found;
    }

    if (!candidate) continue;
    usedStarts.add(candidate.start);

    const slip = makeSlipWord(candidate.word, j, rng);
    if (!slip) continue;

    selected.push({
      start: candidate.start,
      end: candidate.start + candidate.word.length,
      word: candidate.word,
      wrong: slip.wrong,
      kind: slip.kind,
      atCharIndex: netParagraphStart + candidate.start
    });
  }

  selected.sort((a, b) => a.start - b.start);
  return selected;
}

// ---------------------------------------------------------------------------
// wordByWord grouping
// ---------------------------------------------------------------------------

function groupTypeSteps(steps, rng) {
  const out = [];
  let buffer = null;

  function flush() {
    if (!buffer) return;
    const extraMs = uniform(0.05, 0.25, rng) * 1000;
    out.push({
      delayMs: Math.max(60, Math.round(buffer.delayMs + extraMs)),
      op: 'type',
      data: buffer.data
    });
    buffer = null;
  }

  for (let i = 0; i < steps.length; i++) {
    const step = steps[i];

    if (step.op === 'type') {
      if (!buffer) buffer = { delayMs: 0, data: '' };
      buffer.delayMs += step.delayMs;
      buffer.data += step.data;

      // A word chunk ends immediately after any whitespace. This guarantees
      // that no chunk contains a space inside a letter run.
      if (/\s$/.test(buffer.data)) flush();
    } else {
      flush();
      out.push(step);
    }
  }

  flush();
  return out;
}

// ---------------------------------------------------------------------------
// Public planner
// ---------------------------------------------------------------------------

function planKeystrokes(text, config) {
  const source = String(text == null ? '' : text);
  const cfg = normalizeConfig(config);
  const rng = mulberry32(cfg.seed);

  const netCharsAll = source.split('\n').join('').length;
  const useTarget = cfg.targetMs !== null && cfg.targetMs > 0 && netCharsAll > 0;

  // wpm mode: 1 WPM = 5 chars/min => 12/wpm seconds per char. targetMs mode
  // divides the requested wall-clock budget across the net (newline-free) chars
  // so the motor solve is sized for that per-char budget instead.
  const target = useTarget ? cfg.targetMs / 1000 / netCharsAll : 12 / cfg.wpm;
  const pPause = Math.min(0.15, (PAUSE_TIME_FRACTION * target) / PAUSE_MEAN);

  // simulate.py target-WPM motor solve.
  let motorMean =
    (target * (1 - PAUSE_TIME_FRACTION) - cfg.typoRate * 0.65) /
    (1 + 4.0 * cfg.typoRate);
  motorMean = Math.max(motorMean, MOTOR_FLOOR);

  const paragraphs = source.split('\n');
  const steps = [];
  const slipLog = [];

  let activeTime = 0;
  let pendingPause = 0;
  let typedInClause = 0;
  let docChars = [];
  let paragraphNetStart = 0;

  function checkBreak() {
    if (!cfg.breaks) return;
    if (activeTime >= cfg.breakFrequencySeconds) {
      const pauseSeconds = uniform(3, 15, rng);
      steps.push({ delayMs: Math.max(0, Math.round(pauseSeconds * 1000)), op: 'pause' });
      activeTime = 0;
    }
  }

  function emitType(ch, delaySeconds) {
    const delayMs = Math.max(60, Math.round(delaySeconds * 1000));
    steps.push({ delayMs, op: 'type', data: ch });

    // Break accounting uses the research convention: delay time plus a
    // 0.1 s per-typed-character motor estimate.
    activeTime += delayMs / 1000 + 0.1;
    typedInClause++;
    docChars.push(ch);
    checkBreak();
  }

  function emitBackspace(count, delaySeconds) {
    if (count <= 0) return;
    const delayMs = Math.max(60, Math.round(delaySeconds * 1000));
    steps.push({ delayMs, op: 'backspace', data: count });

    activeTime += delayMs / 1000;

    const remove = Math.min(count, docChars.length);
    if (remove > 0) docChars.splice(docChars.length - remove, remove);
    typedInClause = Math.max(0, typedInClause - count);
    checkBreak();
  }

  function emitEnter(delaySeconds) {
    const delayMs = Math.max(0, Math.round(delaySeconds * 1000));
    steps.push({ delayMs, op: 'enter' });
    activeTime += delayMs / 1000;
    checkBreak();
  }

  function emitPause(delaySeconds) {
    steps.push({ delayMs: Math.max(0, Math.round(delaySeconds * 1000)), op: 'pause' });
  }

  function sampleCharDelay(motorForClause, includePause) {
    let delay = sampleExGaussian(motorForClause, rng, 1);

    if (includePause && rng() < pPause) {
      const r = rng();
      if (r < 0.60) {
        delay += uniform(0.3, 1.2, rng);
      } else if (r < 0.90) {
        delay += uniform(1.2, 3.0, rng);
      } else {
        delay += uniform(3.0, 15.0, rng);
      }
    }

    return delay;
  }

  function typeNatural(ch, motorForClause, extraPause, includePause) {
    const delay = (extraPause || 0) + sampleCharDelay(motorForClause, includePause !== false);
    emitType(ch, delay);
  }

  function backspaceDelay(count, motorForClause, extraPause) {
    let delay = extraPause || 0;
    for (let i = 0; i < count; i++) {
      delay += sampleExGaussian(motorForClause, rng, BACKSPACE_SPEED);
    }
    return delay;
  }

  // Random fumble-and-retape burst. These fire only outside word-slip spans.
  function runRandomBurst(motorForClause) {
    if (typedInClause <= 0) return;
    if (rng() >= cfg.typoRate) return;

    const requested = weightedChoice(
      [
        [1, 0.28],
        [2, 0.30],
        [3, 0.22],
        [4, 0.20]
      ],
      rng
    );

    const d = Math.max(1, Math.min(requested, typedInClause));
    const tail = docChars.slice(docChars.length - d);

    const hesitation = uniform(0.2, 1.0, rng);
    const bsDelay = backspaceDelay(d, motorForClause, hesitation);

    emitBackspace(d, bsDelay);

    for (let i = 0; i < tail.length; i++) {
      typeNatural(tail[i], motorForClause, 0, true);
    }
  }

  // Recipe A execution at a selected word.
  function runSlip(slip, motorForClause) {
    const correct = slip.word;
    const wrong = slip.wrong;

    // Type the wrong word with normal per-character timing.
    for (let i = 0; i < wrong.length; i++) {
      let extra = 0;
      if (i === 0) {
        extra = pendingPause;
        pendingPause = 0;
      }
      typeNatural(wrong[i], motorForClause, extra, true);
    }

    const hesitation = uniform(0.3, 0.8, rng);

    let firstDiff = 0;
    while (
      firstDiff < correct.length &&
      firstDiff < wrong.length &&
      correct[firstDiff] === wrong[firstDiff]
    ) {
      firstDiff++;
    }

    const backspaces = wrong.length - firstDiff;

    if (backspaces > 0) {
      const bsDelay = backspaceDelay(backspaces, motorForClause, hesitation);
      emitBackspace(backspaces, bsDelay);
    } else {
      pendingPause += hesitation;
    }

    if (firstDiff < correct.length) {
      for (let i = firstDiff; i < correct.length; i++) {
        let extra = 0;
        if (i === firstDiff) {
          extra = pendingPause;
          pendingPause = 0;
        }
        typeNatural(correct[i], motorForClause, extra, true);
      }
    }

    slipLog.push({
      correct,
      wrong,
      atCharIndex: slip.atCharIndex
    });
  }

  for (let pIndex = 0; pIndex < paragraphs.length; pIndex++) {
    const paragraph = paragraphs[pIndex];

    // Precompute Recipe A slips so burst positions can exclude their spans.
    const paragraphSlips = buildSlipsForParagraph(
      paragraph,
      cfg.maxSlipsPerParagraph,
      rng,
      paragraphNetStart
    );

    const slipByStart = new Map();
    const slipSpans = [];
    for (let i = 0; i < paragraphSlips.length; i++) {
      const slip = paragraphSlips[i];
      slipByStart.set(slip.start, slip);
      slipSpans.push(slip);
    }

    function isInSlipSpan(position) {
      for (let i = 0; i < slipSpans.length; i++) {
        if (position >= slipSpans[i].start && position < slipSpans[i].end) return true;
      }
      return false;
    }

    // Clause split: keep ", " with the preceding clause piece.
    const pieces = [];
    let cursor = 0;
    while (cursor < paragraph.length) {
      const commaSpace = paragraph.indexOf(', ', cursor);
      if (commaSpace === -1) {
        pieces.push({ start: cursor, text: paragraph.slice(cursor) });
        break;
      }
      pieces.push({ start: cursor, text: paragraph.slice(cursor, commaSpace + 2) });
      cursor = commaSpace + 2;
    }

    for (let pieceIndex = 0; pieceIndex < pieces.length; pieceIndex++) {
      const piece = pieces[pieceIndex];

      // Per-clause motor speed jitter from the field-tested runner.
      const clauseMotorMean =
        motorMean * (1 + uniform(-1, 1, rng) * (cfg.speedVariance / 100) * 0.5);

      typedInClause = 0;
      docChars = [];

      let j = 0;
      while (j < piece.text.length) {
        const localIndex = piece.start + j;
        const slip = slipByStart.get(localIndex);

        if (slip) {
          runSlip(slip, clauseMotorMean);
          j += slip.word.length;
          continue;
        }

        if (!isInSlipSpan(localIndex)) {
          runRandomBurst(clauseMotorMean);
        }

        const ch = piece.text[j];
        let extra = pendingPause;
        pendingPause = 0;

        typeNatural(ch, clauseMotorMean, extra, true);

        const nextChar =
          localIndex + 1 < paragraph.length ? paragraph[localIndex + 1] : null;

        if (/[.!?]/.test(ch) && (nextChar === null || nextChar === ' ')) {
          pendingPause += uniform(0.4, 1.1, rng);
          if (rng() < 0.25) {
            pendingPause += uniform(1.2, 2.5, rng);
          }
        }

        j++;
      }

      // Extra pause between clause pieces, in addition to normal pPause draws.
      if (pieceIndex < pieces.length - 1) {
        pendingPause += uniform(0.5, 1.2, rng);
      }
    }

    paragraphNetStart += paragraph.length;

    if (pIndex < paragraphs.length - 1) {
      // Paragraph break: the newline itself is not typed. The enter step carries
      // the paragraph pause plus any pending sentence pause.
      const delay = uniform(2.2, 4.0, rng) + pendingPause;
      pendingPause = 0;
      emitEnter(delay);
    }
  }

  if (pendingPause > 0) {
    emitPause(pendingPause);
    pendingPause = 0;
  }

  const finalSteps = cfg.wordByWord ? groupTypeSteps(steps, rng) : steps;

  // Time-constraint warp: scale every delay so the plan lands on the requested
  // wall-clock total. type/backspace keep the 60 ms motor floor; enter/pause
  // clamp at 0. The factor is clamped to a sane range so a degenerate target
  // cannot produce a degenerate plan.
  let timeScale = 1;
  if (useTarget) {
    let measured = 0;
    for (let i = 0; i < finalSteps.length; i++) measured += finalSteps[i].delayMs;
    if (measured > 0) {
      timeScale = clamp(cfg.targetMs / measured, 0.2, 5);
      for (let i = 0; i < finalSteps.length; i++) {
        const s = finalSteps[i];
        const scaled = Math.round(s.delayMs * timeScale);
        s.delayMs =
          s.op === 'type' || s.op === 'backspace'
            ? Math.max(60, scaled)
            : Math.max(0, scaled);
      }
    }
  }

  let totalMs = 0;
  let typedChars = 0;
  let backspacedChars = 0;

  for (let i = 0; i < finalSteps.length; i++) {
    const step = finalSteps[i];
    totalMs += step.delayMs;

    if (step.op === 'type') {
      typedChars += step.data.length;
    } else if (step.op === 'backspace') {
      backspacedChars += step.data;
    }
  }

  const keystrokes = typedChars + backspacedChars;
  const kspc = netCharsAll > 0 ? keystrokes / netCharsAll : 0;

  return {
    steps: finalSteps,
    stats: {
      // Convention chosen here: totalMs is the exact sum of step delayMs only.
      // The delayMs values already contain the per-character motor IKIs, so no
      // second 0.1 s/char term is added to totalMs. The 0.1 s/char estimate is
      // used only for idle-break active-time accounting, as specified.
      totalMs,
      netChars: netCharsAll,
      keystrokes,
      kspc,
      targetMs: useTarget ? cfg.targetMs : null,
      timeScale,
      slipCount: slipLog.length,
      slipLog
    }
  };
}

// ---------------------------------------------------------------------------
// Self-test
// ---------------------------------------------------------------------------

function selfTest() {
  const checks = [];
  const seed = 0x5eed1234;
  const newlineCount = (SAMPLE_ESSAY.match(/\n/g) || []).length;
  const expectedNetChars = SAMPLE_ESSAY.length - newlineCount;

  function add(name, ok, detail) {
    checks.push({ name, ok: !!ok, detail: String(detail) });
  }

  let plan;
  let planAgain;

  try {
    plan = planKeystrokes(SAMPLE_ESSAY, { seed });
    planAgain = planKeystrokes(SAMPLE_ESSAY, { seed });
  } catch (err) {
    add('plan generation', false, err && err.message ? err.message : String(err));
    return { passed: false, checks };
  }

  // 1. Determinism.
  add(
    'determinism',
    JSON.stringify(plan.steps) === JSON.stringify(planAgain.steps),
    `same seed ${seed} produced identical steps JSON`
  );

  // 2. Motor floor for every type/backspace delay.
  const motorSteps = plan.steps.filter((s) => s.op === 'type' || s.op === 'backspace');
  add(
    'type/backspace delay floor',
    motorSteps.every((s) => Number.isInteger(s.delayMs) && s.delayMs >= 60),
    `${motorSteps.length} motor steps checked`
  );

  // 3. Calibrated KSPC range at defaults.
  add(
    'kspc range',
    plan.stats.kspc >= 1.10 && plan.stats.kspc <= 1.24,
    `kspc=${plan.stats.kspc.toFixed(4)}`
  );

  // 4. netChars definition.
  add(
    'netChars',
    plan.stats.netChars === expectedNetChars,
    `expected ${expectedNetChars}, got ${plan.stats.netChars}`
  );

  // 5. Enter steps equal newline count.
  const enterCount = plan.steps.filter((s) => s.op === 'enter').length;
  add(
    'enter count',
    enterCount === newlineCount,
    `expected ${newlineCount}, got ${enterCount}`
  );

  // 6. totalMs calibration. Idle breaks are optional wall-clock additions and
  // are disabled here so this check measures the typing/pause model itself.
  const timedPlan = planKeystrokes(SAMPLE_ESSAY, { seed, wpm: 45, breaks: false });
  const targetMs = expectedNetChars * (12 / 45) * 1000;
  const totalDelta = Math.abs(timedPlan.stats.totalMs - targetMs);
  add(
    'totalMs within 30%',
    totalDelta <= targetMs * 0.30,
    `totalMs=${timedPlan.stats.totalMs}, target=${Math.round(targetMs)} (breaks disabled)`
  );

  // 7. Slip log integrity.
  add(
    'slipLog integrity',
    plan.stats.slipLog.every(
      (entry) =>
        entry.wrong !== entry.correct &&
        /^[A-Za-z]+$/.test(entry.wrong) &&
        /^[A-Za-z]+$/.test(entry.correct)
    ),
    `${plan.stats.slipLog.length} slips checked`
  );

  // 8. No NaN / Infinity in steps or stats.
  const finiteSteps = plan.steps.every((s) => {
    if (!Number.isFinite(s.delayMs)) return false;
    if (s.op === 'backspace') return Number.isInteger(s.data) && s.data > 0;
    if (s.op === 'type') return typeof s.data === 'string' && s.data.length > 0;
    return true;
  });

  const finiteStats =
    Number.isFinite(plan.stats.totalMs) &&
    Number.isFinite(plan.stats.netChars) &&
    Number.isFinite(plan.stats.keystrokes) &&
    Number.isFinite(plan.stats.kspc) &&
    Number.isFinite(plan.stats.slipCount);

  const finiteSlips = plan.stats.slipLog.every((entry) =>
    Number.isFinite(entry.atCharIndex)
  );

  add(
    'no NaN/Infinity',
    finiteSteps && finiteStats && finiteSlips,
    finiteSteps && finiteStats && finiteSlips ? 'all finite' : 'found non-finite value'
  );

  // 9. wordByWord grouping does not split a letter run across a space.
  let groupedPlan;
  try {
    groupedPlan = planKeystrokes(SAMPLE_ESSAY, { seed, wordByWord: true });
  } catch (err) {
    groupedPlan = null;
  }

  const noSplit = !!groupedPlan && groupedPlan.steps.every((s) => {
    if (s.op !== 'type') return true;
    const trimmed = String(s.data).trim();
    return trimmed.length === 0 || !/\s/.test(trimmed);
  });

  add(
    'wordByWord boundaries',
    noSplit,
    groupedPlan
      ? `${groupedPlan.steps.filter((s) => s.op === 'type').length} type chunks checked`
      : 'grouped plan generation failed'
  );

  // 10. targetMs mode lands on the requested wall-clock total.
  // Named wallClockTargetMs (not targetMs) because check 6 already declares a
  // local targetMs in this scope.
  const wallClockTargetMs = 120000;
  const tp = planKeystrokes(SAMPLE_ESSAY, { seed, targetMs: wallClockTargetMs, breaks: false });
  add(
    'targetMs lands within band',
    Math.abs(tp.stats.totalMs - wallClockTargetMs) <= wallClockTargetMs * TIME_BAND,
    `totalMs=${tp.stats.totalMs}, target=${wallClockTargetMs}, scale=${tp.stats.timeScale.toFixed(3)}`
  );

  // 11. targetMs determinism.
  const tp2 = planKeystrokes(SAMPLE_ESSAY, { seed, targetMs: wallClockTargetMs, breaks: false });
  add(
    'targetMs determinism',
    JSON.stringify(tp.steps) === JSON.stringify(tp2.steps),
    'same seed + targetMs produced identical steps'
  );

  // 12. estimateTimes relationships.
  const est = estimateTimes(SAMPLE_ESSAY);
  add(
    'estimateTimes relationships',
    est.minRecMs < est.avgMs &&
      est.maxRecMs > est.avgMs &&
      est.minPossibleMs <= est.minRecMs &&
      est.minPossibleMs >= MIN_TARGET_MS &&
      Math.abs(est.avgMs - expectedNetChars * (12 / AVG_WPM) * 1000) < 1,
    `avg=${Math.round(est.avgMs)} minRec=${Math.round(est.minRecMs)} maxRec=${Math.round(est.maxRecMs)} minPossible=${Math.round(est.minPossibleMs)}`
  );

  return {
    passed: checks.every((check) => check.ok),
    checks
  };
}

// UMD-style footer required by the extension/test harness.
if (typeof module !== 'undefined' && module.exports) module.exports = { planKeystrokes, selfTest, estimateTimes, wpmForTime, SAMPLE_ESSAY, ADJACENTS };
if (typeof window !== 'undefined') window.HTEngine = { planKeystrokes, selfTest, estimateTimes, wpmForTime, SAMPLE_ESSAY, ADJACENTS };