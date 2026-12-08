# MEMORY.md — HumanTyper durable memory

Fuller record than `AGENTS.md` (which is the auto-loaded summary). Update this as
the project evolves. Cross-refs: `DECISIONS.md` (why), `ERRORS.md` (what broke),
`research/PROGRESS.md` (running log), `extension/README.md` (user-facing docs).

## Project

HumanTyper types a pasted essay into a **Google Doc like a human** — natural
keystroke timing, typos with self-corrections, paragraph pauses — so the Doc's
version history reads like real writing over time, not one paste-shaped block.
Scoped to Google Docs; captcha/forum/anti-bot ecosystems out of scope.

Artifacts:
- `research/` — the science (how humans type, what gets flagged, Docs revision-log
  data model, quantitative models + Monte Carlo sim, field playbook, `PROGRESS.md`).
- `extension/` — the product (Chrome MV3 extension that does the typing).
- `AGENTS.md` — auto-loaded project memory summary.

## Current status (2026-12-08, v0.3.0)

- **Rebranded to TewwwwyTyper** (manifest name/default_title, popup logo);
  repo/project name stays HumanTyper. Default target radio = **current tab**;
  primary button says **Start** (was "Start dripping").
- **Time-constraint mode shipped**: settings no longer use WPM — the popup sets
  a wall-clock **target finish time**. On paste it auto-computes the essay's
  natural time (≈45 WPM), shows the recommended band (85–115%) on the slider
  track, a fastest-possible floor (0.175 s/net char, so a 10k-word essay can't
  "finish in 10 s"), and a live ±15% finish band. Engine: `config.targetMs`
  warps all delays to land on the total; `estimateTimes` / `wpmForTime` added.
- **Virtual-clock pacing** in the content run loop (D15): steps sleep until
  their scheduled due time, so per-step overhead doesn't accumulate.
- Engine passes **45 Node checks** (`extension/tests/test-engine.js`).
- Popup UI passes **28 checks** via `tests/popup-test.html` (real popup.html in
  an iframe with a chrome.* shim).
- **Verified in the user's real Brave** through the opencode browser extension
  (browse MCP): engine+input+content.js injected into the provided live Doc;
  two full runs (60 s target) landed the essay correctly; run wall time tracked
  the plan to 0.03% (0.86% vs target). Popup screenshot confirms the new UI.
- NOT yet loaded as a real unpacked extension in a browser (the browse toolset
  can't open chrome://extensions or load unpacked); manifest/popup↔content
  wiring is standard MV3 and was exercised against a shim.

## Architecture (extension/)

- `engine/typing-engine.js` — `HTEngine.planKeystrokes(text, config)` → `{steps, stats}`.
  Pure JS, no DOM. ex-Gaussian IKI + 60 ms floor, pause mixture, target-WPM motor
  solve, Recipe A word-slips, random fumble bursts, clause/sentence/paragraph
  pauses, idle breaks, wordByWord grouping, seeded determinism (mulberry32).
  **`config.targetMs`** (wall-clock total) overrides wpm: a post-planning warp
  scales every delay to land on the target (60 ms floor preserved).
  **`HTEngine.estimateTimes(text)`** → `{netChars, words, avgMs, minRecMs,
  maxRecMs, minPossibleMs, avgWpm, maxWpm, band}`; **`wpmForTime(chars, ms)`**.
  Steps: `{delayMs, op: type|backspace|enter|pause, data?}`.
- `engine/docs-input.js` — `HTInput`: findEditor / focusEditor / calibrate /
  typeChar / typeText / backspace / enter / pressKey / readText / waitForText /
  snapshotInfo. 8 input strategies S1–S8; runtime calibration; default S2.
- `content/content.js` — run loop (**virtual-clock pacing**, D15: steps are due
  at `clockStart + Σ delayMs`; sleep until due; pauses shift the anchor) +
  popup message protocol (ht-ping/ht-start/ht-pause/ht-resume/ht-stop/
  ht-status). Top-frame only.
- `popup/` — paste box, settings (**target finish time** slider with
  recommended-zone track + fastest/slowest labels + natural/recommended/band/
  WPM-equivalent readouts; typo/word-by-word/breaks/seed), progress bar,
  pause/resume/stop. Stores a target/natural *ratio*, not a raw ms value.
- `tests/test-engine.js` — Node harness, 45 checks.
- `tests/popup-test.html` — serves the real popup.html in an iframe with a
  chrome.* shim; 28 checks incl. slider bounds, band math, readConfig output,
  ht-start config capture, ratio stickiness across essay changes.
- `tests/mock-docs.html` — local mock of the Docs event surface (hidden textarea
  in same-origin iframe + DOCS_modelChunk script tag; configurable accepted mode).
- `tests/field-test-snippet.js` — injectable calibrate+type+verify IIFE.

## Field-verified facts (live Doc 1zr3ARaPrmTdog5TJ6ZLo4O9Ta-W1NmwVPEJ8irbYFbc)

- Working input strategies: **S2** (beforeinput+input), S3, S6, S8. Driver is
  **beforeinput**. Failing: S1 (execCommand), S4 (keydown+keyup), S5 (input only),
  S7 (composition). Default/provisional = **S2**.
- `DOCS_modelChunk` is a **stale load-time snapshot**: never rewrites in-session;
  typed text is NOT in innerText/innerHTML of top doc or editor iframe (renders on
  Kix canvas). readText-based detection unreliable → calibration falls back to S2
  (`detected:false`) and always backspaces its own sentinels.
- Paragraph breaks need a **full Enter key sequence** (keydown+keypress+keyup);
  `beforeinput insertParagraph` alone NOT honored. `enter()` defaults to key seq.
- Select-all (Meta+A) + Backspace via synthetic events works for cleaning.
- Docs enforces **Trusted Types** on `script.src`; inject via createPolicy wrapper.
- In-app browser blocks `file://` subresources; serve over localhost HTTP to inject.
- `revisions/load` fetch fails (cross-origin redirect to ServiceLogin); verify by
  screenshot instead.
- Editor input sink is a **contenteditable DIV (role=textbox)** in a same-origin
  iframe, not a `<textarea>`; Kix manages its own caret (DOM selection unreliable).

## Git / GitHub

- `origin` → https://github.com/Terrrtripley/TewwwwyTyper (branch `main`);
  `gh` CLI authenticated as Terrrtripley over https (keyring), so pushes need
  no prompts.
- **Push after every work session:** `git add -A && git commit -m "…" &&
  git push origin main`. Repo root = project folder (research/, extension/,
  memory docs).
- First commit `d054fa4` "Launch, V0.3.0" (user-created 2026-12-07, contains
  all v0.3.0 work). Push path verified live with the memory-note commit.

## How to test

- Engine: `node extension/tests/test-engine.js` (45 checks).
- Popup UI: serve `extension/` over HTTP (`python3 -m http.server 8711`), open
  `tests/popup-test.html` in the browser, read `window.__TEST_RESULTS` (28
  checks). The harness drives the real popup.html in an iframe with a chrome.*
  shim and captures the ht-start config.
- Input/e2e: **inject by eval, not by script-src** — from an https Doc page the
  browser suspends public→local requests (E12), so read the engine sources
  server-side and `(0, eval)` them in the page's main world with the code
  embedded as JSON string literals; then drive `HTInput`/`HTEngine` (or inject
  content.js with a chrome.runtime shim and fire its captured listener).
  Verify by screenshot (no reliable in-page read).
- Real browser: the user's Brave is driven through the opencode browser
  extension (browse MCP). It cannot open chrome:// pages or load unpacked
  extensions, so the unpacked-extension click-through still needs a human.

## Open next steps

- Load as real unpacked extension in Brave and debug popup↔content wiring
  (needs a human: chrome://extensions → Load unpacked → extension/).
- Pause/resume from midpoint; Firefox manifest variant; "type into any website"
  universal engine (Dripwriter Origin v3 style).