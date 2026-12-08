# 02 — What Gets Flagged as Unnatural (Google Docs scope)

Companion to `01-how-humans-type.md` (the human baseline) and
`03-google-docs-data-model.md` (what data exists to analyze).
Quantitative thresholds: `04-quantitative-models.md`.

---

## 0. Framing: who actually does the flagging?

**Google Docs itself documents no typing-behavior detection.** This was verified multiple
ways:

- Google's version-history help pages never use the words "paste", "clipboard",
  "keystroke", or "Gemini" (a counted term-frequency audit across four help pages:
  0 hits each — HumanPen 2026). Google documents *that* revisions exist and *may be
  merged*; it documents no semantics for arrival patterns.
- Google Docs has **no built-in AI-text detector** (confirmed by multiple 2025–2026
  sources; the "AI detectors" people encounter are third-party Workspace Marketplace
  add-ons that analyze *text content*, not editing behavior).
- Google's one production AI-text detection mechanism is **SynthID-Text** (Nature 2024):
  a statistical watermark inside Gemini-generated text. Detection requires the secret
  watermarking key; there is **no public text detector** (Google's public SynthID
  detector covers images/video/audio only). It says nothing about *how* text arrived in
  a document.
- Google the company plainly has the telemetry and the patent estate to do behavioral
  analysis (typing-pattern authentication patents back to 1986, non-human-user detection
  patents, reCAPTCHA's input-behavior analysis), but **nothing is documented as a Docs
  feature**, and reCAPTCHA/Enterprise fraud tooling is a separate product (out of scope
  per project brief).

**Therefore, in the Google Docs world, "detection" is an interpretive practice** carried
out by people who have *edit access* to a document: teachers, employers, editors,
forensic/academic analysts. Their instrument set:

1. The **version history panel** (File → Version history) — grouped, merged, lossy.
2. The **raw revision log** via the undocumented `/revisions/load` endpoint or
   **Draftback** replay — per-revision ops, microsecond timestamps, per-character IDs.
3. **Show editors** (paid Workspace editions) — per-span attribution.
4. Third-party content-based AI detectors (perplexity/burstiness classifiers) — text
   statistics, not behavior.

Everything below is a signal available to those reviewers, ranked roughly by strength.

---

## 1. The resolution problem (what is observable where)

Per-keystroke rhythm (IKI, hold time, rollover) **never reaches the server log**. The
client batches changes into save bundles sent every few seconds. So:

| Data layer | Granularity | Who can access |
|---|---|---|
| Keystroke events | per key | only the client (keyloggers, browser extensions *during* editing) |
| Save bundles / revisions | every few seconds; ops = insert/delete/format strings + ranges; µs timestamps; persistent per-char IDs | anyone with **edit** permission (undocumented `/revisions/load`; Draftback) |
| Version-history UI entries | session-grouped snapshots, merged over time | anyone with edit permission |
| Drive file revisions | different system; 30-day/100-version rules; non-native files | anyone with file access |

Consequences:

- **Rhythm flags** (IKI distributions, rollover, hold-time biometrics) require client-side
  capture. They are *not* derivable from version history alone.
- **Arrival-pattern flags** (burst sizes, pacing, corrections, provenance, session
  structure) *are* derivable from the revision log / Draftback, and that is what real
  reviewers use.
- The UI version list is a **lossy summary**: Google merges revisions, groups sessions,
  and (for personal-account owners) unnamed versions can be deleted. An analyst who only
  looks at the panel sees less than exists; an analyst with Draftback sees the op log.

---

## 2. Signal taxonomy — what actually gets flagged, ranked

### S1. Batch / burst insertion — the paste signature ★★★★★
One revision in which hundreds–thousands of characters appear that did not exist
moments before, with little or no surrounding activity. Typing produces *many small*
revisions over time; pasting (or a Docs API `batchUpdate`, or an LLM output dump) produces
*one large* revision. This is the single most cited tell in teacher guides, the Draftback
community, and the auto-typer vendor ecosystem alike.
- **Why unnatural:** no human types 600 words in one save interval; the op contains no
  intermediate states, no corrections, no cursor micro-movement.
- **Confounders (human!):** offline sync arrival, voice-typing phrase chunks, template/
  boilerplate insertion, pasting one's own notes or a reference, API-generated content
  that is legitimately programmatic. A large insertion proves *batch arrival*, not
  *non-human authorship* — but reviewers in 2024+ increasingly read it as "AI".

### S2. Speed plausibility within a revision window ★★★★★
Characters-per-revision vs. the human ceiling: IKI floor ~60 ms → ~16.7 chars/s
instantaneous; elite sustained ~120 WPM ≈ 10 chars/s. With ~2.5 s save buckets, a
human bucket holds ~8 chars at 40 WPM, ~19 at 90 WPM, ~25 at elite speed; a *sprint*
bucket maxes around ~40. A bucket with 100+ chars is effectively impossible from
keyboarding alone (shorter if the bucket is longer). See `04` for the full threshold
table with false-positive analysis.
- **Confounders:** longer/unknown bucket boundaries, offline batches, paste (already S1),
  dictation at speech rate (~4 chars/s spoken — actually below typing!).

### S3. Absence of corrections / "too clean" ★★★★★ (combined)
Human typists spend ~6.3% of all keystrokes on corrections (KSPC ≈ 1.17); a 5,000-char
human-typed document carries O(hundreds) of correction events — backspace bursts,
deletions, rewording, strikethroughs in the diff view. A long document with **zero**
delete operations and no revision traces is essentially impossible for a keyboard typist
(P ≈ 0 under any plausible error model — quantified in `04`).
- **Why unnatural:** error/correction behavior is involuntary motor noise; removing it
  requires either never making errors (impossible at speed) or not typing at all.
- **Confounders:** dictation (no keystrokes to correct), API insertion, autocorrect/IME
  on mobile (some corrections happen client-side pre-commit), revision merging hiding
  small deletes, and genuinely careful re-typists (who still correct).

### S4. Timing stationarity / machine regularity ★★★★
Scripted input tends to produce near-constant chars-per-revision and near-constant
inter-revision gaps (low coefficient of variation); human production is **overdispersed**
and heavy-tailed (ex-Gaussian IKIs → bursty bucket sizes), with fatigue drift, attention
lapses, and session structure over hours.
- **Detectable at revision resolution** via: distribution of bucket sizes (variance/mean),
  CV of inter-revision gaps, run-lengths of empty periods, drift of net WPM over a session.
- **Important nuance:** fast human typists are *locally* regular (IKI SD ~12 ms at
  ~120 ms mean). Low variance alone ≠ machine. The discriminator is low variance **plus**
  high speed **plus** no linguistic pause structure **plus** stationarity over long
  samples **plus** (usually) no corrections. Quantified in `04`.

### S5. Pause structure mismatch with text ★★★★
Human gaps correlate with linguistic structure: longer after sentences, at clause
boundaries, before syntactically costly or low-frequency words (the 500 ms / 1.2 s / 2 s
hierarchy from `01` §4). A script that paces text uniformly produces gaps uncorrelated
with punctuation and syntax. Detectable from op log + text: correlate gap length with
preceding punctuation/position. Auto-typers that add "natural pauses between paragraphs"
fool the coarse version of this test but not the fine one (pauses not tied to *this*
text's syntax; identical pause placements across runs; no mid-sentence hesitation).

### S6. Provenance / character-ID archaeology ★★★★ (Draftback-level)
Docs assigns every character a persistent ID that survives cut/paste. Therefore:
- **Typed** text = new IDs appearing incrementally at the leading edge, interleaved with
  deletions of nearby IDs.
- **Pasted** text = a large block of *new* IDs appearing atomically.
- **Moved** text (cut + paste, even across documents via copy) = *existing* IDs
  reappearing elsewhere — the full history of a span is recoverable ("a four-dimensional
  view of a document" — Somers 2014).
- **Insertions away from the leading edge** = revision behavior; a document that only ever
  grows at the end is atypical of real drafting.
A document "written from scratch" that is actually assembled from relocated blocks is
visible at this layer. Most reviewers never look this deep; it is the strongest
forensic signal available.

### S7. Session structure and plausibility ★★★
- 1,000-word essay in a single 3-minute session ⇒ net ≥ 200 WPM *composition* — beyond
  the transcription ceiling (elite 120 WPM), let alone composition. Flagged.
- The inverse: 8 hours of typing at *exactly* constant 40 WPM with no breaks, no drift,
  no idle gaps — humans interrupt, drift, and stop.
- Time-of-day and inter-session rhythm (3 a.m. every night, perfectly periodic sessions)
  is a softer but real pattern reviewers notice.
- Quantified in `04` (words-vs-duration feasibility).

### S8. The "few entries" heuristic (the teacher rule) ★★ (weak alone, useful first pass)
Education-sector guides (East Central College, UMBC, EdSurge 2024) teach: real writing =
"lots of entries, text appearing gradually"; AI/paste = "very few entries, text all at
once". **This heuristic is confounded in both directions:**
- A genuine 40-minute human session can appear as **1–5 UI entries** (session grouping +
  merging), while its raw log holds hundreds of revisions → false accusation.
- A paced auto-typer produces *many* small entries → false exoneration at the UI layer.
- Offline sync creates one big late entry for honest work → false accusation.
So "few entries" must be drilled into via the raw log / Draftback before concluding
anything. The vendor guides admit the heuristic "can be beaten"; the beat is automated
(see §4).

### S9. Absence or deletion of history ★★★
- A document whose **first entry is a complete essay** (no growth, no drafts) is itself
  suspicious — especially if the claimed author's other docs show normal drafting.
- Google **documents** that the file owner (personal accounts) can delete all unnamed
  versions or versions older than a chosen point, permanently. A history that is missing
  *exactly the middle* (or entirely absent) is a flag, not an exoneration.
- Counterpoint (HumanPen's careful reading): because deletion and merging are documented,
  *any* reading of a gap is ambiguous — "the absence runs in both directions."

### S10. Attribution and collaboration anomalies ★★
- Show editors (paid editions) ties spans to accounts; a claimed sole author whose span
  attributions don't match, or "author" edits occurring in another user's session, flags.
- Single-editor docs where the edit rhythm changes mid-document (different "voice" in the
  log) suggest hand-off or generation-then-paste.
- Workspace admin audit logs show document access/sharing events (not typing-level) but
  can corroborate session claims.

---

## 3. What each input mode looks like in the record

| Mode | Revisions | Burst size | Gaps | Corrections | Provenance |
|---|---|---|---|---|---|
| Human typing, slow (25 WPM) | many small | 3–8 chars | irregular, 0.5–3 s+ | frequent | incremental, leading edge |
| Human typing, average (40–52 WPM) | many small | 5–15 chars | irregular + linguistic pauses | common | incremental + revisions/moves |
| Human typing, fast (90–120 WPM) | many, locally regular | 15–30 chars | regular *within* runs, pauses at boundaries | some (KSPC ~1.10) | incremental |
| Human composition | bursts + long gaps | words–sentences per burst | 1.2 s–minutes | heavy (revisions) | heavy moves/deletions |
| Paste | **1** | entire block | none inside | none | block of new IDs at once |
| Cut + paste (move) | 1 delete + 1 insert | block | none | none | **existing IDs relocate** |
| Voice typing | phrase chunks | 4–12 words | speech-paced (1–4 s) | few | chunk inserts |
| Mobile typing | many | small | slower, variable | more + autocorrect | incremental |
| Offline sync | **1 late batch** | minutes of work | long gap before | as typed | normal IDs, late arrival |
| Docs API `batchUpdate` | 1 per call | arbitrary (KBs) | script-paced (60 writes/min/user quota) | none (unless coded) | new IDs, atomic |
| LLM streamed live (~50 tok/s ≈ 200 chars/s) | 1 per ~2.5 s bucket | ~500 chars/bucket | none | none | new IDs, fast |
| Auto-typer paced 60–100 WPM + fake pauses/typos | many | 8–20 chars | tunable, structure-agnostic | optional (vendors sell "typos that get corrected") | incremental |
| Template / boilerplate insert | 1 | large | none | none | new IDs |

---

## 4. The practitioner ecosystem (and why it matters for "what gets flagged")

- **Teachers/employers** use the panel + Draftback. Draftback (James Somers, 2014) replays
  the op log "like a movie", shows pacing charts, deletions, moves, and even flags long
  stares ("the writer stared into space for 30 minutes"). Its Chrome Web Store listing
  notes heavy teacher use. This is the de facto detection instrument.
- **The evasion market proves the detection surface.** Vendors (Duey, copypaster,
  HumanPen, aintAI, etc.) sell "auto-typers" that inject AI text as keystrokes "with
  human rhythm", tuned WPM (they recommend 60–100), "natural pauses between paragraphs",
  and "optional typos that get corrected with backspace". Their marketing is evidence of
  what they believe gets checked: burst-arrival patterns, WPM plausibility, presence of
  corrections. Their existence means S1/S2/S8 are actively being gamed; S3/S5/S6 are the
  arms race frontier.
- **Source caution:** vendor claims about Google's behavior are unreliable. Example:
  copypaster (2026) asserts "Google Docs version history is permanent, no way to delete"
  — contradicted by Google's own help pages, which document owner deletion of unnamed
  versions (HumanPen verified the citations). Always prefer Google's documentation and
  the CHI/keystroke-logging literature over vendor blogs for mechanics.

## 5. Google's actual production detection surface (documented, for completeness)

| Mechanism | What it detects | Availability |
|---|---|---|
| SynthID-Text watermark | Gemini-generated text (statistical token-level mark) | Gemini app/web (and per Google staff, API/AI Studio/Antigravity); **detection key-gated, no public text detector**; research shows >90% scrubbing by paraphrase and false-positive concerns on short human text |
| Gemini in Docs "Accept suggestion" | nothing — no label documented on resulting versions | — |
| Workspace Marketplace add-ons | AI-likeness of *text* (perplexity/burstiness classifiers) | third-party, opt-in |
| Workspace audit logs | document access/share events (not typing) | admins |
| reCAPTCHA / fraud tooling | input-behavior signals | separate products, **out of scope** |

## 6. Why this evidence is weak as proof (limits of detection)

Any project built on these signals should internalize the failure modes — the literature
and faculty-side analysis are consistent that process evidence alone cannot establish
authorship or non-authorship:

1. **Both error directions are real.** Manual transcription of AI text over two evenings
   looks like steady iterative composition in the log; drip-typing extensions with
   "realistic pauses and backspaces" defeat the coarse signals entirely (Rocketproof 2026,
   synthesizing the assessment literature). Conversely, honest workflows — drafting in
   Word/Markdown/index cards, offline writing, dictation, pasting finished sections for
   formatting — produce paste-shaped or sparse histories and get falsely suspected.
2. **Snapshot compression destroys the signal it's supposed to provide.** Google groups
   edits into sessions and merges revisions; offline edits arrive as one late batch. The
   same log can look "pasty" for honest work and "typed" for laundered work depending on
   grouping, merging, and connectivity (Rocketproof 2026; HumanPen 2026 on undocumented
   offline timestamp semantics).
3. **Precedent: text detectors already failed this way.** Weber-Wulff et al. (2023,
   *Int. J. for Educational Integrity*, 10.1007/s40979-023-00146-z) tested 14 automated
   AI detectors and found them neither accurate nor reliable — false accusations against
   human writers were common. That collapse is *why* faculty moved to document forensics;
   the forensics has its own false-positive problem (above), so the swing of the pendulum
   does not solve the validity problem (Dawson et al. 2024, on assessment validity vs
   rule enforcement).
4. **Equity/fairness risks are documented for keystroke analytics specifically.** Jiang et
   al. (2024, *J. Educational Psychology Review* / Jedm, 10.1111/jedm.12416) show
   keystroke-dynamics models carry fairness risks across student groups. Neurodivergent
   writers (plan-then-type-fast), multilingual writers (draft in L1/L2 elsewhere), and
   commuters (offline) systematically deviate from any "steady multi-day template"
   (Rocketproof 2026). A detector tuned to one human stereotype discriminates against
   legitimate styles — the same problem keystroke biometrics faces (Teh et al. 2013:
   impostor vs genuine-user dynamics are person-relative; Rosenqvist 2015: even pause
   thresholds need individualizing).
5. **Institutional guidance warns against it.** The MLA-CCCC Joint Task Force on Writing
   and AI (2023) cautions against turning writing classrooms into surveillance
   environments; process tracking creates artificial writing conditions.
6. **Workload.** Reviewing revision history/playbacks across dozens of submissions is
   hours faculty don't have; a two-minute replay tells you when characters entered a tab,
   not whether the writer understands the argument (Rocketproof 2026).

**Design implication:** these signals are best used as *triage* (which documents deserve
human review) and *corroboration* (combined with content analysis, attribution, and
conversation), never as standalone verdicts. A detector that outputs "human: yes/no"
will inherit every false positive listed above.

**Conclusion for the project:** inside Google Docs, there is no automated "this typing is
unnatural" flag. The detection surface is: *revision-log forensics by humans with edit
access*, supported by Draftback-style replay, with the signal hierarchy S1–S10 above.
Anything built here should target exactly those signals — and the confounders in `01` §8
and §3 above, because a detector that ignores offline sync, dictation, merging, and fast
typists will drown in false positives.