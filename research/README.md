# HumanTyper — Research Notes

Research into **how humans actually type** and **how unnatural typing/editing patterns
get detected**, scoped to what **Google Docs** records and exposes (version history,
revision log, editor attribution, Docs API). Captcha/forum/anti-bot ecosystems are out
of scope by project decision.

## Folder layout

| File | Contents |
|---|---|
| `PROGRESS.md` | Running progress log (what was done, when, what's open) |
| `01-how-humans-type.md` | Keystroke-dynamics science: the empirical baseline for "natural" (Dhakal CHI 2018 + writing-process literature) |
| `02-what-gets-flagged.md` | The detection surface: who flags what, the S1–S10 signal hierarchy, input-mode table, limits of detection |
| `03-google-docs-data-model.md` | What Google Docs actually records: OT revision log, `/revisions/load`, Draftback, version-history UI, permissions, programmatic surfaces |
| `04-quantitative-models.md` | Threshold derivations + Monte Carlo simulation results (subagent-produced, reviewed) |
| `05-canvas-worksheet-playbook.md` | Field playbook for filling canvas worksheets (Docs): verified primitives, optimized protocol, failure catalogue, speed model |
| `runners/docs_block_runner.js` | Drop-in execute-side runner: newline-aware block typing, Table-Tab filler, caret chaining, model-text helper |
| `sources.md` | Full source list in credibility tiers + conflict log |
| `extracts/` | Raw source extracts (e.g., full CHI 2018 paper text) |
| `simulations/` | Monte Carlo simulation code + results (`simulate.py`, `results.md`) |

## One-paragraph summary of findings (so far)

Google Docs stores an operational-transform log of every edit since ~2010 — ops with
microsecond timestamps, persistent per-character IDs, exposed in full to anyone with edit
permission via an undocumented endpoint (and replayable with Draftback). Google itself
documents **no** typing-behavior or AI detection feature in Docs; "detection" in practice
means humans (teachers, employers) reading version history or replaying the op log, using
signals ranked here by strength: **batch/burst arrivals (paste signature) > speed
plausibility vs. the ~60 ms IKI human floor > absence of corrections (KSPC ≈ 1.17 for
humans) > timing regularity/stationarity > pause-text correlation > character-provenance
archaeology > session plausibility**. The confounders are severe and bidirectional:
offline sync, voice typing, revision merging, session grouping, and fast typists all
produce machine-looking or human-looking records for legitimate reasons. Humans type with
ex-Gaussian IKI distributions (mean ~239 ms overall, ~120 ms for fast typists, 60 ms
floor), heavy-tailed pauses (500 ms / 1.2 s / 2 s thresholds), ~6% correction keystrokes,
and composition net rates of ~15–30 WPM — any "unnatural" claim must be statistical and
robust to individual style.

## Status

- [x] Literature research (see `PROGRESS.md` log)
- [x] Notes 01–04, sources, README
- [x] Quantitative models: analytical derivations + Monte Carlo simulation, both
      subagent-produced (DeepSeek V4.1 Flash 1017), independently audited and integrated
- [x] Final review pass