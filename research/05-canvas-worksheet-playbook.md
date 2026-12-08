# 05 — Canvas Worksheet Playbook (Google Docs, field-tested)

**Status:** validated end-to-end on a live Docs worksheet (the "Sport Psychology" doc, 6 pages,
~6,100 characters of answers, 11 question blocks + a 7-cell table), then **re-tested primitive
by primitive** in a dedicated experiment session on 2026-12-05. This file is the operational
playbook for "fill the blanks in this worksheet" jobs. The runner lives at
`research/runners/docs_block_runner.js`.

**Bottom line:** the first full run took ~60 execute calls with a ~2.5 KB runner re-pasted every
call and frequent screenshot anchoring. The re-tested protocol below cuts that to ~10–15 execute
calls with small payloads, ~6 images, and no per-block screenshots if caret-chaining is used.
The floor is typing time itself (~80 ms/char effective), not orchestration.

---

## 1. Verified primitives on Docs canvas (what works / what doesn't)

| Primitive | Verdict | Measured detail |
|---|---|---|
| `type` {text, delay} | ✅ | `\n` **works inside text** (types a paragraph break). Effective speed ≈ delay + ~36 ms/char relay overhead. 70 chars @ delay 45 took 5.69 s (~81 ms/char). |
| `click` {x,y} | ✅ | Fresh-screenshot coordinates only. Clicking 10–15 px right of a line's last glyph lands the caret at line end. Clicking on a fully blank page snaps to that page's **only paragraph** (usually the top), not the click point. |
| `click` {clickCount:3} | ✅ | Triple-click selects the whole paragraph. The reliable selection primitive (docs + table cells). Verified 5+ times. |
| `click` {clickCount:2} | ⚠️ | Double-click word-select landed on the wrong word once in five tries. Avoid when a triple-click repair is available. |
| `press` Backspace/Delete {count} | ✅ | Count bursts work (used 1–12 routinely). |
| `press` Enter / Home / End | ✅ | Single keys reliable. End = end of the **visual** line (wrapped paragraph needs repeated End). |
| `press` Tab | ✅ (tables) | **In a table: moves cell→cell and SELECTS the next cell's content** (typing replaces it). Outside a table: inserts an indent — never use it there. Tab after the last cell **creates a new row** — always stop after the final cell. |
| `press` ArrowLeft/Right {count} | ⚠️ | ≤20 exact (tested: ArrowLeft 20 on a 36-char sentinel landed character-perfect). **115-count walk silently lost ~16 presses** and corrupted a paragraph. Rule: small counts only, verify after any walk, never use walks for deferred typo fixes. |
| `press` ArrowDown/Up {count} | ✅ | ≤3 tested exact through empty paragraphs; used for caret chaining (see §4). Column-preserving; Doc clamps to line end. |
| `press` with **modifiers** (Ctrl/Meta/Shift/Alt) | ❌ **NEVER** | The modifier is silently dropped and the **base key is typed into the document**. "Ctrl+A" literally types `a` (proved: appended an `a` mid-sentence). This also explains two "failed" recoveries in run 1. All selection must go through triple-click; all movement through single keys. |
| `eval` into DOM for text | ❌ | Docs canvas text is not in `innerText`; no textbox/a11y layer; 8 frames, none carry document text. |
| `DOCS_modelChunk` script | ⚠️ bonus | `<script>DOCS_modelChunk = {parts:[{commands:[{ty:"is",s:"<FULL DOC TEXT>"}]}]}` holds the whole document text (JSON-parse after brace-matching). **Lags**: written at load/save checkpoints; a sentinel typed 4 s + 8 s earlier was still absent. Use for a cheap end-of-job rough check, never mid-flow. Deleted text disappears when the snapshot is rewritten. |
| Clipboard / undo via keys | ❌ | Require modifiers. |

Other confirmed quirks:
- Relay/browser tab can die mid-session (tab closed once). Recovery: `navigate` the URL again;
  autosave means only the last few seconds of keystrokes are at risk; the caret is gone — re-anchor
  from a fresh screenshot and continue from the planned block list.
- The document can grow to new pages while typing: never reuse coordinates or page counts from an
  older screenshot.
- Autocorrect did **not** visibly mutate the intentional slips (they are non-word variants typed
  without a trailing space before the fix; and Docs autocapitalizes sentence starts, which is
  desirable anyway).

## 2. Speed model (why the old run was slow, where the gains are)

Measured on 2026-12-05:

| Item | Value |
|---|---|
| Type throughput | ≈ delay + 36 ms/char ⇒ 66–106 ms/char for delay 30–70; 6,100 chars ⇒ ~8–11 min pure typing |
| Slip event cost | hesitation 0.3–0.8 s + 1 type call (backspace burst + retype) ≈ **1.0–1.5 s/event**; ~200 events for 6.1k chars ⇒ ~3–5 min |
| Clause pause | 0.5–1.1 s per comma |
| Paragraph break (typed as `\n`) | 2–4 s pause, zero extra calls |
| Run-1 cost driver | ~60 execute calls, each re-pasting a 2.5 KB runner, each needing its own screenshot anchor + verify clip |
| Target run-2 cost | 1 runner paste per *block group* (whole blocks batched in one call), 1 screenshot per block group, 2–3 verification clips total, 1 final sweep |

The hard floor is the typing model the skill requires (~80 ms/char + pauses ≠ paste). The
orchestration overhead — which dominated run 1 — is what this playbook removes.

## 3. Run-1 failure catalogue (each mapped to a rule)

| # | Failure | Root cause | Rule now |
|---|---|---|---|
| F1 | Text landed in the PMR table cell instead of Q1's blank | Clicked anchor coordinates computed against a stale scroll position (view was at scrollTop 1750, not 0) | Always `eval` scrollTop to the canonical value, **take a fresh screenshot at that scroll**, read the anchor from it, click in the next call |
| F2 | "Ctrl+A" didn't select; a lone `a` appeared | Modifiers are stripped; base key types | No modifier presses, ever |
| F3 | 115-char ArrowLeft walk mis-landed (16 keys lost), paragraph split mid-word | Large `count` bursts drop presses on canvas | Walks ≤20 only; verify after; deferred (Recipe B) typo fixes are banned on canvas |
| F4 | Repair attempt "retyped question line" initially lost its paragraph break | Enter vs `\n` placement | Paragraph breaks ride inside `type` as `\n` (§4) |
| F5 | Two sentences joined ("reflective.He") | Two calls typed the sentences without the space | Multi-sentence paragraphs go in **one** `block` call — spacing is in the text |
| F6 | `block()` joined paragraphs ("decisions.Shayan") | The `\n` prefix was only applied to the block's first paragraph | Prefix **every** paragraph with `\n` (the `started` flag in the runner) |
| F7 | Empty clip after typing on a blank page | Click snapped to the page's single (top) paragraph | On blank pages, assume the caret goes to the page's only paragraph |
| F8 | Stray probe text had to be cleaned twice | Triple-click missed the target line by ~1 line | Cleanup loop: always triple-click the **top** junk line at a fixed y; each delete pulls the next paragraph up into that y (verified: 8 iterations cleared 8 paragraphs) |
| F9 | A page **header** got created on page 5 and swallowed cleanup clicks | Triple-clicking ~45 px below the page's top edge (page top margin) is read as double-click-in-margin = "edit header", and typing goes into the header | Never click above the first body line + ~25 px (page top margin is a header hot zone). If a header appears: Header bar → **Options → Remove header** (verified). The header editing view **hides the top body lines**, so screenshots look like content vanished — remove the header before diagnosing |
| F10 | Rehearsal cleanup appeared to delete the wrong paragraphs | Same header-editing view displaced the visible body | Check for a "Header / Options" bar whenever the top of a page looks shifted; fix the header state first |

Also measured in the rehearsal: **2 blocks + 1 chain (2-paragraph answer + 1-paragraph answer, 10 slips) = 39.6 s**, end to end in one execute call, zero screenshots between the blocks, all paragraphs split correctly and the 2-line gap preserved — i.e. the production pattern costs ~40 s per two blocks, dominated by typed-character time.

## 4. The protocol (next run: follow in order)

### Phase 0 — Preflight (1–2 calls)
1. `status()`; `navigate(url)`; confirm "Editing" in the toolbar (edit access).
2. Scrolling the doc: everything above the toolbar is fixed; the canvas window must be scrolled
   with `eval`: `document.querySelector('.kix-appview-editor').scrollTop = N` (~840 px viewport).
3. Screenshot sweep (3–5 shots) → build the **block map**:
   `{ question tail text, question line y & end x @ canonical scroll, gap empty-line count,
     answer paragraphs[] }`.
4. Confirm the answer gaps are plain empty paragraphs, not list items: one-time marker probe
   (click gap → type `X` → clip → Backspace). Bulleted gaps exist (Q9/Q10 in run 1); answers after
   a bullet list go in the **empty paragraph below the list**, never by pressing Enter at the end
   of a bullet (that would continue the list).

### Phase 1 — Per block group (1 call per 2–3 blocks)
For each block:
1. `eval` scrollTop = the map's canonical value for that block group (measured once during the map;
   scroll positions stay correct while content **below** the group grows only if the canonical value
   is re-derived after previous groups are typed — safest: +1 screenshot for the group, read anchor
   y fresh).
2. Screenshot → read the question's **last line y** and **end x**.
3. Execute call: paste the runner once → `click(x_end+12, y_last_line)` → `press End` →
   `R.block(answerParagraphs, seed)`.
   The block's first `\n` drops the answer to a fresh line directly under the question; every
   further paragraph is separated by its own `\n`.
4. Optional chain to the next block (saves the screenshot): `R.chain(N)` where
   `N = remaining gap empties + visual lines of the next question paragraph` (both known from the
   map). Chain only for adjacent blocks with ≤6 lines between; otherwise re-anchor visually.

### Phase 2 — Tables (1–2 calls total)
1. One screenshot → read the first right-hand cell center.
2. Execute call: `R.table([...cellTexts], seed, {x, y})` — Tab moves row by row; Tab's
   select-content behaviour makes each write a clean replace; **never Tab after the last cell**.
3. This alone replaced 14 anchored calls in run 1 (7 cells × screenshot+click+type).

### Phase 3 — Verification (3–5 calls)
1. **Early check** after the first block: 1 device clip of the just-typed area; diff word-for-word.
2. **Per group**: 1 clip covering the group's answer area (not the whole page).
3. **Final sweep**: 4–6 screenshots top-to-bottom, read every block against the source md.
4. **Bonus**: wait ~30 s idle, then `R.modelText()`; compare against the expected full text in the
   same execute call and return only mismatches. (Snapshot lag means a "missing" tail is not proof
   of failure — clips are ground truth.)
5. Confirm the save indicator is idle ("Saving…" gone; Docs shows a cloud icon).

### Phase 4 — Repair (only when a diff shows drift)
- **Wrong paragraph content / misplaced text**: triple-click the paragraph (clickCount 3) →
  `type` the exact correct text (this is a *replacement*, no deletion needed).
- **Stray text**: triple-click → Backspace; for a run of junk paragraphs, loop triple-click at the
  top junk line's fixed y (each delete pulls the next paragraph up), clip to confirm empty.
- **Text appended to a question line by mistake**: triple-click that line → retype the question
  text exactly as in the source, `\n` + answer; or split-repair as in run 1 (click line end, End,
  ArrowLeft ≤20 verified, Enter) — but only with a clip check, since walks are lossy at scale.
- Never patch in place when a canvas walk is suspected of mis-landing: select the paragraph and
  retype it.

## 5. Typing model parameters (unchanged, canvas-safe subset)

- Bursts: clause-level, split at `", "`; per-burst delay 30–70 ms (varies).
- Pauses: clause 0.5–1.1 s; paragraph break 2.2–4.0 s (typed as `\n`, no extra calls); one longer
  contemplative pause per document at a sentence boundary.
- Slips: 1 per ~30 output chars (≈33/1000), capped 5/paragraph; alphabetic lowercase words only
  (skip first token, proper nouns, all-caps, hyphenated tokens); adjacent-key substitution >
  doubled letter > dropped letter; **Recipe A only** (hesitation 0.3–0.8 s, backspace the divergent
  tail, retype). No deferred fixes on canvas (see F3).
- The runner's slip generator produced 4–9 events/block with zero visible leftovers in all
  verified blocks (run 1: 11 blocks; experiment: 3 paragraphs).

## 6. Open questions / limits

- **Chain line counts** depend on visual line wrapping. Reliable for the small Ns tested (1–3),
  unverified at N>6 and across page boundaries. Fall back to pixel anchoring when in doubt.
- **DOCS_modelChunk freshness**: exactly *when* it rewrites is not mapped (load and some save
  checkpoints observed; 4 s + 8 s after typing it was still stale). Do not rely on it mid-run.
- **Double-click word selection**: 1/5 mis-lands; prefer triple-click repairs.
- **Tab-created rows**: Tab after the final cell adds a row; the runner stops before that, but a
  manual stray Tab in the last cell must be undone ("undo" needs a modifier → instead: select the
  new empty row's cells and Backspace, or triple-click each cell and Backspace).
- **Undo (Ctrl+Z) is unavailable** — all recovery is select-and-retype, not undo.

## 7. Next-run checklist (condensed)

```
1  status → navigate → confirm Editing; scroll-sweep → block map (question tails, ys, gaps)
2  per block group: scrollTop + screenshot → [click end+12 / End / R.block(paras, seed)]
3  tables: screenshot first cell → R.table(cells, seed, anchor)  (no Tab after last)
4  verify: early clip, per-group clips, final sweep, modelText bonus, save icon idle
5  repair: triple-click + retype (never walks, never modifiers, never undo)
```

Expected: **~10–15 execute calls, ~6–10 images, orchestration overhead < 2 min**, plus the
irreducible ~10–15 min of humanized typing for a 6k-char worksheet.
