# 03 — What Google Docs Actually Records (and Who Can See It)

The detection surface only exists because of this data model. Primary technical source:
James Somers, *"How I Reverse-Engineered Google Docs to Play Back Any Document's
Keystrokes"* (2014) — still the best public description of the revision internals, from
the author of Draftback. Verified against Google's current help pages (via HumanPen's
2026 term-count audit) and the Docs API docs.

---

## 1. Storage architecture (the raw log)

- Since ~**May 2010**, every Google Doc is stored as an **operational-transform (OT) log**:
  a sequence of small operations — insert-string, delete-string-range, formatting — rather
  than snapshots. (OT exists to power real-time collaboration; playback is an
  "epiphenomenon".)
- The client sends **`/save`** requests containing op bundles accumulated since the last
  save. Internal command format (from Somers' captures):
  `{"ty":"is","ibi":24,"s":"."}` = insert-string at index 24;
  `{"ty":"ds","si":229,"ei":232}` = delete-string range.
- The server assigns **revision numbers** and **timestamps accurate to the microsecond**.
- The full revision range is retrievable via an **undocumented endpoint**:
  `https://docs.google.com/document/d/{docid}/revisions/load?id={docid}&start=N&end=M`
  — available to **anyone with edit permission** (Somers found the upper bound by binary
  search; this is what Draftback uses to replay existing documents).
- **Every character has a persistent unique ID** that survives edits, cut, and paste.
  Consequence: the complete provenance of any span is recoverable — where it was typed,
  where it was moved from, what it replaced. Draftback renders this as per-character
  genealogy ("a four-dimensional view of a document").
- Architecture note: typing goes into an off-screen textarea in an iframe; events are
  relayed via postMessage to the "Kix" edit surface (the visible cursor is a 2 px div).
  This is why client-side keyloggers and server-side revision logs see different things.

## 2. Temporal resolution (critical for detection)

- Revisions = **save bundles**, sent "every few seconds" while actively editing. Google
  has never published the exact cadence; a Google support staffer: frequency "may be
  variable depending on the activity in the document", and "revisions may occasionally be
  merged in version history to save storage space."
- **Per-keystroke timing does not reach the server.** The finest server-side unit is the
  bundle. All rhythm analysis (IKI distributions, hold times, rollover) is client-side
  only.
- **Offline editing:** with offline access on, changes save to the device and sync to
  Drive on reconnect. Google does **not** document what timestamps offline edits carry —
  so a long gap followed by a large arrival can be an honest offline session. This is a
  first-order confounder for any arrival-pattern detector.

## 3. The version-history UI (what a reviewer sees)

- File → Version history → See version history (Ctrl/Cmd+Alt+Shift+H). **Requires edit
  permission** — stated twice on Google's help page; viewers/commenters cannot browse it.
- Panel: versions newest-first; each entry carries **timestamp(s), editor name(s), and a
  diff** (additions highlighted in the editor's color, deletions struck through).
  Concurrent editors appear together on one entry.
- Entries are **grouped into sessions** with expand arrows ("a doc written over three
  evenings usually shows at least three distinct entries"); a single long sitting can be
  one line with nested smaller versions.
- Hover on "Last edit" (top right): who last updated and when.
- **Named versions:** up to **40 per document**; naming pins a point and (per Google)
  "make[s] sure your versions aren't merged"; named versions also survive the bulk-delete
  commands (§5).
- **Merging:** old revisions get folded together over time (storage); recent work is finer,
  older sessions coarser. Segmentation rules are **not published** — the UI grouping is
  an interpretation layer, not ground truth.
- **Mobile apps** don't offer the full history panel (desktop browser only).
- **Retention:** Google publishes **no** retention period or automatic-version cap for
  *native* Docs/Sheets/Slides history (HumanPen extracted every number from the relevant
  help pages: only the 40-named-versions and 15-names-per-spreadsheet figures exist).
  The widely-cited "100 revisions / 30 days" rule belongs to the **Drive file-version**
  system for *uploaded/non-native* files (PDFs, images, .docx stored as files), where
  versions can be pinned "Keep forever".

## 4. Show editors (per-span attribution)

- Select text → right-click → **Show editors**: who changed that span and when.
- **Edition-gated:** Workspace Business Standard, Business Plus, Enterprise Standard,
  Enterprise Plus, Education Plus. Not available on personal Gmail accounts or lower
  editions — so per-passage attribution is often simply absent.
- Analogue in Sheets: per-cell edit history, with Google-documented gaps (added/deleted
  rows/columns, formatting changes, formula-driven changes "might not show up").

## 5. Deletion and the owner's powers

- Google's help pages document, for the **file owner** (personal accounts):
  "As the file owner, you can manage your document's version history to remove historical
  content" — either **delete all unnamed versions** or **delete versions older than a
  chosen point**. Both are permanent and cannot be undone. Named versions are spared.
- Detection implication (both directions): a *missing* history is itself a signal; but
  because deletion is documented and easy, *any* absence is also consistent with
  housekeeping. HumanPen's phrase: "the absence runs in both directions."
- (Vendor correction: copypaster's 2026 guide claims history can never be deleted —
  false per the citations above.)

## 6. Office-editing mode (.docx edited inside Docs)

- Version history exists and auto-saves in Office format; **but**:
  - "Make a copy of an old version" is **unavailable** in this mode (Google's documented
    feature list) — the standard way to extract a dated artifact.
  - Comments live in **Drive file versions** (30-day rule), edits in Docs version history.
  - Editing a Gmail attachment edits a *copy* stored in Drive; someone else can replace
    the underlying file mid-session.
  - Remedy per Google: convert to a native Google Doc (which "makes a copy").

## 7. Programmatic writing surfaces (how non-keystroke text legitimately enters)

| Surface | Mechanism | Limits / record signature |
|---|---|---|
| **Docs API** `documents.batchUpdate` | insertText / replaceAllText / deleteContentRange etc., one request = one or more revisions | write quota **600/min per project, 60/min per user per project** (429 + backoff beyond); arbitrary-size inserts; no keystrokes at all |
| **Apps Script** | DocumentApp API, same effect | execution-time limits (6 min consumer / 30 min Workspace per execution), daily quotas |
| **Drive API revisions** | file-level versions | separate system; 30-day/100-version rules unless pinned |
| **Voice typing** (Tools → Voice typing) | ASR inserts recognized phrases; voice commands edit/format | phrase-chunk arrivals at speech rate; no keystrokes |
| **Docs MCP server** | `update_doc` tool | same write quotas as Docs API |

All of these produce legitimate "batch-shaped" revisions. A detector that flags batch
arrivals must treat programmatic/dictation provenance as a confounder (it cannot be
distinguished from a paste by the log alone — only by correlation with other evidence).

## 8. Access matrix (who can see what)

| Actor | Version UI | Raw op log (`/revisions/load`, Draftback) | Show editors | Audit logs |
|---|---|---|---|---|
| Anyone with **edit** access | ✅ | ✅ (undocumented endpoint; no Google approval needed) | depends on edition | — |
| Viewer / commenter | ❌ | ❌ | ❌ | — |
| File owner (personal acct) | ✅ + **delete unnamed versions** | ✅ | depends | — |
| Workspace admin | ✅ (policy-dependent) | ✅ | ✅ (edition) | ✅ (access/share events) |
| Google internally | everything (it stores it) | everything | everything | everything |
| Public / outside parties | ❌ | ❌ (no public API for revisions) | ❌ | ❌ |

Note the asymmetry that makes this whole research area exist: **the revision log is one
of the most granular behavioral records Google stores, and it is exposed in full to
anyone the document is shared with as editor** — "whenever they share a Google Doc with
someone, they're *also* sharing an extremely detailed record of them typing the thing"
(Somers 2014). There is no public "typing analytics" product around it; the gap is
filled by Draftback and, increasingly, by AI-academic-integrity workflows.

## 9. Known gaps that can hide evidence (detector caveats)

1. Revision merging (storage) — granularity decays with age.
2. UI session grouping — a 40-min session can render as 1–5 entries.
3. Offline sync — arrival timestamps may not reflect edit times (undocumented).
4. Named-version deletion / owner deletion — permanent, documented.
5. Copies and downloads do **not** documentedly carry version history (Google's copy
   page mentions only comments; download pages never mention history).
6. Office-editing mode — feature reductions above.
7. Formatting-only changes may not surface as text revisions (Sheets documents such gaps
   explicitly; Docs' analog is inferred, not documented).
8. Mobile/offline clients may batch differently.

**Net:** the raw op log is the ground truth layer for any detection work; the UI is a
summary that can both hide and fabricate patterns. Tools built here should consume the
op-log layer (Draftback-style) and treat UI entries only as a presentation.