// docs_block_runner.js — Auto_Typer execute-side runner for Google Docs (canvas) worksheets
// ============================================================================
// Verified 2026-12-05 on a live Docs worksheet. Everything here uses only
// tools.browse.type / press / wait_for and the primitives proven to work on
// Docs canvas (see research/05-canvas-worksheet-playbook.md).
//
// USAGE (inside one `execute` call):
//
//   const R = mkRunner(813894220, tools.browse);
//   // caret must already be at the END of the line you anchor to
//   // (caller does: fresh screenshot -> click right of line end -> press End)
//   const slips = await R.block([
//     "First answer paragraph, typed with commas, where clause pauses land.",
//     "Second paragraph gets its own paragraph break automatically."
//   ], 401);
//   await R.chain(3);                       // optional: ArrowDown n + End to next anchor
//   const t = await R.table([              // optional: fill a table row-by-row
//     "Goal Setting answer...", "Imagery answer...", "..."
//   ], 500, { x: 995, y: 588 });           // anchor click for the FIRST right-hand cell
//
// Notes:
// - Every paragraph is prefixed with "\n" (paragraph break typed inside a type
//   call — verified to work in Docs). The caller must anchor at the END of the
//   previous line (normally the question's last line), so paragraph 1 lands on
//   a fresh line right under it.
// - Slips are Recipe A only (immediate divergent-tail fix). Deferred (Recipe B)
//   walks are FORBIDDEN on canvas — measured to silently corrupt appends.
// - One slip event per ~30 output chars (~33/1000), capped 5 per paragraph.
// - Returns a log of "correct->wrong" pairs for the verification record.
// ============================================================================

function mkRunner(T, B) {
  const ADJ = {
    a: "qwsz", b: "vghn", c: "xdfv", d: "ersfcx", e: "wrsd", f: "rtgdcv",
    g: "tyfhb", h: "yugjn", i: "uojk", j: "uihkmn", k: "iojlm", l: "opk",
    m: "njk", n: "bhjm", o: "ipkl", p: "ol", q: "wsa", r: "etdfg",
    s: "awdexz", t: "rygfh", u: "yiojh", v: "cfgb", w: "qeads", x: "zsdc",
    y: "tughb", z: "asx"
  };
  const PROPER = new Set(["Andre", "Shayan", "Inverted", "SMART", "NACH", "NAF"]);

  function slipFor(word, seed) {
    const L = word.length;
    if (L < 5) return null;
    const lw = word.toLowerCase();
    const kinds = ["sub", "dbl", "drop"];
    for (let k = 0; k < 3; k++) {
      const kind = kinds[(seed + k) % 3];
      for (let t = 0; t < 8; t++) {
        const ix = 1 + ((seed * 7 + t * 5) % (L - 2));
        let ww = null;
        if (kind === "sub") {
          const opts = ADJ[lw[ix]].split("").filter(x => x !== lw[ix]);
          ww = lw.slice(0, ix) + opts[(seed + t) % opts.length] + lw.slice(ix + 1);
        } else if (kind === "dbl") {
          ww = lw.slice(0, ix + 1) + lw[ix] + lw.slice(ix + 1);
        } else {
          ww = lw.slice(0, ix) + lw.slice(ix + 1);
        }
        // alphabetic-only, non-identical, not a known autocorrectable misspelling
        if (ww !== lw && /^[a-z]+$/.test(ww)) return ww;
      }
    }
    return null;
  }

  // Types one paragraph (optionally prefixed with "\n") with clause bursts,
  // slips (Recipe A), clause pauses. Returns slip count.
  async function para(S, seed, leadNl) {
    const toks = [...S.matchAll(/[A-Za-z]+/g)];
    const cands = toks.map((m, i) => ({ m, i }))
      .filter(o => o.i > 0 && o.m[0].length >= 5 && o.m[0] === o.m[0].toLowerCase() && !PROPER.has(o.m[0]));
    const n = S.length >= 60 ? Math.min(5, Math.round(S.length / 30)) : (S.length >= 40 ? 1 : 0);
    const chosen = [];
    for (let j = 0; j < n; j++) {
      const c = cands[Math.min(cands.length - 1, Math.floor((j + 0.5) * cands.length / n))];
      if (c && !chosen.includes(c)) chosen.push(c);
    }
    const slips = chosen.map((o, j) => {
      const w = o.m[0], ww = slipFor(w, seed + j * 13);
      return ww ? { s: o.m.index, e: o.m.index + w.length, c: w, w: ww } : null;
    }).filter(Boolean).sort((a, b) => a.s - b.s);

    // split into clause pieces at ", " keeping the comma+space in the piece
    const pieces = [];
    let base = 0, rest = S;
    while (true) {
      const i = rest.indexOf(", ");
      if (i < 0) { pieces.push({ t: rest, b: base }); break; }
      pieces.push({ t: rest.slice(0, i + 1) + " ", b: base });
      rest = rest.slice(i + 2); base += i + 2;
    }

    let started = false;
    for (let pi = 0; pi < pieces.length; pi++) {
      const p = pieces[pi];
      let cur = 0;
      for (const s of slips) {
        const rs = s.s - p.b, re = s.e - p.b;
        if (rs < 0 || re > p.t.length) continue;
        const pre = started ? "" : (pi === 0 && leadNl ? "\n" : "");
        started = true;
        await B.type({ tab: T, text: pre + p.t.slice(cur, rs) + s.w, delay: 30 + ((seed * 17 + pi * 29 + cur * 3) % 41) });
        let i = 0;
        while (i < s.w.length && i < s.c.length && s.w[i] === s.c[i]) i++;
        await B.wait_for({ tab: T, ms: 300 + ((seed * 31 + rs) % 500) });      // hesitation
        await B.press({ tab: T, key: "Backspace", count: s.w.length - i });    // divergent tail only
        await B.type({ tab: T, text: s.c.slice(i), delay: 35 + ((seed * 7) % 25) });
        cur = re;
      }
      const tail = p.t.slice(cur);
      if (tail) {
        const pre = started ? "" : (pi === 0 && leadNl ? "\n" : "");
        started = true;
        await B.type({ tab: T, text: pre + tail, delay: 30 + ((seed * 13 + pi * 23 + tail.length) % 41) });
      }
      if (pi < pieces.length - 1) await B.wait_for({ tab: T, ms: 500 + ((seed * 41 + pi * 67) % 700) });
    }
    return slips.map(s => s.c + "->" + s.w);
  }

  // Types a whole answer block (array of paragraphs). Paragraph breaks are
  // typed as part of the text ("\n") with a 2-4 s pause before each.
  async function block(paras, seed) {
    const log = [];
    for (let i = 0; i < paras.length; i++) {
      if (i > 0) await B.wait_for({ tab: T, ms: 2200 + ((seed * 13 + i * 97) % 1800) });
      log.push(...await para(paras[i], seed + i * 7, true));
    }
    return log;
  }

  // Caret chaining: ArrowDown n then End -> end of the mapped line.
  // Keep n small (<= 20); large counts silently drop presses on Docs canvas.
  async function chain(n) {
    await B.press({ tab: T, key: "ArrowDown", count: n });
    await B.wait_for({ tab: T, ms: 150 });
    await B.press({ tab: T, key: "End" });
  }

  // Fill table cells left-to-right, row-by-row using Tab.
  // VERIFIED: Tab in a Docs table moves cell->cell AND selects the next
  // cell's content (typing replaces it). NEVER Tab after the last cell
  // (that creates a new row).
  async function table(cells, seed, anchor) {
    if (anchor) {
      await B.click({ tab: T, x: anchor.x, y: anchor.y });
      await B.wait_for({ tab: T, ms: 600 });
      await B.press({ tab: T, key: "End" });
    }
    const log = [];
    for (let i = 0; i < cells.length; i++) {
      if (i > 0) {
        await B.press({ tab: T, key: "Tab" });   // -> next row's left cell
        await B.press({ tab: T, key: "Tab" });   // -> next row's right cell (content selected)
        await B.wait_for({ tab: T, ms: 250 });
      }
      log.push(...await para(cells[i], seed + i * 11, false));
    }
    return log;
  }

  // Optional rough end-of-session text check. DOCS_modelChunk LAGS (written at
  // save checkpoints), so use only as a bonus; screenshots remain ground truth.
  async function modelText() {
    const r = await B.eval({ tab: T, expression: `(() => {
      const cs=[...document.querySelectorAll('script')].map(s=>s.textContent).filter(t=>t.includes('DOCS_modelChunk'));
      const big=cs.sort((a,b)=>b.length-a.length)[0]||'';
      const st=big.indexOf('{'); let d=0,q=false,esc=false,end=-1;
      for(let j=st;j<big.length;j++){const c=big[j];
        if(q){ if(esc)esc=false; else if(c==='\\\\')esc=true; else if(c==='"')q=false; }
        else { if(c==='"')q=true; else if(c==='{')d++; else if(c==='}'){d--; if(d===0){end=j+1;break;}} }
      }
      try{ const o=JSON.parse(big.slice(st,end)); return o.parts[0].commands[0].s||''; }catch(e){ return ''; }
    })()` });
    return (r && r.value) || "";
  }

  return { para, block, chain, table, modelText };
}
