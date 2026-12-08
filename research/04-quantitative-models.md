# 04 — Quantitative Models: Thresholds & Simulations

Analytical derivations (Task A, subagent `spec-worker`, DeepSeek V4.1 Flash 1017) —
**integrated and audited** 2026-12-05 (audit notes marked 🔍).
Monte Carlo simulation (Task B, subagent `coder`) — **pending**, will be §7.

All inputs below come from `01-how-humans-type.md` and `03-google-docs-data-model.md`;
the parameter table is included so every number can be re-derived independently.

## Verified input parameters

| Parameter | Value | Source |
|---|---|---|
| WPM distribution | 51.56 ± 20.20, skew +0.51; p10 20.9, p90 89.6; elite > 120 | Dhakal 2018 |
| IKI | 238.66 ± 111.6 ms; skew 1.98, kurtosis 7.1; floor ~60 ms | Dhakal 2018 |
| IKI (fast typists) | ~120 ± 12 ms | Dhakal 2018 |
| IKI (slow typists) | 481 ± 123 ms, up to ~900 ms | Dhakal 2018 |
| IKI distribution family | ex-Gaussian (spontaneous chat) | Chukharev-Hudilainen 2014 |
| Pause thresholds | 500 ms (spontaneous), 1.2 s (propositional), 2 s (burst boundary), 3 s (composition studies) | C-H 2014; Kaufer 1986; Xu 2017 |
| Correction keystrokes | 6.31% ± 4.48% of all keystrokes (fast 3.40, slow 9.05) | Dhakal 2018 |
| KSPC | 1.173 ± 0.094 (fast 1.10, slow 1.24) | Dhakal 2018 |
| Uncorrected errors | 1.167% ± 1.43% of output chars | Dhakal 2018 |
| Composition net rate | ~15–30 WPM adults (slower than transcription) | QIAT; keystroke-logging lit. |
| Save-bucket duration | ~2.5 s central; bounds 2–5 s (unpublished cadence) | Google staff; Somers 2014; duey 2026 |
| LLM streaming rate | 30–60 tok/s typical, ~4 chars/token → ~120–240 chars/s | practitioner benchmarks |
| Auto-typer pacing | 60–100 WPM recommended by vendors | copypaster/duey 2026 |
| Docs API write quota | 60/min per user per project | Google Docs API limits |

**Global conventions:** 1 WPM = 5 chars/min → chars/s = WPM/12; bucket = fixed wall-clock
interval D (central 2.5 s); Poisson is the count null; correction-event cost c = 2.5
keystrokes (sensitivity 2–3); "raw log" = revision-level observability (UI merging
handled separately as a lossy layer).

---

## 1. Chars-per-bucket distributions & paste/burst thresholds

**Formulas.** Mean chars/bucket: λ_D(w) = wD/12. Poisson tail:
P(X≥N) = 1 − Σ_{k<N} e^{−λ}λ^k/k!. Overdispersion via negative binomial:
Var = μ + αμ², dispersion index D_idx = 1 + αμ; pause-mixture model: if fraction q of
buckets are pause-dominated (active fraction a = 1−q), D_idx = 1 + (q/a)·μ.

🔍 **Audit — an important subtlety the subagent got right:** pure IKI variability *cannot*
explain overdispersed bucket counts. For a renewal process, D_idx → CV²_IKI =
(111.6/238.66)² = **0.219 < 1** (verified) — i.e., IKI jitter alone makes bucket counts
*under*dispersed relative to Poisson. Overdispersion of real human typing comes from
**pause clustering / nonstationarity**, not from motor jitter. This matters: a detector
that assumes "humans = noisy buckets, scripts = quiet buckets" is right, but the noise
source is pauses, so pause-structure analysis (S5 in `02`) is the deeper signal.

**Physiological ceiling.** 60 ms IKI floor → 16.67 chars/s sprint → **41.7 chars per 2.5 s
bucket, 83.3 per 5 s, 33.3 per 2 s** (verified). This is a sprint, unsustainable for more
than a second or two.

### Table 1a — D = 2.5 s (central case)

| WPM | μ chars/bucket | P(≥40) | P(≥60) | P(≥100) | P(≥200) | P(≥500) |
|---:|---:|---:|---:|---:|---:|---:|
| 20 | 4.17 | 1.1×10⁻²⁵ | 1.1×10⁻⁴⁶ | 1.0×10⁻⁹⁸ | ≈0 | ≈0 |
| 25 | 5.21 | 3.1×10⁻²² | 1.4×10⁻⁴¹ | 1.0×10⁻⁸⁹ | ≈0 | ≈0 |
| 30 | 6.25 | 1.8×10⁻¹⁹ | 1.2×10⁻³⁷ | 2×10⁻⁸² | ≈0 | ≈0 |
| 40 | 8.33 | 2.0×10⁻¹⁵ | 1.8×10⁻³⁰ | 9×10⁻⁷¹ | ≈0 | ≈0 |
| 52 | 10.83 | 6.0×10⁻¹² | 3.2×10⁻²⁵ | 1.2×10⁻⁵⁹ | ≈0 | ≈0 |
| 70 | 14.58 | 2.0×10⁻⁸ | 3.7×10⁻¹⁹ | 3.6×10⁻⁴⁸ | ≈0 | ≈0 |
| 90 | 18.75 | 1.5×10⁻⁶ | 2.0×10⁻¹⁴ | 2.6×10⁻³⁹ | 10⁻¹²⁸ | ≈0 |
| 120 | 25.0 | 3.6×10⁻³ | 1.3×10⁻⁹ | 2.2×10⁻²⁹ | 1.6×10⁻¹⁰⁷ | ≈0 |

🔍 **Audit:** spot-verified independently: P(≥40|λ=8.33) = 2.5×10⁻¹⁵ (claim 2.0×10⁻¹⁵),
P(≥60|λ=25) = 2.1×10⁻⁹ (claim 1.3×10⁻⁹), P(≥40|λ=25) = 3.4×10⁻³ (claim 3.6×10⁻³),
P(≥100|λ=25) = 1.2×10⁻²⁹ (claim 2.2×10⁻²⁹). All within ~1.6×; conclusions unaffected.

### Table 1b — sensitivity: D = 2 s and D = 5 s

| WPM | D=2s: μ / P(≥40) / P(≥60) | D=5s: μ / P(≥40) / P(≥60) / P(≥100) |
|---:|---|---|
| 20 | 3.33 / 3.1×10⁻²⁹ / 1.4×10⁻⁵² | 8.33 / 2.5×10⁻¹⁵ / 1.8×10⁻³¹ / 9×10⁻⁷¹ |
| 40 | 6.67 / 1.1×10⁻¹⁸ / 1.6×10⁻³⁶ | 16.67 / 9.1×10⁻⁷ / 2.0×10⁻¹⁶ / 8.6×10⁻⁴⁴ |
| 52 | 8.67 / 2.5×10⁻¹⁵ / 1.7×10⁻³⁰ | 21.67 / 2.8×10⁻⁴ / 9×10⁻¹² / 1.5×10⁻³⁴ |
| 90 | 15.0 / 6.6×10⁻⁸ / 1.9×10⁻¹⁸ | 37.5 / **0.36** / 4.3×10⁻⁴ / 1.7×10⁻¹⁷ |
| 120 | 20.0 / 6.4×10⁻⁵ / 2.4×10⁻¹³ | 50.0 / **0.93** / **0.089** / 1.8×10⁻¹⁰ |

🔍 verified: P(≥60|λ=50) = 0.092, P(≥40|λ=37.5) = 0.363. Note the D=5 s column: at elite
speeds, 40+ char buckets become *common* — bucket-duration ignorance is the main threat
to threshold-based detection, hence the 2–5 s sensitivity band and the recommendation to
estimate the cadence per-document from the data.

**Overdispersion sensitivity (120 WPM, μ=25):** Poisson P(≥40)=0.0036; NB with
D_idx=2.5 → ~0.03–0.05; P(≥60) stays <10⁻⁴ even at D_idx=3; P(≥100) <10⁻⁸ regardless.
Overdispersion changes the 40-char verdict for elite typists but never the 60/100-char
verdicts.

### Verdict (S1/S2 quantified)

> At D=2.5 s: **≥60 chars is p < 2×10⁻⁹ for every human speed up to 120 WPM** (and
> physically impossible — ceiling 41.7). **≥100 chars in 5 s is p < 10⁻⁹ even at 120
> WPM** and physically impossible (ceiling 83.3). A 40-char bucket is a rare elite burst,
> not a general threshold. Anything ≥60 chars/2.5 s or ≥100 chars/5 s that cannot be
> explained by a longer bucket, offline sync, or voice-typing phrase is batch input.

**Caveats:** bucket boundaries need not align with typing onsets; cadence unpublished
(2–5 s band); a paste can make any bucket arbitrarily large; estimate per-document cadence.

---

## 2. Correction-absence detection ("too clean" documents)

**Two p-models (both presented, conclusion robust across them):**
- Per-char corrected-error model: p ≈ 0.031 (sum of substitution 1.65% + omission 0.80% +
  insertion 0.67% from Dhakal's error taxonomy; uncorrected residual 1.17%).
- KSPC accounting: p = (KSPC−1)/c = 0.173/2.5 ≈ 0.069 per char — higher because KSPC
  includes non-error editing/navigation keystrokes.

**Formulas.** E[C] = L·p (or L(KSPC−1)/c); P(C=0) = (1−p)^L; one-sided Poisson test
P(C≤k) = e^{−Lp}Σ_{j≤k}(Lp)^j/j!; zero-event 95% upper bound (rule of three) p < 3/L.

### Table 2a — expected correction events (KSPC accounting)

| L chars | E[C], c=2 | E[C], c=2.5 | E[C], c=3 | SD across typists (c=2.5) |
|---:|---:|---:|---:|---:|
| 500 | 43 | 35 | 29 | 19 |
| 1000 | 87 | 69 | 58 | 38 |
| 2000 | 173 | 138 | 115 | 75 |
| 5000 | 433 | 346 | 288 | 188 |
| 10000 | 865 | 692 | 577 | 376 |

Between-typist KSPC variation dominates the SD (at L=5000, within-typist binomial SD ≈ 18
vs ≈ 188 between typists) — so the flag must be population-relative, not person-relative.

### Table 2b — P(zero corrections) = (1−p)^L  🔍 verified

| p per char | L=500 | L=1000 | L=2000 | L=5000 | L=10000 |
|---:|---:|---:|---:|---:|---:|
| 0.02 | 4.1×10⁻⁵ | 1.7×10⁻⁹ | 2.8×10⁻¹⁸ | 1.4×10⁻⁴⁴ | 1.8×10⁻⁸⁸ |
| 0.03 | 2.4×10⁻⁷ | 5.9×10⁻¹⁴ | 3.5×10⁻²⁷ | 7.2×10⁻⁶⁷ | 5.2×10⁻¹³³ |
| 0.05 | 7.3×10⁻¹² | 5.4×10⁻²³ | 2.9×10⁻⁴⁵ | 4.2×10⁻¹¹² | 1.8×10⁻²²³ |

### Table 2c — one-sided test: k ≤ 2 corrections in L=5000 chars  🔍 verified

| assumed p | λ=Lp | P(C≤2) |
|---:|---:|---:|
| 0.02 | 100 | 1.9×10⁻⁴⁰ |
| 0.03 | 150 | 8.2×10⁻⁶² |
| 0.05 | 250 | 8.4×10⁻¹⁰⁵ |
| 0.005 | 25 | 4.7×10⁻⁹ |
| 0.002 | 10 | 2.8×10⁻³ |

(Audit: P(Pois(25)≤2) = 4.70×10⁻⁹ reproduced exactly; rule-of-three bound 3/5000 = 0.0006
reproduced.)

### Verdict (S3 quantified)

> Zero delete/correction ops in a raw-log document of L ≥ 2000 chars is an extremely
> strong "not ordinary typing" flag: P ~ 10⁻¹⁸ (conservative p=0.02) to 10⁻⁶⁷ (central
> p=0.03) at 2000–5000 chars. Observing ≤2 corrections in 5000 chars is only plausible if
> the typist's true correction rate is ~50× below the literature value. **It is not proof
> of machine generation** — UI merging, dictation, paste, API insertion, or block-replace
> ops can hide/omit corrections legitimately.

**Caveats:** error rates come from transcription, not composition (composition may have
*more* deliberate deletion, not less — the flag direction is safe); a forger using large
block replacements lowers event counts while keystrokes remain numerous; client batching
can coalesce a typo + backspace into one op; dictation legitimately has zero.

---

## 3. Regularity/stationarity discriminability at bucket resolution

**Setup.** Script: fixed delay d = 12/w s, optional uniform ±j% jitter → CV_IKI = j/√3;
bucket-count CV ≈ CV_IKI/√μ plus boundary quantization (0.03–0.06). Human: overdispersed
via pause mixture, D_idx = 1 + (q/a)μ with q ≈ 2–5% at 120 WPM, 10–20% at 40 WPM,
20–30% at 20–25 WPM (modeled choice).

### Table 3a — bucket-count CV: human vs script

| WPM | μ/2.5s | D_idx (human) | CV human | CV script j=10% | CV script j=20% |
|---:|---:|---:|---:|---:|---:|
| 20 | 4.17 | 2.04–2.79 | 0.70–0.82 | 0.028 | 0.057 |
| 40 | 8.33 | 1.93–3.08 | 0.48–0.61 | 0.020 | 0.040 |
| 52 | 10.83 | 1.57–2.04 | 0.38–0.43 | 0.018 | 0.035 |
| 70 | 14.58 | 1.77–2.62 | 0.35–0.42 | 0.015 | 0.030 |
| 90 | 18.75 | 1.58–1.99 | 0.29–0.33 | 0.013 | 0.027 |
| 120 | 25.00 | 1.51–2.32 | 0.25–0.30 | 0.012 | 0.023 |

Observed script bucket CV: **0.03–0.09** after quantization (e.g., 40 WPM: buckets hold
8 or 9 chars; quantization CV = √(f(1−f))/μ = 0.056, verified). Human CV: **0.25–0.8**.
Separation is large at every speed.

**Sample size** (χ² variance test, variance ratio (0.30/0.05)² = 36):

🔍 **Audit:** the subagent's large-sample formula gives n ≈ 2.7–3.0 (they wrote ≈3.7);
their exact χ² power table reproduces exactly for the "detect human variance against a
scripted null" direction (0.92 / 0.975 / 0.992 / 0.999 at n=2..6 with df=n) but the
"detect script against a human null" column does not reproduce under standard tests —
corrected values are *higher* (0.29 at df=1 ✓, then 0.84 at df=2, ≈1.0 at df≥3 vs their
0.74/0.92/0.975). Understatement of power is conservative, so the operative conclusion
stands: **theoretically 4–5 buckets separate CV 0.3 from 0.05; use 20–50 buckets
(≈50–125 s of typing) as a safety factor** for autocorrelation/non-normality. A 30-min
session has 720 buckets — separation is trivial there. Subtler comparisons need much
more: CV 0.30 vs 0.25 (ratio 1.44) requires n ≈ 164 buckets (~7 min).

### Table 3b — gap process / zero-change runs (composition signal)

Active-bucket probability a; gaps ~ Geom(a); zero-change runs P(R≥r) = (1−a)^r.

| a | zero buckets in 720 | typical max zero-run | p90/median gap | interpretation |
|---:|---:|---:|---:|---|
| 0.99 | 7 | 1 | 1.0 | near-continuous (fast transcription/script) |
| 0.90 | 72 | 3 | ~2.0 | normal composition |
| 0.80 | 144 | 4 | ~2.0 | pause-rich composition |
| 0.50 | 360 | ~10 | ~4.0 | heavy planning |
| 1.00 | 0 | 0 | 1.0 | **script** |

### Verdict (S4 quantified)

> Bucket-CV regularity is a strong detector (human 0.25–0.8 vs script 0.02–0.08), but
> **only in combination**: fast humans are locally regular (IKI SD ~12 ms), so low CV
> alone is not proof — it is the *pairing* of low CV with high sustained speed, missing
> zero-runs, and absent pause structure that indicts. Zero-change run length is a strong
> composition-vs-script statistic: a 30-min human composition typically shows runs of
> 2–4 empty buckets; a smooth auto-typer shows none.

**Caveats:** bucket counts are autocorrelated (χ² sizes optimistic → the 5–10× safety
factor); a script injecting Poisson-like jitter can match marginal CV but not the
pause–text correlation (§5); network jitter adds gap variance; fast continuous
transcription may have almost no zero buckets (gap stats weak there).

---

## 4. Session plausibility: words vs duration

**Setup.** Target 1000 words = 6000 chars (🔍 note: 1.2× the 5-char WPM convention;
flagged by the subagent, kept — real text averages ~6 chars/word incl. spaces).
Nominal WPM = 1000/T; char rate = 100/T chars/s; standard-WPM equivalent = 12× char rate.
Ceilings: elite transcription 120 WPM = 10 chars/s; physiological sprint 16.67 chars/s.

### Table 4a — 1000-word essay vs session duration

| T (min) | nominal WPM | chars/s | std-WPM equiv | plausibility |
|---:|---:|---:|---:|---|
| 2 | 500 | 50.0 | 600 | **physically impossible** |
| 3 | 333 | 33.3 | 400 | **physically impossible** |
| 5 | 200 | 20.0 | 240 | above absolute sprint ceiling |
| 6 | 167 | 16.7 | 200 | = absolute sprint ceiling (verified: 6000/16.67 = 360 s) |
| 10 | 100 | 10.0 | 120 | elite *transcription*; not composition |
| 15 | 66.7 | 6.67 | 80 | very fast transcription; exceptional composition |
| 30 | 33.3 | 3.33 | 40 | normal-to-fast composition |
| 60 | 16.7 | 1.67 | 20 | slow/normal composition |

**Minimum plausible durations:** absolute floor 6.0 min (sprint ceiling); 10 min (elite
error-free pause-free copy-typing); 20 min (fast 60-WPM copyist); 30–50 min (normal
composition, 2–3.3 chars/s); 50–80 min (slow composition).

### Table 4b — expected raw revisions in a 30-min continuous session (720 buckets)

| WPM | μ/bucket | P(empty) | expected revisions |
|---:|---:|---:|---:|
| 20 | 4.17 | 1.55% | 709 |
| 40 | 8.33 | 0.024% | 720 |
| 52 | 10.83 | 2×10⁻⁵ | 720 |
| 70 | 14.58 | 5×10⁻⁷ | 720 |

### Verdict (S7 quantified)

> A 1000-word essay completed in **under ~6 min is physically impossible**; under ~10 min
> is elite copy-work, not composition; under ~20–25 min is implausible for normal
> composition; ~25–40+ min is the plausible composition range. A genuine 30-minute 40-WPM
> session generates **~720 raw save revisions, not "a handful"** — unless UI merging or
> session grouping has hidden them (see §6).

**Caveats:** composition includes planning/reading pauses (net rates ≪ transcription);
multi-session writing, pasted source text, and dictation can compress apparent edit time;
the 6000-char load inflates nominal WPM by 20% vs the 5-char convention.

---

## 5. LLM-stream & paced-auto-typer detectability (arms race)

### Table 5a — raw LLM streaming (4 chars/token)

| tok/s | chars/s | chars/2.5 s | chars/5 s | equivalent WPM |
|---:|---:|---:|---:|---:|
| 30 | 120 | 300 | 600 | 1440 |
| 60 | 240 | 600 | 1200 | 2880 |
| 120 | 480 | 1200 | 2400 | 5760 |

🔍 verified: 30 tok/s → 300 chars/2.5 s = **7.2× the 41.7-char physiological ceiling**.
Even the slowest stream is 30–60× typical human rates. **Raw streaming is trivially
detectable.** The tell disappears only once output is buffered into human-sized batches —
which reduces the problem to the auto-typer case below.

### Table 5b — auto-typer paced inside the human range (60–100 WPM → 12.5–20.8 chars/bucket)

| Statistic | naive paced auto-typer | forger adds fake pauses/typos | residual tell | verdict |
|---|---|---|---|---|
| Bucket-size marginal | CV ~0.02–0.08 vs human 0.25–0.8 | lognormal/Poisson jitter passes marginal | bursts don't align with words/clauses | strong if marginal only; weak after jitter |
| Correction count | usually zero deletes | synthetic typos/backspaces | typo bigram/keyboard geometry, correction latency, error position | strong if zero; weaker if synthetic |
| Pause–text correlation | fixed/random pauses | pauses at punctuation only | human pauses track lexical retrieval, surprisal, clause planning; punctuation-only is too regular | **strong residual** |
| Stationarity over hours | constant speed, no fatigue | linear drift/noise | warm-up, fatigue, time-of-day, complexity-driven drift | strong on long sessions |
| Session structure | one continuous perfect session | fake session splits | round start/end times, exact quota pacing, no natural interruptions | moderate |
| Provenance / API | batchUpdate inserts | browser-UI auto-typer avoids API trace | API writes at exactly the 60/min quota, request logs, actor metadata | depends on log access |
| Revision IDs | incremental, look typed | — | no discrimination from IDs alone | weak |

### Verdict (arms race)

> A motivated forger can defeat: marginal WPM, marginal bucket-CV (via jitter), the
> zero-correction flag (via synthetic typos), constant-speed flags (via drift).
> **Residual signals that survive:** (1) pause–semantics correlation (pauses must track
> *this text's* upcoming lexical/syntactic difficulty, not a timer or punctuation map);
> (2) typo microstructure (synthetic typos mismatch keyboard adjacency, bigram frequency,
> the writer's own motor pattern); (3) cross-document consistency (the same forged
> "human profile" across docs is too stable); (4) quota/clock artifacts (writes paced at
> exactly 60/min, round-timestamp session boundaries); (5) joint timing–text structure
> (bursts = language bursts; revisions at clause/word boundaries).
> **Timing marginals are forgeable; semantic-conditioned timing is much harder.**

This matches the qualitative arms-race reading in `02` §4 (the vendor ecosystem sells
exactly the "jitter + fake pauses + optional typos" package; the residual tells above are
what a serious detector would target next).

---

## 6. False-positive analysis of the "few UI entries" heuristic

**Setup.** Raw cadence 24 revisions/min (2.5 s buckets); UI groups revisions into
sessions split by inactivity gaps G (10–30 min modeled; Google's actual gap unpublished);
"few entries" = ≤5 UI entries; honest fast-composer example: 1000 words in 12 min
(8.33 chars/s ≈ 100 std-WPM — elite but real).

### Table 6a — raw vs UI counts

| scenario | duration | raw revisions | UI entries (10-min gap) | UI entries (30-min gap) |
|---|---:|---:|---:|---:|
| honest fast composer, 1000 words | 12 min | ~288 | **1** | **1** |
| honest 40-WPM continuous typist | 30 min | ~720 | **1** | **1** |
| human with 3 long breaks | 30 min | ~720 | 4 | 1 |
| paced bot at 60 WPM | 16.7 min | ~400 | **1** | **1** |
| bot deliberately split into 6 sessions | 16.7 min | ~400 | 6 | 1–6 |
| API batch insert | seconds | 1 | 1 | 1 |

### Table 6b — P(honest single-sitting writer shows ≤5 UI entries)  🔍 verified (P(Pois(2.4)≤4) = 0.904)

| T (min) | break rate λ/min | mean breaks | P(S≤5) |
|---:|---:|---:|---:|
| 12 | 0.05 | 0.6 | 0.9997 |
| 12 | 0.10 | 1.2 | 0.992 |
| 12 | 0.20 | 2.4 | 0.904 |
| 30 | 0.05 | 1.5 | 0.996 |
| 30 | 0.10 | 3.0 | 0.916 |
| 30 | 0.20 | 6.0 | 0.446 |

### Verdict (S8 quantified — the teacher heuristic is invalid as a standalone flag)

> Under normal Docs session grouping, an honest 12-minute fast composer and a 12-minute
> paced auto-typer **both produce ~1 UI entry**. The "few entries" heuristic has
> near-zero specificity for machine input and ~90–100% false-accusation risk among
> single-sitting fast human writers. If the UI exposed raw revisions instead, the same
> human would show ~288 entries. **The heuristic is entirely an artifact of UI grouping —
> use raw revision timing/ops, never UI entry count.** (Base rates make it worse: if most
> docs are human, most "few entries" docs are human regardless.)

**Caveats:** Google's grouping gap and merge policy are unpublished (modeled 10–30 min);
multi-day writers dodge the heuristic while one-sitting writers get flagged — the flag
correlates with *work style*, not authorship; an adversary who splits sessions games it
from the other side.

---

## Bottom line (verified signal hierarchy)

| Signal | Strength | Quantified basis |
|---|---|---|
| **Single op ≥100 chars** (op granularity) | **very strong, categorical** | sim: 0% of 1800 human reps + 0% voice vs 100% paste/API; B-invariant; misses 4-char-op LLM streams (volume catches those); assumes fine-grained server ops (§7.3) |
| >60 chars/2.5 s or >100 chars/5 s | **very strong** | p < 2×10⁻⁹ for all w ≤ 120 WPM; above physiological ceiling (41.7 / 83.3); sim: 100% TPR batch/LLM, 0.0% human FPR |
| Zero corrections in ≥2000 chars | **very strong** (raw log complete) | P ~ 10⁻¹⁸ … 10⁻⁶⁷; rule-of-three bound p < 3/L; sim: humans ~37 delete bursts/1000ch, D2 FPR 0.0% — but use correction *rate* (~15/1000 cut) to separate dictation (5/1000) from forgers (0/1000) |
| **MAD-robust bucket CV < ~0.25** (with ≥20 revs, ≥7 chars/bucket) | **strong** (the regularity statistic to use) | sim: 99.7% of all 16 auto-typer variants incl. paragraph-pause evasion; human FPR 2.3%; d = 4.1 vs sophisticated forger; **plain SD-based CV fails the paragraph-pause forger (d = 0.55)**; B-specific operating point (§7.3) |
| Modal-bucket concentration | strong (supporting) | sim: d = 3.6 vs sophisticated forger |
| Missing text-conditioned pauses / zero-runs | **strong** | composition shows 2–4 empty-bucket runs per 30 min; smooth scripts show none |
| Constant speed over hours | **strong** | humans fatigue/warm up/drift; scripts stationary (sim: stationarity d = 1.9 — weakest survivor) |
| 1000 words in <6 min | **impossible** | 6000 chars / 16.67 chars/s sprint floor |
| UI "few entries" | **very weak / invalid** | grouping collapses humans and bots to ~1 entry; ~90–100% FP on fast humans |
| Average WPM alone | **weak** | auto-typers pace inside the human range (sim: d = 0.01) |
| Revision-gap rhythm | **information-free** | quantised to B: median gap = B exactly for every continuous mode (sim-confirmed) |

> **Durable detection strategy is joint:** large-bucket censoring + correction
> microstructure + pause–text correlation + long-window stationarity + provenance.
> Marginal timing statistics alone are an arms race the forger can largely win.

---

## 7. Monte Carlo simulation results (Task B, audited)

Full deliverable: `simulations/simulate.py` (1,287 lines, pure stdlib, deterministic,
~6 s) and `simulations/results.md` (all tables). Design: 34 variants × 200 reps
(60 reps for B-sensitivity), 1,000 output chars each, keystroke events generated then
bucketed into B = 2.5 s save revisions (sensitivity B = 2.0/5.0).

🔍 **Audit:** re-ran the script — output **byte-identical** (deterministic ✓). Code
inspection confirmed: per-(variant, rep) independent seeds; ex-Gaussian IKI core
(µ=0.6m, σ=0.18m, τ=0.4m) with 60 ms rejection floor; pause mixture 60/30/10% at
U(0.3–1.2)/U(1.2–3)/U(3–15) s with an 18%-of-session-time budget; corrections at
3.5%/char with 1–4 backspaces + hesitation (calibrated to KSPC 1.156–1.178 vs target
1.173 ✓); detectors exactly as documented (D1∈{40,60,100,200}, D2 zero-deletes ∧ ≥1000
chars, D3 CV<0.25 ∧ ≥20 revs, D5 MAD-robust-CV<0.25 ∧ ≥7 chars/bucket occupancy gate,
D4 = D1₆₀∨D2∨D3).

### 7.1 Calibration vs Dhakal 2018

Motor-core IKI reproduces the literature *shape* (skew 1.5–1.9 vs Dhakal's 1.98;
kurtosis 4–5 vs 7.1 — the 60 ms floor truncates the left tail); achieved net WPM within
~4% of target up to 70 WPM.

🔍 **Audit caveat:** the 90→81 and 120→85 WPM cells fall short because the 18% pause
budget + floor truncation bite as the motor mean approaches 60 ms. The report's gloss
("sustained 120 WPM is beyond human physiology") **overstates**: Dhakal *observed*
typists above 120 WPM. Correct reading: the pause-heavy calibration cannot sustain 120;
elite transcription carries a lighter pause load. Detector conclusions are unaffected
(human pool spans 20–90 WPM + composition; the 120-WPM regime is covered analytically
in §1: P(bucket≥40) = 3.6×10⁻³ even there).

### 7.2 Detector performance (B = 2.5 s; machine = positive class)

| Detector | batch/paste/API | LLM stream | auto-typers | humans (FPR) |
|---|---|---|---|---|
| D1 ≥100 chars/bucket | 100% | 100% | 0% | **0.0%** (1800 reps) |
| D2 zero deletes | 58%¹ | 100% | 100% | 0.0% |
| D3 plain CV < 0.25 | 0% | 0% | 75% (100% of naive jitter variants) | 0.1% |
| D5 **MAD-robust** CV < 0.25 | 0% | 0% | **99.7% (100% of all 16 variants incl. paragraph-pause)** | 2.3% |
| D4 composite | 100% | 100% | 100% | 0.1% |

¹ paste has 26% small follow-up edits; cut/paste-move always carries a delete op;
API/LLM are always clean → pool average 58%. D2 is a correction-*presence* test.

### 7.3 Findings that go beyond the analytical notes

1. **Op granularity is the strongest, most durable discriminator — with one caveat.**
   0% of 1,800 human reps (and 0% of voice reps) contain any single op ≥100 chars
   (typing = 1-char ops; voice phrases 20–60), vs 100% for paste and API batch. It is
   categorical (no threshold sweep) and B-invariant. 🔍 **Audit caveat:** (a) the
   generated headline overstates it — LLM streams emit 4-char token ops, so op-size
   misses them (volume catches them; results.md finding #2 and table 3a are correct);
   (b) it assumes Docs logs fine-grained per-event ops (supported by Somers' 2014
   single-char captures) — if the server ever coalesced consecutive same-position
   inserts, offline-sync replay could mimic a paste at op level (bucket-level stats are
   unaffected).
2. **Paragraph-pause evasion defeats plain CV — and MAD-based robust CV catches it.**
   Adding 2–5 s pauses every 60 chars lifts forger bucket-CV from 0.10 to 0.28–0.42
   (D3 detection drops to 0–4%), but the pauses are *outliers*, not variability:
   1.4826·MAD/median stays at 0.11–0.20 vs 0.30–0.41 for humans → D5 catches 100% of
   all auto-typer variants. **Design rule: use MAD, not SD, for regularity.**
3. **No B-independent regularity detector exists.** At B = 5 s, human and forger CVs
   converge (0.30 vs 0.16) and human FPRs explode (D3 10%, D5 38%); robust methods
   resist outliers, not averaging. Any regularity threshold must be re-derived per
   save-cadence (or estimated from a reference sample at the same B).
4. **Correction *rate*, not presence, is the true discriminator.** Humans ≈ 37 delete
   bursts/1000 chars; voice typing ≈ 5.0; non-correcting forger = 0. D2 (zero-deletes)
   clears dictation entirely; a rate cut between voice and human (~15/1000) still
   confuses lightly-correcting generated text with dictation.
5. **Confounder cost is the headline for deployment.** D1-100 flags **72% of legitimate
   dictation** and **100% of offline sessions**; the composite D4 flags the ordinary
   mixed document (one 150-char paste of the author's own notes + voice + composition)
   **100%** of the time. Real-document false-accusation rates are far above the
   pure-typing FPRs. The op *mix* inside a giant bucket (interleaved 1-char inserts +
   deletes = offline sync; one atomic block = paste) separates the two where volume
   cannot.
6. **Gap statistics are information-free at server resolution** (median gap exactly
   2.5 s for every continuous mode; p90/median ≈ 1.00) — the direct empirical
   confirmation of the §1/§3 resolution argument: revision-arrival "rhythm" is
   quantised to B. What survives is volume, op granularity, correction rate, and
   within-bucket regularity.
7. **Effect sizes vs the sophisticated forger** (60 WPM + 20% jitter + paragraph
   pauses + zero corrections; Cohen's d vs human pool): correction metrics 6.2 / 4.2
   (trivially strong, cheap to forge) → **robust CV 4.1** → modal-bucket concentration
   3.6 (a new statistic: fraction of revisions at the modal bucket size) → stationarity
   1.9 → plain bucket CV **0.55 (overlaps!** — paragraph pauses inflate it) → net WPM
   0.01 (useless).
8. **Arms-race endpoint, quantified:** a forger who fabricates ~35 realistic corrections
   per 1000 chars (KSPC ≈ 1.16) removes the two strongest document-level signals at
   almost no cost; robust regularity + modal concentration still separate (d = 4.1/3.6).
   A forger combining fabricated corrections with *heavier, irregular* pause structure
   (pauses every 20–30 chars) is not distinguishable from a fast tidy human on 1,000-char
   samples at 2.5 s resolution — matching the analytical §5 conclusion that only
   semantic-conditioned timing (pauses tracking *this* text), typo microstructure,
   cross-document consistency, and quota/clock artifacts remain.

### 7.4 Cross-validation with the analytical models (§1–6)

| Analytical prediction (§) | Simulation observation | Consistent? |
|---|---|---|
| Human bucket CV 0.25–0.8 (§3) | 0.33–0.63 (transcription), 0.63 (composition) | ✅ |
| Script bucket CV 0.02–0.09 (§3) | 0.08–0.12 (jitter variants; quantization-dominated) | ✅ same regime |
| ≥100 chars/2.5 s impossible for humans (§1: p<10⁻²⁹ at 120 WPM) | 0/1800 human reps; D1-100 FPR 0.0% | ✅ |
| ≥60 chars/2.5 s impossible (§1: ceiling 41.7) | D1-60: 0% human FPR; only composition bursts approach at D1-40 (10%) | ✅ |
| Zero corrections p~10⁻¹⁸⁺ for L≥2000 (§2) | humans always ≥ ~36 delete bursts/1000 chars; D2 FPR 0.0% | ✅ |
| Gap rhythm information-free (§3 caveat) | median gap = B exactly; p90/median ≈ 1.0 | ✅ |
| "Few UI entries" invalid (§6) | not simulated (UI grouping is outside the op-log layer) — analytical result stands | — |

---

## 8. Reviewer audit summary (2026-12-05)

Independent re-computation of the subagent's key claims:

| Claim | Audit result |
|---|---|
| Physiological ceilings 41.7 / 83.3 / 33.3 chars | ✅ exact |
| Poisson tail tables (1a, 1b) | ✅ within ~1.6× (one value: exact 2.1×10⁻⁹ vs claimed 1.3×10⁻⁹ — conclusions unaffected) |
| Renewal-process dispersion CV²_IKI = 0.219 (underdispersed) | ✅ exact — and a valuable subtlety |
| Quantization CV 0.056 at 40 WPM | ✅ exact (0.057) |
| Zero-correction bounds, rule of three, Poisson(25)≤2 = 4.7×10⁻⁹ | ✅ exact |
| χ² power table, "human vs script null" direction | ✅ reproduces exactly (df=n convention) |
| χ² power table, "script vs human null" direction, n≥3 | ⚠️ does not reproduce; corrected values are *higher* (detection easier) — conservative error, conclusions unchanged |
| Large-sample n ≈ 3.7 for CV 0.30 vs 0.05 | ⚠️ formula as written gives 2.7–3.0; exact table is operative |
| Session-plausibility arithmetic (6 min floor, 720 revisions) | ✅ exact |
| P(Pois(2.4)≤4) = 0.904 | ✅ exact |
| LLM streaming 7.2× ceiling | ✅ exact |

**Simulation audit (Task B):**

| Check | Result |
|---|---|
| Determinism | ✅ re-ran `simulate.py`; output byte-identical; 6.1 s runtime |
| Seeds | ✅ independent per (variant, rep): `MASTER_SEED + 100003·vi + rep` |
| Parameters vs brief/literature | ✅ ex-Gaussian core + 60 ms floor; pause mixture & budgets; KSPC calibrated 1.156–1.178 vs 1.173 |
| Detector definitions | ✅ D1∈{40,60,100,200}, D2, D3 (CV<0.25, ≥20 revs), D5 (MAD, occupancy gate ≥7 chars/bucket), D4 = D1₆₀∨D2∨D3 — all as documented |
| Headline consistency | ⚠️ generated headline claims op-size gives "the same 100%/0% split" for batch *including LLM streams* — false: LLM emits 4-char token ops (op-size misses them; volume catches them). results.md finding #2 and table 3a are correct; noted in §7.3 |
| 120-WPM calibration cell | ⚠️ achieved 85 WPM; report's "beyond human physiology" gloss overstates (Dhakal observed >120) — it is the pause-budget calibration, not physiology. Conclusions unaffected (§7.1) |
| Op-granularity assumption | ⚠️ assumes fine-grained per-event ops in the real log (supported by Somers' captures); server-side coalescing is undocumented — if it exists, offline-sync replay could mimic paste at op level. Bucket-level findings unaffected |
| Cross-validation vs §1–6 analytics | ✅ all six comparable predictions consistent (§7.4 table) |

Modeling choices accepted (with the subagent's own sensitivity notes): pause-mixture
dispersion parameters; correction-event cost c = 2.5; per-char error p = 0.02–0.05 band;
UI session-gap 10–30 min; 6000-char word load. None of the verdicts flips under 2×
perturbations of these choices.