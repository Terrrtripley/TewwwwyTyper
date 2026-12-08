# ERRORS.md — HumanTyper error & pitfall log

Symptom → root cause → fix, plus standing pitfalls. Append new entries; don't
delete old ones (they're the map of what bites).

## E1 — readText() returned '' on an empty doc

**Symptom:** `HTInput.readText()` returned empty even though 3 DOCS_modelChunk
script tags existed.
**Root cause:** parser read `parts[0].commands[0].s`, but on an empty doc the
first command is a style op (`{"ty":"as",...}`), which has no `.s`.
**Fix:** concatenate every `ty:"is"` insert command's `s` across all parts
(`collectInsertText`). See DECISIONS D8.

## E2 — Calibration returned winner:null on real Docs

**Symptom:** all 8 strategies reported `found:false`; `calibrate()` gave
`winner:null`.
**Root cause:** `DOCS_modelChunk` is a stale load-time snapshot on current Docs —
it never rewrites during a session, so readText never sees the sentinels even
though they landed.
**Fix:** fall back to S2 with `detected:false` instead of null (D7); treat
readText detection as best-effort.

## E3 — Calibration left sentinels in the doc

**Symptom:** after a run, `zz2qzz3qzz6qzz8q` remained at the top of the doc.
**Root cause:** cleanup backspace only ran when detection confirmed the sentinel;
with the stale chunk it never confirmed, so the working strategies' sentinels
(S2/S3/S6/S8) were left behind.
**Fix:** always `backspace(sentinel.length)` after testing each strategy (D6).

## E4 — Paragraph break not inserted

**Symptom:** typed text ran together on one line ("...not born.A second
paragraph...") instead of two paragraphs.
**Root cause:** `enter()` used beforeinput `insertParagraph` + input, which real
Docs does not honor for paragraph creation.
**Fix:** default `enter()` to a full Enter key sequence (keydown+keypress+keyup).
See DECISIONS D5.

## E5 — script.src threw "requires TrustedScriptURL"

**Symptom:** injecting a `<script src=...>` into the Docs page threw
`TypeError: Failed to set the 'src' property ... requires 'TrustedScriptURL'`.
**Root cause:** Docs enforces Trusted Types on script sources.
**Fix:** wrap the URL in a policy: `trustedTypes.createPolicy(name, {createScriptURL:u=>u})`
then `s.src = policy.createScriptURL(url)`. Use a fresh policy name per injection
(re-using a name throws).

## E6 — file:// script injection blocked

**Symptom:** `<script src="../engine/docs-input.js">` and an absolute
`file:///...` src both fired `onerror`.
**Root cause:** the in-app browser blocks `file://` subresources on a `file://`
/`oc-preview://` page.
**Fix:** serve `extension/` over localhost HTTP (`python3 -m http.server`) and
inject via `http://localhost:PORT/...` with a cache-buster query param.

## E7 — revisions/load fetch "Failed to fetch"

**Symptom:** `fetch('.../revisions/load?...')` threw `Failed to fetch`.
**Root cause:** the endpoint redirected cross-origin to accounts.google.com
ServiceLogin; fetch fails on the CORS-opaque redirect.
**Fix:** abandoned revisions/load for in-page verification; verify by screenshot
(D13).

## E8 — Mock mode-matrix evaluate timed out (60 s)

**Symptom:** a single `evaluate` running 7 mock modes × calibration exceeded the
60 s browser limit.
**Root cause:** too much work in one call (7 × up-to-8 s calibration polls).
**Fix:** split into per-mode calls, or test against the real Doc directly.

## E9 — Test harness false failures (3)

**Symptom:** `test-engine.js` initially failed "typed chars == net chars",
"total time within 30%", "wordByWord preserves char count".
**Root cause:** harness bugs, not engine bugs: (a) slips type wrong words then
retype, so typed > net by design (that's KSPC>1); (b) budget check didn't disable
idle breaks; (c) wordByWord compare used a different seed than the baseline.
**Fix:** reconstruct the final document and compare to source; disable breaks for
the budget check; use the same seed for the wordByWord compare. Engine selfTest
was already green throughout.

## E10 — DOM selection / caret not a usable detection signal

**Symptom:** after typing, `getSelection()` anchorOffset/textLen didn't change.
**Root cause:** Kix manages its own caret; the contenteditable's DOM selection
doesn't reflect inserts.
**Fix:** don't use selection for detection; use screenshot verification.

## E11 — body.innerHTML 'zz' false positive

**Symptom:** `body.innerHTML.includes('zz')` was true even though no typed text
was in the DOM.
**Root cause:** the 'zz' matched a resource hash inside a `<script src=...>` URL.
**Fix:** don't trust innerHTML/innerText for verification of typed text.

## E12 — Page fetch / script-src to localhost hangs from the https Doc page

**Symptom:** from https://docs.google.com in the user's Brave (via the opencode
browser extension), both `fetch('http://127.0.0.1:8711/…')` and an injected
`<script src="http://127.0.0.1:8711/…">` stay pending forever — no load, no
error, no console entry — while the same URLs answer in 2 ms from curl and from
an http:// page. The server log shows the request arriving.
**Root cause:** the browser suspends public→local network requests from the
secure page (Private Network Access / mixed-content handling); the page never
sees the response.
**Fix:** don't use the page's network for injection. Read the sources
server-side and eval them in the page's main world with the code embedded as
JSON string literals inside the eval expression (`(0, eval)(src)`); the UMD
footers then set window.HTEngine / window.HTInput. Note: browse `eval`'s `arg`
does not reach the expression's parameters — embed literals, don't pass args.

## E13 — Per-step overhead pushes runs past the time target

**Symptom:** a 60 s target ran 74 s wall (353 steps ≈ +39 ms/step) although the
plan's totalMs was 60.2 s.
**Root cause:** setTimeout granularity (~40 ms per timer in this environment,
even in a visible tab) + event-dispatch overhead accumulate per step; the old
loop slept each delay in full.
**Fix:** virtual-clock pacing in content.js runLoop (D15): steps are due at
`clockStart + Σ delayMs`; sleep only until due. Measured drift after fix:
0.03% vs plan, 0.86% vs target on a live Doc.

## E14 — popup-test harness: two self-inflicted bugs

**Symptom:** (a) the harness inline script never ran — the top document ended
up with a stray `<script src="/popup/popup.js">` tag and a truncated inline
script; (b) `setInput` threw "Failed to construct 'Event': Please use the 'new'
operator".
**Root cause:** (a) the inline script contained the literal string
`'<script src="popup.js"></script>'` as a `.replace()` search pattern — the
`</script>` inside that string terminates the inline script tag during HTML
parsing; (b) `new fw().Event(x)` parses as `(new fw()).Event(x)`, calling Event
as a plain function.
**Fix:** (a) escape as `<\/script>` inside any string literal in an inline
script; (b) hoist the constructor: `var E = fw().Event; … new E(...)`.

## Standing pitfalls

- Docs editor sink is a **contenteditable DIV (role=textbox)** in a same-origin
  iframe, not a `<textarea>`; findEditor must walk iframes and accept it.
- Typed text renders on the **Kix canvas** — not readable via innerText/innerHTML.
- **Trusted Types** on `script.src`; always inject via createPolicy.
- In-app browser **can't load unpacked extensions**; test by injection or use the
  user's real Chrome.
- `DOCS_modelChunk` **lags/never updates** in-session; never treat it as live.
- Synthetic **modifiers work** in an extension (Meta+A select-all works), unlike
  some automation harnesses that strip them.