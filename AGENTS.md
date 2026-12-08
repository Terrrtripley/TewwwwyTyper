# HumanTyper — project memory

Auto-loaded context for future sessions. Keep this current as the project evolves.

Companion memory files (read these for depth):
- `MEMORY.md` — fuller durable state, architecture, verified facts, test procedure.
- `DECISIONS.md` — ADR-style decision log (why each choice was made).
- `ERRORS.md` — symptom → root cause → fix log + standing pitfalls.

## Git / GitHub

- Repo root is the project folder. `origin` →
  https://github.com/Terrrtripley/TewwwwyTyper, branch `main`.
- `gh` CLI is authenticated as Terrrtripley (keyring, https protocol), so
  plain `git push` works without prompts.
- **Push after every work session:** `git add -A && git commit -m "…" &&
  git push origin main`. The repo holds research/, extension/, and all memory
  docs (AGENTS/MEMORY/DECISIONS/ERRORS/PROGRESS).

## What this project is

TewwwwyTyper (repo/project name: HumanTyper) types a pasted essay into a
**Google Doc like a human** (natural keystroke timing, typos + self-corrections,
paragraph pauses) so the Doc's version history looks like real writing, not one
paste-shaped block. Scoped to Google Docs; captcha/anti-bot ecosystems out of
scope. Since v0.3.0 the extension brands itself **TewwwwyTyper**; the default
target is the **current tab** and the start button says **Start**.

Two artifacts live here:
- `research/` — the science: how humans type, what gets flagged, the Docs
  revision-log data model, quantitative models + Monte Carlo sim, a field
  playbook, and the running log `PROGRESS.md`.
- `extension/` — the product: a Chrome MV3 extension that does the typing.

## Architecture (extension/)

- `engine/typing-engine.js` (`HTEngine.planKeystrokes(text, config)`) — pure-JS
  planner: ex-Gaussian IKI + 60 ms floor, pause mixture, target-WPM motor solve,
  Recipe A word-slips (adjacent-key sub / doubled / dropped, hesitation +
  backspace divergent tail + retype), random fumble bursts, clause/sentence/
  paragraph pauses, idle breaks, wordByWord grouping, seeded determinism.
  **`config.targetMs`** (wall-clock total) overrides wpm via a post-planning
  delay warp; **`HTEngine.estimateTimes(text)`** auto-computes natural time
  (≈45 WPM), recommended band (85–115%) and min possible time (0.175 s/char);
  **`wpmForTime(chars, ms)`** for the WPM-equivalent readout.
- `engine/docs-input.js` (`HTInput`) — Docs event dispatch: findEditor /
  focusEditor / calibrate / typeChar / typeText / backspace / enter / pressKey /
  readText / waitForText, over 8 input-event strategies (S1–S8).
- `content/content.js` — run loop with **virtual-clock pacing** (steps are due
  at `clockStart + Σ delayMs`; sleep until due so per-step overhead doesn't
  accumulate) + popup message protocol.
- `popup/` — paste box, settings (**target finish time** slider: auto natural
  time, recommended 85–115% zone on the track, fastest-possible floor, live
  ±15% band readout; typo/word-by-word/breaks/seed), progress, pause/resume/stop.
- `tests/test-engine.js` — Node harness, 45 checks (all pass).
- `tests/popup-test.html` — real popup.html in an iframe + chrome.* shim, 28 checks.
- `tests/mock-docs.html` — local mock of the Docs event surface for injection tests.

## Field-verified facts (live Doc, 2026-12-08) — do not re-derive

- **Working input strategies:** S2 (beforeinput+input), S3, S6, S8. Driver is
  **beforeinput**. Failing: S1 (execCommand), S4, S5, S7. Default/provisional =
  **S2**.
- **`DOCS_modelChunk` is a stale load-time snapshot** on current Docs: it never
  rewrites during a session, and typed text is NOT in innerText/innerHTML of the
  top doc or the editor iframe (renders on the Kix canvas). So readText-based
  detection is unreliable → calibration falls back to S2 (`detected:false`) and
  always backspaces its own sentinels.
- **Paragraph breaks** require a full Enter key sequence (keydown+keypress+
  keyup); `beforeinput insertParagraph` alone is NOT honored. `enter()` defaults
  to the key sequence.
- Select-all (Meta+A) + Backspace via synthetic events works for cleaning.
- Docs enforces **Trusted Types** on `script.src`; inject via a
  `trustedTypes.createPolicy(...)` wrapper when testing by script tag.

## Market context

- **dripwriter.com** = website (OAuth + server-side Docs API insertion, word
  chunks, background). Text enters *outside the editor* → flaggable by Process
  Feedback.
- **dripwriter.org (Origin)** = free extension analogue (caret-verified,
  char-by-char, 8-strategy test). We follow the extension route: text enters
  through the editor, no OAuth, no outside-editor signature.

## How to test

- Engine: `node extension/tests/test-engine.js` (45 checks).
- Popup UI: serve `extension/` over HTTP, open `tests/popup-test.html`, read
  `window.__TEST_RESULTS` (28 checks).
- Input layer / end-to-end: serve `extension/` over HTTP; open a live Doc in the
  user's Brave via the opencode browser extension (browse MCP); **inject the
  engine sources by eval** (script-src/fetch from the https page to localhost
  hangs — E12); run the executor loop; verify by screenshot (no reliable
  in-page read).

## Open next steps

- Load as a real unpacked extension in Brave and debug popup↔content wiring
  (needs a human — the browse toolset can't open chrome://extensions).
- Pause/resume from midpoint; Firefox manifest variant; "type into any website"
  universal engine (Dripwriter Origin v3 style).