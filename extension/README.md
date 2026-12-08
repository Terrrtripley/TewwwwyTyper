# TewwwwyTyper — browser extension

> Repo/project name stays **HumanTyper**; the extension brands itself
> **TewwwwyTyper** as of v0.3.0 (manifest name, popup logo).

Paste an essay. It types into Google Docs **like a human**: natural ex-Gaussian
keystroke timing, clause/paragraph pauses, typos with immediate corrections,
idle breaks — so the Doc's version history looks like real writing over time,
not one paste-shaped block.

Built on the HumanTyper research (`../research/`): the typing model is ported
from the calibrated Monte Carlo simulation (`research/simulations/simulate.py`,
validated against Dhakal et al. CHI 2018, 136M keystrokes), and the Docs input
layer follows the field-tested canvas playbook (`research/05-canvas-worksheet-playbook.md`).

## How it works

```
popup (paste essay + settings)
   │  chrome.tabs.sendMessage {ht-start, text, config}
   ▼
content/content.js  (top frame of docs.google.com/document/*)
   │  HTEngine.planKeystrokes(text, config) → timed step plan
   │  run loop: sleep(delayMs) → dispatch op
   ▼
engine/docs-input.js  (HTInput)
   │  calibrate(): discovers which synthetic input-event strategy
   │  the live Google Docs editor accepts (8 strategies, sentinel-verified)
   │  typeChar / backspace / enter → events into the Docs hidden textarea
   ▼
Google Docs Kix editor → OT ops → /save bundles → version history
```

Key design points:

- **Nothing is hardcoded about Docs' event handling.** `HTInput.calibrate()`
  tries 8 input-event strategies (execCommand insertText, beforeinput+input,
  keydown+keypress+input, keydown-only, input-only, beforeinput-only,
  composition, paste), verifies each with a sentinel read back through
  `DOCS_modelChunk`, and caches the winner. Google can change what the editor
  accepts; the extension re-discovers it at runtime.
- **Text enters through the editor**, keystroke by keystroke — not through the
  Docs API. This matters: API-inserted text carries an "outside the editor"
  provenance that detection tools (e.g. Process Feedback) can count. Keystrokes
  through the Kix editor produce editor-native ops.
- **The plan is deterministic given a seed**, so a run can be reproduced, and
  pause/stop/resume stays consistent.
- **No Google login is mediated by the extension.** It rides the browser's
  existing docs.google.com session. (Contrast: dripwriter.com is a website that
  OAuth-connects to your account and inserts via the Docs API — easier to build,
  but leaves the outside-editor signature.)

## Install (developer mode)

1. Open `chrome://extensions` (or `brave://extensions`, `edge://extensions`).
2. Toggle **Developer mode** (top right).
3. **Load unpacked** → select this `extension/` folder.
4. Pin the icon, open any Google Doc (or let the popup create one).

## Use

1. Click the TewwwwyTyper icon.
2. Paste your essay into the box.
3. By default it types into the **current tab** (you must already have a Doc
   open and be the editor of it); pick **New Google Doc** to have the popup
   open one and wait for the editor.
4. Adjust settings if you want (see below) — most importantly the **target
   finish time** slider, which defaults to the essay's auto-estimated natural
   time — then **Start**.
5. Watch the progress bar; **Pause/Resume/Stop** work mid-run.
6. When done, the Doc contains your text with a lived-in version history.

## Settings

| Setting | Default | Meaning |
|---|---|---|
| Target finish time | auto (natural time) | **Wall-clock constraint, not WPM.** On paste the popup estimates the essay's natural time (≈45 WPM average human transcription speed) and defaults the target to it. The slider spans [fastest possible, 2× natural]; the recommended zone (85–115% of natural) is marked on the track with a marker at the current target. The run lands within **±15%** of the target (100 min target → finishes between 85 and 115 min). |
| Typos & corrections | 3.5% | Correction events per output char. Word-level slips (adjacent-key subs, doubled/dropped letters) with hesitation + backspace + retype, plus fumble bursts. Keeps KSPC in the human band (1.10–1.24). |
| Word-by-word chunks | off | Group keystrokes into word chunks — matches how playback analyzers bucket edits; "stricter" mode. |
| Idle breaks | on | On long runs, inserts 3–15 s idle pauses every ~55 s of active typing. |
| Seed | random | Deterministic RNG seed. Same seed + same text = identical keystroke plan. |

### Time constraints (v0.2.0)

Speed is set as a **wall-clock finish time**, never as WPM:

- **Natural time** is auto-computed per essay: net chars at ≈45 WPM average
  human transcription speed (`HTEngine.estimateTimes`).
- **Recommended band**: 85%–115% of natural time, drawn on the slider track.
- **Target finish time**: your chosen wall-clock total. The engine warps the
  plan's delays so the whole run lands on it; the run is allowed to finish
  anywhere in ±15% of it.
- **Fastest possible**: a hard floor of 0.175 s per net char (the engine's
  measured motor-floor rate plus margin), absolute minimum 3 s. A 10,000-word
  essay cannot finish in seconds — its floor is hours.
- The old WPM mode still exists inside the engine (`config.wpm`) for tests and
  field snippets; the popup no longer exposes it. The stored preference is a
  *ratio* of target to natural time, so a tweak survives essay changes.

## Timing model (research-grounded)

- Inter-keystroke intervals: **ex-Gaussian** (μ=0.6m, σ=0.18m, τ=0.4m) with a
  hard **60 ms floor** — Dhakal 2018's physiological limit.
- Pause mixture: 60% word/clause (0.3–1.2 s), 30% propositional (1.2–3 s),
  10% deep (3–15 s); ~18% of session time is non-motor pause.
- Clause bursts split at commas (0.5–1.2 s between clauses); sentence ends get
  0.4–1.1 s, 25% chance of a 1.2–2.5 s contemplative pause; paragraph breaks
  2.2–4 s.
- Corrections: ~1 word-slip per 30 chars (capped 5/paragraph), Recipe A —
  type the wrong word, hesitate 0.3–0.8 s, backspace the divergent tail, retype.
- The motor mean is solved so the session lands on the target WPM after
  pause and correction overhead — the *net* rate is what you set.
- **Time-constraint warp**: with `config.targetMs` set, every delay is scaled
  after planning so the plan's total lands on the requested wall-clock total
  (the 60 ms motor floor is preserved; enter/pause clamp at 0). The run loop
  then paces steps against a **virtual clock** (`clockStart + Σ delayMs`), so
  per-step timer/dispatch overhead is absorbed by the next step instead of
  accumulating — measured drift on a live Doc: 0.03% vs plan, 0.86% vs target.

## Field-testing without installing

The engine and input layer are plain scripts; you can inject them into a live
Doc from DevTools (or an automation harness) without the extension:

1. Open a Google Doc where you have edit access.
2. In DevTools console, paste the contents of `engine/typing-engine.js`, then
   `engine/docs-input.js`.
3. Run the calibration + sentinel test:

```js
(async () => {
  const cal = await HTInput.calibrate({ force: true });
  HTInput.focusEditor();
  await HTInput.typeText('HT FIELD TEST 12345. Hello, human typing test.\nSecond paragraph.', { delayMs: 80 });
  const ok = await HTInput.waitForText('HT FIELD TEST 12345', 12000);
  console.log({ cal, ok, tail: HTInput.readText().slice(-120) });
})();
```

4. To type a full plan manually:

```js
const plan = HTEngine.planKeystrokes('Your essay here.\n\nSecond paragraph.', { wpm: 45, seed: 42 });
for (const s of plan.steps) {
  await new Promise(r => setTimeout(r, s.delayMs));
  if (s.op === 'type') for (const ch of s.data) HTInput.typeChar(ch);
  else if (s.op === 'backspace') HTInput.backspace(s.data);
  else if (s.op === 'enter') HTInput.enter();
}
```

## Files

```
extension/
  manifest.json          MV3 manifest
  popup/                 popup UI (paste box, settings, progress)
  content/content.js     run loop + message handling (top frame)
  engine/typing-engine.js  pure-JS humanized typing model (HTEngine)
  engine/docs-input.js     Docs editor event dispatch + calibration (HTInput)
  tools/make_icons.py    icon generator
  icons/                 16/48/128 png
```

## Field-verified on real Google Docs (2026-12-08)

Tested end-to-end on a live Doc (`1zr3ARaPrmTdog5TJ6ZLo4O9Ta-W1NmwVPEJ8irbYFbc`)
by injecting the two engine scripts and running the executor:

- **Working input strategies** (marker test, one screenshot): **S2**
  (beforeinput+input), S3 (keydown+keypress+input), S6 (beforeinput only),
  S8 (paste). Failing: S1 (execCommand), S4 (keydown+keyup), S5 (input only),
  S7 (composition). The driver is **beforeinput**, so the default/provisional
  strategy is **S2**.
- **`DOCS_modelChunk` is a stale load-time snapshot** on current Docs: it never
  rewrote during an active session, and the typed text is not in
  innerText/innerHTML of the top doc or the editor iframe (it renders on the Kix
  canvas). So readText-based detection is unreliable; calibration falls back to
  the known-good S2 (`detected:false`) instead of returning null, and always
  backspaces its own sentinels so the doc stays clean.
- **Paragraph breaks** need a full Enter key sequence (keydown+keypress+keyup);
  `beforeinput insertParagraph` alone is not honored. `enter()` now defaults to
  the key sequence.
- **End-to-end**: a two-paragraph essay typed with ex-Gaussian timing, clause/
  paragraph pauses, and 7 word-slips (`brown->browh`, `paragraph->paragrapg`,
  `pause->paus`, …) that were each hesitation + backspace + retype; the final
  doc contained the correct text on two paragraphs.
- Select-all (Meta+A) + Backspace via synthetic events works for cleaning.

## Known limits / next steps

- Final verification is visual (screenshot) or a Draftback replay; there is no
  reliable instant in-page read of the typed text on current Docs.
- Calibration costs ~0.6–2 s per strategy tried and always falls back to S2 on
  current Docs; it is a refinement, not a requirement.
- No mid-run text editing: Stop, fix the essay, restart (progress is char-count
  based).
- Works in Chrome/Edge/Brave (MV3). Firefox needs a manifest tweak
  (`browser_specific_settings`).