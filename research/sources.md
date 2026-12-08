# Sources & Credibility Assessment

Every claim in notes `01`–`04` traces to a source below. Tiers reflect evidentiary
weight: peer-reviewed > official vendor docs > practitioner guides > vendor marketing.
Vendor sources are kept (they document the *detection practice* and the *evasion market*,
which is itself research data) but their claims about Google's mechanics were
cross-checked against Google's own documentation — see the conflict log at the end.

---

## Tier 1 — Peer-reviewed / primary research

| # | Source | What it provides | Where used |
|---|---|---|---|
| 1 | **Dhakal, Feit, Kristensson & Oulasvirta, "Observations on Typing from 136 Million Keystrokes," CHI 2018** (Best Paper honorable mention). n=168,960. DOI 10.1145/3173574.3174220. Project page + 1.4 GB public dataset: https://userinterfaces.aalto.fi/136Mkeystrokes/ | The central empirical source: WPM/IKI/keypress-duration/KSPC/rollover/error distributions; 60 ms IKI floor; skew 1.98/kurtosis 7.1; fast-vs-slow typist splits; 8-cluster typist taxonomy; bigram hand effects. Full text extracted to `extracts/chi18-dhakal-2018.txt` (pypdf) and every number in `01` re-verified against it. | 01 §2–3,7; 02 §2; 04 |
| 2 | **Chukharev-Hudilainen, "Pauses in spontaneous written communication: A keystroke logging study,"** Journal of Writing Research 6(1), 2014, 61–84. DOI 10.17239/jowr-2014.06.01.3 | Ex-Gaussian fit of spontaneous-typing IKIs; **500 ms** pause threshold; **>1.2 s** = propositional-level processing. | 01 §3–4; 02 S5; 04 |
| 3 | **Kaufer, Hayes & Flower (1986)** language bursts; **Baaijen & Galbraith (2018)** operationalization — accessed via "Understanding the keystroke log: the effect of writing task on keystroke features," Springer 10.1007/s11145-019-09953-8, and Brill chapter "Aligning Keystrokes with Cognitive Processes in Writing" (9789004392526/BP000014) | Burst = production run bounded by **≥2 s** pauses; modern definition: no IKI > 2 s, no revision, no insertion away from leading edge. | 01 §4; 02 S5 |
| 4 | **Xu, "Analyzing Pauses in Computer-Assisted EFL Writing"** (JSTOR 26229202, 2017; earlier conf. version 2014) | 3 s pause-threshold convention; pause distribution across writing segments. | 01 §4 |
| 5 | **Mohsen, "Second Language Learners' Pauses Over Different Times Intervals in L2 Writing Essays"** (psycholing, 2021) | 200 ms micro-pause convention in L2 research. | 01 §4 |
| 6 | **Révész et al., "Exploring Second Language Writers' Pausing and Revision Behaviors,"** SULA 2019 (Cambridge) | 2 s pause threshold used with Inputlog at scale. | 01 §4 |
| 7 | **Rosenqvist, "Developing pause thresholds for keystroke logging analysis"** (2015, DiVA fulltext) | Individualized pause thresholds — pauses are person-relative. | 01 §4,7 |
| 8 | **Van Waes et al., "Measuring and Assessing Typing Skills in Writing Research"** (UAntwerpen repository, 2021); **Strömqvist & Holmqvist, "What Keystroke Logging can Reveal about Writing"**; **Wengelin, "Investigating writing processes with keystroke logging"** (2023); **Inputlog** tool papers | The keystroke-logging field: burst/pause/revision analysis methodology; why per-person baselines matter. | 01; 02 §5 |
| 9 | **Teh, Yue & Teoh, "A Survey of Keystroke Dynamics Biometrics,"** Scientific World Journal 2013 (PMC3835878); **Monrose & Rubin**, Future Gen. Comp. Systems 16(4) 2000 + ACM CCS'97; **Crawford, "Keystroke dynamics: Characteristics and opportunities"** (FIT, 2010); **Shanmugapriya**, arXiv:0910.0817 | Keystroke-dynamics field overview: digraph/ODI features, 0.1 ms–1 s timing resolution sufficient, static vs dynamic typing, impersonation vs imposter dynamics. | 01; 02 §1 |
| 10 | **Killourhy & Maxion, "Comparing the Anomaly-Detection Performance of Five Keystroke-Dynamics Classifiers,"** DSN 2009 + CMU benchmark dataset (https://www.cs.cmu.edu/~keystroke/) | 51 typists × 400 reps, keydown/keyup timestamps ±200 µs, day-to-day variation by design; the standard dataset for keystroke anomaly detection. | 01 §3,7 |
| 11 | **Google DeepMind, "Scalable watermarking for identifying large language model outputs" (SynthID-Text),** Nature 634 (2024), s41586-024-08025-4; reference impl github.com/google-deepmind/synthid-text; IEEE Spectrum commentary | Google's actual production AI-text detection: statistical watermark in Gemini output; detection requires secret key; Frequentist (binomial p-value) and Bayesian detectors; ~20 M-response live trial. | 02 §0,5 |
| 12 | **Han & Li, "Robustness Assessment and Enhancement of Text Watermarking for Google's SynthID,"** arXiv:2508.20228 (2025) | SynthID-Text weaknesses: paraphrase/back-translation/copy-paste attacks degrade detectability. | 02 §5 |
| 13 | **Tian et al., "The KLiCKe Corpus: Keystroke Logging in Compositions for Knowledge Evaluation,"** JOWR (2025) | ~5,000 adult argumentative compositions with full keystroke logs — a public corpus of *composition* (not transcription) typing. | 01 §6 |
| 14 | **Beers et al., "Effects of transcription ability and transcription mode on translation"** (PMC6369520, 2017); **Fuchs, "Prosodic Boundaries in Writing: Evidence from a Keystroke Analysis"** (PMC5116534 / Frontiers, 2016) | Language-burst measures in production tasks; prosodic/syntactic correlates of typing pauses. | 01 §4,6 |
| 15 | **QIAT, "Handwriting / Keyboarding Rates"** (qiat.org resource PDF) | Composition-vs-transcription speed benchmarks ("composition speed will be lower than copying speed"; 10–20 WPM composition benchmarks). | 01 §6 |

## Tier 2 — Google official documentation & first-party technical accounts

| # | Source | What it provides |
|---|---|---|
| 16 | **James Somers, "How I Reverse-Engineered Google Docs to Play Back Any Document's Keystrokes,"** jsomers.net/features, Nov 2014 (author of Draftback) | The definitive public account of Docs internals: OT op log since ~May 2010; `/save` bundles with internal command format (`{"ty":"is","ibi":…,"s":…}`); undocumented `/document/d/{id}/revisions/load?start=&end=` readable by anyone with **edit** permission; µs timestamps; persistent per-character IDs surviving cut/paste; Kix/iframe architecture. 11+ years old — endpoint may have evolved, but Draftback still functions per 2026 sources. |
| 17 | **Google Docs Editors Help, "Find what's changed in a file"** (support.google.com/docs/answer/190843) + version-history pages | Version history requires edit permission (stated twice); named versions ≤ 40/doc prevent merging; "revisions may occasionally be merged"; owner deletion of unnamed versions (personal accounts); Show editors edition gating; mobile limitation. |
| 18 | **Google support thread 158562878** (Google staffer "Jo", 2022) | Revision frequency "may be variable depending on activity"; revisions "may occasionally be merged … to save storage space." No published cadence. |
| 19 | **Google support thread 31874635** | Docs version history "kept indefinitely" (vs Drive file versions' 100/30-day rules), subject to merging. |
| 20 | **Google Workspace Updates blog, May 2021, "Show editors"** | Per-span attribution feature rollout; paid-edition availability. |
| 21 | **Google Docs API "Usage limits"** (developers.google.com/workspace/docs/api/limits) | Write quota 600/min/project, **60/min/user/project**; read 3000/300; 429 + exponential backoff guidance; Docs MCP quotas. Bounds how fast programmatic writing can go. |
| 22 | **Google Docs API `batchUpdate` reference**; **Drive API "Changes and revisions overview"** | Programmatic edit surface; Drive file-revision system (separate from Docs version history). |
| 23 | **Google Docs voice-typing help** (support.google.com/docs/answer/4492226) | Voice typing inserts ASR-recognized text + voice edit commands — legitimate phrase-chunk input mode. |
| 24 | **Draftback** (draftback.com; Chrome Web Store listing) | Replay of the op log "like a movie"; pacing charts; data stays local; teacher-heavy usage; privacy note that edit access implies sharing the typing record. |

## Tier 3 — Practitioner / education-sector detection guides (the real-world detection surface)

| # | Source | What it provides |
|---|---|---|
| 25 | **East Central College faculty guide, "Using Google Docs to Detect Students' AI Usage"** (eastcentral.edu) | The canonical teacher workflow: require editable share; read version history; "real student writing sample should have lots of entries"; "AI-generated sample will have very few entries and text will appear all at once"; admits "this system can be beaten." |
| 26 | **UMBC DoIT, "Using Google Doc 'Versions' to Detect Student Originality vs. AI Abuse"** | Deterrence framing: knowing history is inspectable changes student behavior. |
| 27 | **EdSurge, Dec 2024, "Should Instructors Ask Students to Show Document Histories to Guard Against AI Cheating?"** | Mainstream discussion of version-history-as-evidence; "a huge chunk of writing suddenly pasted in from ChatGPT." |
| 28 | **checkmarkplagiarism.com, "Can Google Docs Revision History Help Teachers Detect AI?"** (2026) | "Forensic evidence … whether an essay was drafted incrementally." |
| 29 | **alicekeeler.com (2022); processfeedback.org** | Draftback in classroom practice; extension landscape. |
| 30 | **Reddit r/Professors: "Anyone else finding Google Docs version history not really that useful in preventing or catching AI use?"; r/ChatGPT: "Can teachers detect AI typing in Google docs"** | Skeptical data points: history is gameable, ambiguous (merging, offline, grouping), and not conclusive either way. |
| 31 | **rocketproof.ai, "Why Google Docs Version History and Keystroke Tracking Fail to Verify Learning"** (Nov 2026, Dr. Blaine Fisher) | Faculty-side critique of process-evidence workflows (vendor blog for oral-exam product, but cites real literature): manual transcription & drip-typing mimic natural drafting; snapshot compression + offline edits create paste-shaped histories for honest work; workload costs. **Academic citations surfaced here:** Weber-Wulff et al. 2023 (10.1007/s40979-023-00146-z — 14 AI detectors tested, unreliable, false accusations); Dawson et al. 2024 (10.1080/02602938.2024.2386662 — assessment validity vs enforcement); Jiang et al. 2024 (10.1111/jedm.12416 — keystroke-dynamics fairness risks); MLA-CCCC Joint Task Force on Writing and AI 2023 (surveillance warning). |

## Tier 4 — Vendor / ecosystem sources (detection-practice evidence; claims cross-checked)

| # | Source | What it provides | Reliability notes |
|---|---|---|---|
| 32 | **HumanPen blog, "What Google Docs Version History Actually Records"** (2026-08-28) | Term-count audit of four Google help pages: **0 hits** for "paste", "clipboard", "keystroke", "Gemini" in version-history context; verified quotes: edit-permission requirement, 40 named versions, merging, owner deletion commands, Show Editors edition list (Business Standard/Plus, Enterprise Standard/Plus, Education Plus), Office-editing feature gaps, offline-save caveat ("changes will save to your device … save to Drive once reconnected"; offline timestamps undocumented), Drive file-version 30-day/100-version rule + "Keep forever," Gemini-in-Docs "Accept suggestion" with no documented version label. | Vendor (AI-humanizer) but unusually citation-heavy; its Google quotes were spot-checked against the help pages and check out. Its *interpretive* claim ("neither side can read a jump as evidence of anything") is an argument, not a fact — note the both-directions framing is sound. |
| 33 | **copypaster.app guide, "Google Docs version history shows you pasted"** (2026-04-14) | Practitioner view of the paste signature ("hundreds of words in a single revision … timestamps either side seconds apart"); WPM guidance for auto-typers (60–100 "looks natural"; 65–90 with pauses = "indistinguishable"); comparison across Word/Notion/Confluence/Overleaf. | Vendor (auto-typer). **Contains a factual error:** claims version history can never be deleted — contradicted by Google's own documented owner-deletion commands (see conflict log). Useful as evidence of what the evasion market believes is checked. |
| 34 | **duey.ai guide, "How Google Docs Version History Works"** (2026-11-09) | Two-layer model (revision log vs version list); "Docs saves small revisions every few seconds while you type, so fast keystrokes get batched"; session grouping rules (gaps, editor change, naming); Draftback as replay tool; Show Editors plan notes. | Vendor (Auto Typer Pro / AI Humanizer / AI Detector). Mechanics descriptions consistent with Somers + Google docs; product claims self-serving. |
| 35 | **aintAI.io "Can Teachers See If You Copy and Paste in Google Docs?"**; **phrasly.ai / solvely.ai "Does Google Docs have AI detection?"** | Consensus: no paste notification/flag; no built-in AI detector in Docs; third-party detectors only. | Vendor blogs; claims consistent with Google's documented feature set. |
| 36 | **Google Workspace Marketplace "AI Detector – AI Checker" add-on listing** | Third-party content-based AI detection integrated in Docs/Gmail/Sheets (perplexity-style scoring, sentence highlighting). | Marketplace listing; confirms detection add-ons analyze *text*, not *behavior*. |
| 37 | **dictationdaddy.com typing-speed statistics; typingpractice.ai statistics** | US adult median ~38 WPM computer / ~29 phone (2026 representative study, n=10,613, median 37.8); hospital-study 60 WPM; phone 36.2 WPM + 2.3% uncorrected errors (2019). | Secondary aggregations of cited studies; use medians, not the typing-test-crowd 52 WPM, as "average human." |
| 38 | **Wikipedia: "Keystroke dynamics", "Words per minute"** | Overview + patent citations (US6151593 1986 typing-pattern authentication; US11914690 2024 typing-characteristics authentication). | Starting points; the cited patents are authentication, not Docs flagging. |
| 39 | **Adjacent-field patents (context only, not Google-Docs features):** US10171488B2 "User behavior profile" (anomalous user-behavior detection); US10686818 "Method and apparatus to detect non-human users"; US20260197335A1 "Human and bot behavior classification for API security"; HUMAN Security US12063239B2; Nobots/Google click-fraud IPR (US9595008) | Shows the technology exists industry-wide and that Google litigates in the bot-detection space. | Assignees/scope not all verified as Google; **no patent found describing a Docs feature that flags typing patterns** — consistent with the negative finding in `02` §0. |

---

## Conflict log (source contradictions found and resolved)

1. **Can version history be deleted?** copypaster (#33): "permanent, no way to delete."
   Google help pages (#17) + HumanPen's verified quotes (#32): owner of a personal-account
   doc **can** delete all unnamed versions / versions older than a point, permanently;
   named versions survive. → **Google docs win.** (Detection implication in `02` S9.)
2. **Retention limits.** "100 revisions / 30 days" is widely attributed to Docs; it
   actually belongs to **Drive file versions for non-native files** (#32, quoting Google;
   #19 for native Docs "indefinitely, may be merged"). → Separated in `03` §3.
3. **Average typing speed.** 52 WPM (Dhakal) vs ~38 WPM median (representative US studies,
   #37). Both true: 52 is a self-selected typing-test crowd (75% aged 11–30, 72% had
   typing courses, per #37's own caveat). → `01` §9 reports both with the bias noted.
4. **Is a big revision block proof of pasting?** Vendor guides (#33) say "obvious";
   HumanPen (#32) correctly notes Google documents no paste semantics and that offline
   sync, merging, and voice typing produce identical shapes. → `02` S1 lists confounders;
   the honest statement is "batch arrival ≠ provenance."
5. **Somers (2014) vs current endpoints.** The `/revisions/load` endpoint is undocumented
   and 11+ years old; 2026 sources (#32–34) confirm the revision-log/Draftback model
   still holds, but exact endpoint behavior may have changed. → Flagged in `03` §1.

## Research-grade resources (for follow-up work)

- **136M Keystrokes dataset** (1.4 GB zip, free for research with attribution):
  https://userinterfaces.aalto.fi/136Mkeystrokes/ — real IKI/keypress data to fit
  distributions instead of assuming ex-Gaussian parameters.
- **CMU keystroke dataset** (51 typists × 400 reps): https://www.cs.cmu.edu/~keystroke/
- **KLiCKe corpus** (~5,000 composition keystroke logs): JOWR article #13.
- **SynthID-Text reference implementation**: github.com/google-deepmind/synthid-text.
- **Draftback** for empirical replay of real docs: draftback.com.