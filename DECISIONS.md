# DECISIONS.md — HumanTyper decision log

ADR-style: each entry is a decision, its context, the alternatives considered,
and why it was chosen. Numbered; append, don't rewrite history.

## D1 — Extension route, not a website/API service

**Decision:** build a Chrome MV3 extension that types through the open Docs
editor, rather than a website that inserts via the Docs API.

**Context:** market has both. dripwriter.com is a website (OAuth + server-side
Docs API insertion, word chunks, background scheduling); dripwriter.org (Origin)
is a free extension (caret-verified, char-by-char). Process Feedback flags
dripwriter.com because its text enters *outside the editor*.

**Alternatives:** (a) website + Docs API batchUpdate (dripwriter.com model);
(b) pure web app with its own document surface; (c) desktop app with OS-level
keystroke injection.

**Why:** the extension types *through the editor*, so text carries editor-native
provenance and avoids the outside-editor signature that detection tools count.
No OAuth / program-mediated Google login (rides the browser session). Docs is the
scoped target, so the extension's Docs-only limitation isn't a limitation.
Desktop app only wins if "any app, not just Docs" becomes the goal.

## D2 — Keystroke simulation, not Docs API batch inserts

**Decision:** emit per-character keystroke ops into the editor.

**Context:** research `03` §7 shows Docs API batchUpdate produces batch-shaped
revisions ("no keystrokes at all") — the paste signature, the strongest flagged
signal. Dripwriter.com softens it with word chunks but still inserts outside the
editor.

**Why:** keystroke-driven ops with natural save cadence + corrections produce the
most human revision log. The API route is easier to build but detectable.

## D3 — Runtime calibration over a hardcoded strategy

**Decision:** `HTInput.calibrate()` discovers which input-event strategy the live
page accepts at runtime, trying 8 strategies (S1–S8) in priority order.

**Context:** Google can change which synthetic event types the Kix editor honors;
a hardcoded strategy silently breaks. Dripwriter Origin ships an equivalent
`test()` that probes 8 strategies.

**Alternatives:** hardcode the currently-working strategy; probe once and cache
forever.

**Why:** calibration adapts to Google's A/B tests. It caches the winner per
session and re-discovers on `force`.

## D4 — Default/provisional strategy = S2 (beforeinput + input)

**Decision:** when calibration can't confirm a winner, use S2.

**Context:** field marker test on the live Doc showed S2, S3, S6, S8 land text;
S1, S4, S5, S7 do not. The common driver is **beforeinput**. S2 is the modern
input-event contract and includes `input` as a bonus.

**Why:** S2 is the safest known-good default on current Docs; S6 (beforeinput
only) and S3/S8 are alternates if S2 ever breaks.

## D5 — enter() uses a full Enter key sequence

**Decision:** paragraph break = keydown+keypress+keyup Enter, not beforeinput
`insertParagraph`.

**Context:** field test showed `beforeinput insertParagraph` alone is NOT honored
by real Docs (text ran together: "born.A second"). A full Enter key sequence
produced a real paragraph break.

**Why:** mimic what a real return press looks like; Docs handles keydown Enter to
start a paragraph. `via:'beforeinput'` kept as an escape hatch.

## D6 — Calibration always backspaces its own sentinels

**Decision:** after testing each strategy's sentinel, always `backspace(len)`,
whether or not detection confirmed it.

**Context:** on current Docs the model-chunk read is stale, so detection never
confirms; the original code only cleaned on confirm, leaving sentinels
(`zz2qzz3qzz6qzz8q`) in the doc.

**Why:** guarantees the doc stays clean during calibration regardless of detection
reliability.

## D7 — Calibration falls back to S2 instead of returning null

**Decision:** if no strategy is confirmed, set winner = S2 with `detected:false`.

**Context:** stale chunk made all 8 strategies report not-found, returning
`winner:null`, which left typeChar on a weak provisional path.

**Why:** the caller always gets a working strategy; `detected:false` records that
it was the default, not a confirmed pick.

## D8 — readText concatenates all ty:"is" insert commands across parts

**Decision:** `readText()` walks every part/command and concatenates every
`ty:"is"` command's `s`, instead of reading `parts[0].commands[0].s`.

**Context:** on an empty doc the first command is a style op (`ty:"as"`), so the
original single-command read returned ''; typed text appears as one-or-more
`is` commands.

**Why:** robust to both a single big insert and many small typed inserts; ignores
style ops and deletes for verification use.

## D9 — Seeded deterministic RNG (mulberry32)

**Decision:** all randomness comes from a seeded PRNG; same (text, config.seed)
→ byte-identical step plan.

**Why:** reproducibility for tests, and pause/stop/resume stays consistent.

## D10 — Separate pure typing engine from DOM input layer

**Decision:** `typing-engine.js` (no DOM, Node-testable) vs `docs-input.js`
(DOM/event dispatch).

**Why:** the engine is testable in Node (26-check harness) and portable to a
future universal "any website" engine; the input layer is the only DOM-coupled
piece.

## D11 — wordByWord grouping as an option, not the default

**Decision:** char-by-char by default; `wordByWord` groups keystrokes into word
chunks on demand.

**Context:** dripwriter.com types word chunks because playback analyzers bucket
edits in short windows; char-by-char is the strictest/most human-looking.

**Why:** default to the most human-looking mode; offer chunk mode for "stricter
playback" as dripwriter markets it.

## D12 — Mock-docs.html for local injection testing

**Decision:** build a local mock of the Docs event surface instead of only
testing against real Docs.

**Why:** the in-app browser can't load unpacked extensions and real Docs' read
path is unreliable; the mock gives a controllable, per-mode event surface to
validate findEditor/calibrate/typeChar/backspace/enter deterministically.

## D13 — Verify by screenshot, not in-page read

**Decision:** end-to-end verification uses a screenshot of the live Doc.

**Context:** DOCS_modelChunk stale; typed text not in DOM text; revisions/load
fetch blocked; DOM selection unreliable.

**Why:** the canvas is the only trustworthy render; a human (or image read) of the
screenshot is ground truth, matching the research playbook's stance.

## D14 — Time constraint replaces WPM as the user-facing speed setting

**Decision:** the popup sets a wall-clock *target finish time*, not WPM. The
engine gains `config.targetMs`: after planning, every delay is scaled so the
plan's summed total lands on that wall-clock total (±15% allowed band; the
60 ms motor floor is preserved). `HTEngine.estimateTimes(text)` auto-computes
per essay: natural time (≈45 WPM average transcription speed), the recommended
band (85–115% of natural), and a hard minimum possible time
(max(0.175 s/net char, 3 s)). `HTEngine.wpmForTime(netChars, targetMs)` gives
the WPM equivalent for display.

**Context:** users think in "finish by X", not "type at Y WPM". The request:
upper bound 15% over the finish time, allowed down to 85%, auto-computed
average per essay, slider for recommended min/max, and a minimum possible time
so a 10,000-word essay cannot "finish in 10 seconds". Measured engine floor at
the wpm=150 clamp: 1.91–2.50× the nominal budget (0.153–0.170 s/net char), so
0.175 s/char is a safe achievable minimum — for 10k words that floor is hours.

**Why:** the target is the user's mental model; the ±15% band is exactly
"100 min → at most 115 min, allowed down to 85 min". WPM stays in the engine
for tests/field snippets (no-targetMs plans are byte-identical to before). The
stored preference is a target/natural *ratio*, so a tweak survives essay
changes and reloads.

## D15 — Virtual-clock pacing in the run loop

**Decision:** content.js schedules each step against a virtual clock
(`clockStart + Σ delayMs`) and sleeps only until the step's due time, instead
of sleeping each delay in full. Pauses shift the clock anchor so paused time
never counts against the schedule. Word-chunk steps pace their chars against
the chunk's scheduled window the same way.

**Context:** measured ~40 ms per-step overhead (timer granularity + event
dispatch) in the browser test environment; a 353-step run for a 60 s target
took 74 s wall (+23%) although the plan's totalMs was 60.2 s — outside the
±15% band.

**Why:** pacing absorbs per-step overhead into the next step's wait, keeping
real elapsed ≈ planned total regardless of jitter (measured after fix: 0.03%
vs plan, 0.86% vs target on a live Doc). Degrades gracefully when overhead
exceeds a step's delay (only possible at absurdly fast targets, which the
min-possible floor already excludes).