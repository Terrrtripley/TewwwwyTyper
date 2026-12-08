# 01 — How Humans Actually Type

Scope: the empirical science of natural typing behavior, because "unnatural" is only
definable against it. Primary source: Dhakal, Feit, Kristensson & Oulasvirta,
*"Observations on Typing from 136 Million Keystrokes"* (CHI 2018, best paper honorable
mention), n = 168,960 volunteers transcribing sentences — the largest keystroke dataset
ever collected. Full paper text extracted to `extracts/chi18.txt`.

---

## 1. The metrics that define typing behavior

| Metric | Definition | Why it matters |
|---|---|---|
| **IKI** (inter-key interval) | time between consecutive keypresses (keydown→keydown, or keyup→keydown) | the core rhythm signal; the one biometric systems actually use |
| **Keypress duration** (hold time) | how long a key stays down | ~constant across people; speed lives in the IKI, not the hold |
| **KSPC** (keystrokes per character) | total keystrokes ÷ characters of final output | captures errors + corrections in one number |
| **Rollover ratio** | % of keystrokes pressed before the previous key is released | hallmark of fast, skilled typing |
| **Burst / pause** | contiguous production run / gap between runs | the cognitive layer of typing (writing-process research) |
| **WPM** | words per minute; 1 "word" = 5 chars incl. space | the headline speed number |

## 2. Population statistics (Dhakal et al. 2018, verified against paper text)

| Measure | All (M ± SD) | Fast typists (>~78 WPM, top 10%) | Slow typists (<~26 WPM, bottom 10%) |
|---|---|---|---|
| WPM | 51.56 ± 20.20 (skew +0.51) | ~89.6 (p90) – 120+ | 20.91 (p10) |
| IKI (ms) | 238.66 ± 111.6 (**skew 1.98, kurtosis 7.1**) | ~120 ± 12 | 481 ± 123, up to ~900 |
| Keypress duration (ms) | 116.25 ± 23.88 | 104.5 ± 17.4 | 129.0 ± 28.9 |
| Uncorrected error rate | 1.167% ± 1.43% | 0.71% | 1.78% |
| Correction keystrokes (% of all) | 6.31% ± 4.48% | 3.40% | 9.05% |
| KSPC | 1.173 ± 0.094 | 1.10 | 1.24 |
| Rollover ratio | 25% ± 17% | 40–70% (mean 49.9%) | 7.6% |
| Fingers used | 6.95 ± 2.95 | 8.4 | 5.3 |

Other verified facts from the paper:

- **IKI floor ≈ 60 ms** — consistent with old typewriter studies. This is the physiological
  limit: ~16–17 chars/second *instantaneous*, for seconds at most, never sustained.
- Keypress duration is nearly **invariant across typist groups** (80–150 ms for everyone;
  fast-vs-slow gap only ~20 ms). Speed differences come from IKI, not from pressing keys
  faster. "Most advances in speed are achieved elsewhere" (paper).
- Error types: substitutions (1.65%) > omissions (0.80%) > insertions (0.67%). Slow typists
  especially substitute wrong letters (d = 1.57 fast-vs-slow).
- 90% of participants leave < 2.66% errors uncorrected; the 99th percentile presses
  Backspace/Delete up to **8.5 times per sentence**.
- WPM↔KSPC is linear above ~30 WPM: faster typists make *and correct fewer* mistakes.
- Bigram structure: IKI depends on which hands/fingers type a letter pair. Alternation
  bigrams 198 ms, letter repetitions 176 ms, left-hand bigrams slowest (215 ms);
  cross-hand pairs differ from same-hand pairs by 30–60 ms. Repetition bigrams ("ll", "ee")
  are the fastest and most stereotyped.
- Trained typists: +5 WPM over untrained (d = 0.27), ~5% more rollover, fewer uncorrected
  errors. Small effects — individual variation dwarfs training effects.
- The WPM distribution is right-skewed (many slow typists, long tail of fast ones) —
  "common for metrics of human performance."

## 3. Distribution shape — the actual signature of natural typing

This is the part that matters most for detection:

1. **IKI is not Gaussian.** It is strongly right-skewed with a heavy tail
   (skew ≈ 2.0, kurtosis ≈ 7.1 in Dhakal). Chukharev-Hudilainen (2014, *J. Writing
   Research*) fits spontaneous chat typing with an **ex-Gaussian** (Gaussian core +
   exponential tail): a fast motor-program core plus an exponential tail of cognitive
   pauses.
2. **There is a hard floor** (~60 ms IKI). Nothing human goes below it; nothing scripted
   *with a floor* goes below it either — but naive scripts do (fixed delays of 0–50 ms
   are below human physiology).
3. **Fast humans are regular, but only within runs.** Fast typists show small IKI SD
   (~12 ms) *inside* a burst; slow typists are erratic (SD > 120 ms). So "low variance"
   alone is not proof of a machine — but low variance *combined with* high speed, zero
   corrections, and no pause structure is.
4. **Variability exists at every timescale**: within-word (tens of ms), between words
   (0.1–1 s), at clause/sentence boundaries (1–3 s), between sections (minutes+),
   across sessions (day-to-day drift — the CMU keystroke dataset collected 8 sessions
   per subject over ≥ 1 day specifically to capture this).

## 4. The pause/burst hierarchy (writing-process research)

Typing a *document* is not transcription; it is composition, and composition has
multi-scale temporal structure (all figures verified against the cited papers):

| Level | Typical gap | Source |
|---|---|---|
| Within word / motor run | 60–300 ms IKIs | Dhakal 2018 |
| Spontaneous writing pause threshold | **500 ms** | Chukharev-Hudilainen 2014 (chat IKIs, ex-Gaussian fit) |
| Beyond-proposition planning | **> 1.2 s** | Chukharev-Hudilainen 2014 |
| "Language burst" boundary (sentence parts) | **≥ 2 s** | Kaufer, Hayes & Flower 1986; Baaijen & Galbraith 2018 operationalization: no IKI > 2 s, no revision, no insertion away from leading edge |
| Composition-study pause threshold | 2 s (most), 3 s (Xu 2017), 200 ms for L2 micro-pauses (Mohsen 2021), individualized (Rosenqvist 2015) | keystroke-logging literature |

Key structural facts:

- **Pauses are not uniformly distributed.** They cluster at punctuation, clause boundaries,
  syntactically costly positions, and before "hard" words. A human's gaps *correlate with
  the text*; a machine's don't (unless deliberately modeled).
- A **burst** = a run of production between pauses. Human bursts are typically a few words
  to a sentence; burst lengths vary widely.
- Revision behavior is interleaved: writers delete, re-insert away from the leading edge,
  cut and paste. Draftback's replay of real writers shows documents "cobbled together over
  time via a bunch of discontinuous edits" (Somers 2014).

## 5. Errors and corrections are a *feature* of human typing

- Typical typists produce ~3–6% error keystrokes; ~6.3% of *all* keystrokes are corrections
  (backspace/delete + retype). KSPC ≈ 1.17 means ~17 extra keystrokes per 100 output chars.
- Correction microstructure: error → brief pause → burst of 1–8+ backspaces → retype,
  usually with substitution errors (wrong letters, not just deletions).
- Nobody types a 5,000-character document with zero corrections. This is one of the
  strongest "unnatural" signals available at document resolution (see `02-what-gets-flagged.md`).

## 6. Transcription vs. composition (why document-typing is slower than typing tests)

- Dhakal's 51.5 WPM is **transcription** (copying visible sentences).
- **Composition** (writing from memory/ideas) is much slower: net rates including thinking
  pauses are commonly ~15–30 WPM for adults; educational benchmarks put composition at
  10–20 WPM even for fluent older students (QIAT keyboarding rates: "Composition speed –
  will be lower than copying speed").
- Real document writing therefore looks like: bursts of a few words → 0.5–3 s pauses →
  more bursts → revisions → moves → formatting. Net 20–30 WPM is normal; net 60+ WPM
  composition is already fast; net 200+ WPM composition is impossible.

## 7. Individual variability — there is no single "human template"

- Unsupervised clustering of normalized IKIs splits typists into **~8 clusters** differing
  in speed, accuracy, hand/finger usage and rollover (Dhakal 2018).
- The same person varies across days (CMU dataset design) and across tasks.
- Detection implication: any "this isn't human" claim must be statistical, over long
  samples, and robust to individual style — or rest on signals that *no* human style
  produces (superhuman speed, zero corrections over thousands of chars, batch arrivals).

## 8. Legitimate input modes that look "unnatural" (confounders)

These are real human workflows whose edit records look machine-like. Any detection scheme
must account for them:

| Mode | Record signature |
|---|---|
| **Voice typing / dictation** (Tools → Voice typing in Docs) | phrase-sized chunks arriving at speech rate (~120–160 wpm spoken), few corrections, pauses at speech boundaries |
| **Mobile keyboards** | slower IKIs, more errors, autocorrect substitutions |
| **Offline editing** | edits stored locally, arrive as one big batch on reconnect (Google doesn't document the timestamp semantics) |
| **Paste of one's own notes / templates / references** | large single insertion — human, but paste-shaped |
| **Accessibility input** (switch access, eye tracking, voice control) | very slow or very bursty, atypical IKIs |
| **Collaborative editing** | multiple editors interleaved; per-editor burst statistics must be separated |
| **Editing an existing long doc** | revisions concentrated in small regions; most of the doc untouched for long periods |

## 9. Speed ceiling summary

| Benchmark | Value | Notes |
|---|---|---|
| US adult median (computer) | ~38 WPM | 2026 representative study (median 37.8; phone 29.4) |
| Typing-test population | ~52 WPM | Dhakal 2018 (self-selected, test-savvy crowd) |
| "Good"/professional threshold | 60–80 WPM | |
| 90th percentile | ~89.6 WPM | Dhakal |
| Elite | 120+ WPM | Dhakal's fastest |
| Guinness records | 212–216 WPM | Barbara Blackburn (Dvorak), Stella Pajunas-Garnand (1946) — short bursts, special conditions |
| Physiological IKI floor | ~60 ms | → ~16.7 chars/s instantaneous max |

**Bottom line for detection:** sustained output above ~10–12 chars/s (120–145 WPM) for
minutes is beyond human; anything above ~16 chars/s even briefly is at the physiological
floor; and a human document of any length will contain corrections, pauses correlated with
text structure, and bursty non-stationary pacing.