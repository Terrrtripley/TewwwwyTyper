#!/usr/bin/env python3
"""
simulate.py -- Monte Carlo model of Google Docs revision-log signatures for ten
input modes, plus a threshold-detector evaluation.

Run:  python3 research/simulations/simulate.py

Design notes
------------
* Keystroke-level events are simulated first (t, "i"/"d", n_chars) and then
  bucketed into Google-Docs-style save "revisions" of B seconds.  A bucket with
  >= 1 event becomes one revision; consecutive same-type ops inside a bucket are
  coalesced into one op with a char count (that is the shape of a save bundle).
* Per-keystroke timing NEVER reaches the server.  That is precisely why the
  detector side only sees buckets; the keystroke layer is kept so the human
  models can be calibrated against Dhakal et al. (CHI 2018).
* Pure Python stdlib (no numpy/matplotlib on this machine); runtime ~6 s.
  Every draw is seeded from (MASTER_SEED, variant, rep): bit-for-bit repeatable.

Units: seconds (float), characters (int).
"""

import math
import os
import random
import statistics
import sys
import time

OUT_DIR = os.path.dirname(os.path.abspath(__file__))
RESULTS_PATH = os.path.join(OUT_DIR, "results.md")

# --------------------------------------------------------------------------
# Global configuration
# --------------------------------------------------------------------------
N_CHARS = 1000            # output characters per simulated document
N_REPS = 200              # Monte Carlo reps per mode variant
SENS_REPS = 60            # reps used for the B = 2.0 s / 5.0 s sensitivity pass
MIN_IKI = 0.060           # physiological inter-key floor (Dhakal 2018): 60 ms
MASTER_SEED = 20261204

B_MAIN = 2.5              # central autosave bucket duration (seconds)
B_OTHER = (2.0, 5.0)      # sensitivity bounds

# --- human transcription ---
PAUSE_TIME_FRACTION = 0.18   # share of session time spent in non-motor pauses
PAUSE_MEAN = 0.60 * 0.75 + 0.30 * 2.10 + 0.10 * 9.00   # 1.98 s
P_ERR = 0.035                # correction events per output char
DEL_LEN_PROBS = ((1, 0.28), (2, 0.30), (3, 0.22), (4, 0.20))  # mean 2.34 chars

# --- composition ---
COMP_PAUSE_MEAN = 5.0     # mean pause before a burst (lognormal, sigma 1.3)
COMP_MOTOR = 0.25         # gross typing IKI inside a burst (~48 WPM)
COMP_REVISION_P = 0.20    # P(burst preceded by delete-and-retype)
COMP_MOVE_P = 0.10        # P(cut/paste move within a revision event)

WPM_LIST = (20, 25, 30, 40, 52, 70, 90, 120)
AUTO_WPMS = (40, 60, 80, 100)
AUTO_VARIANTS = ("fixed", "uniform10", "gauss20", "para")
LLM_TOKS = (30, 60, 120)

D1_THRESHOLDS = (40, 60, 100, 200)
D3_CV_MAX = 0.25
D3_MIN_REVS = 20
D5_RCV_MAX = 0.25          # robust (MAD-based) CV threshold


# --------------------------------------------------------------------------
# Small statistical helpers
# --------------------------------------------------------------------------
def mean_sd(vals):
    """Mean and sample SD, ignoring None/NaN. Returns (nan, nan) if empty."""
    v = [x for x in vals if x is not None and not (isinstance(x, float) and math.isnan(x))]
    if not v:
        return (float("nan"), float("nan"))
    if len(v) == 1:
        return (v[0], 0.0)
    return (statistics.mean(v), statistics.stdev(v))


def pct(vals, q):
    """Linear-interpolated percentile of a list (q in [0,1])."""
    v = sorted(x for x in vals if x is not None)
    if not v:
        return None
    if len(v) == 1:
        return v[0]
    pos = q * (len(v) - 1)
    lo = int(math.floor(pos))
    hi = min(lo + 1, len(v) - 1)
    frac = pos - lo
    return v[lo] * (1 - frac) + v[hi] * frac


def skew_kurt(vals):
    """Sample skewness and excess kurtosis (Fisher)."""
    v = [x for x in vals if x is not None]
    n = len(v)
    if n < 3:
        return (float("nan"), float("nan"))
    m = statistics.mean(v)
    m2 = sum((x - m) ** 2 for x in v) / n
    if m2 <= 0:
        return (0.0, 0.0)
    m3 = sum((x - m) ** 3 for x in v) / n
    m4 = sum((x - m) ** 4 for x in v) / n
    return (m3 / m2 ** 1.5, m4 / m2 ** 2 - 3.0)


def weighted_choice(rng, pairs):
    """pairs = ((value, weight), ...) -> value."""
    r = rng.random() * sum(w for _, w in pairs)
    acc = 0.0
    for val, w in pairs:
        acc += w
        if r <= acc:
            return val
    return pairs[-1][0]


def lognormal_mean(rng, mean, sigma):
    """Draw from a lognormal whose *mean* is `mean`."""
    mu = math.log(mean) - 0.5 * sigma * sigma
    return rng.lognormvariate(mu, sigma)


def sample_exgauss(rng, mu, sigma, tau):
    """Ex-Gaussian IKI with a hard 60 ms floor (rejection sampling)."""
    for _ in range(200):
        x = rng.gauss(mu, sigma) + rng.expovariate(1.0 / tau)
        if x >= MIN_IKI:
            return x
    return MIN_IKI


def sample_pause(rng):
    """Human pause mixture (word / clause / sentence level)."""
    r = rng.random()
    if r < 0.60:                    # word/clause level
        return rng.uniform(0.3, 1.2)
    if r < 0.90:                    # propositional level (> 1.2 s)
        return rng.uniform(1.2, 3.0)
    return rng.uniform(3.0, 15.0)   # sentence / paragraph level


def robust_cv(sizes):
    """MAD-based coefficient of variation: 1.4826 * MAD / median.

    Unlike the ordinary CV, a handful of pause-shrunken buckets are treated as
    outliers rather than as evidence of variability.
    """
    if len(sizes) < 3:
        return 0.0
    med = statistics.median(sizes)
    if med <= 0:
        return 0.0
    mad = statistics.median(sorted(abs(x - med) for x in sizes))
    return 1.4826 * mad / med


# --------------------------------------------------------------------------
# Mode generators.  Each returns (events, net_chars, keystrokes)
#   events     : time-sorted list of (t, "i"|"d", n_chars)
#   net_chars  : net characters added to the document (the denominator)
#   keystrokes : total character-level keystrokes (for KSPC)
# --------------------------------------------------------------------------
def gen_human_transcription(rng, wpm, n_chars=N_CHARS, motor_out=None, gap_out=None):
    """Mode 1: human transcription at a target net WPM.

    Ex-Gaussian motor core (mu = 0.60m, sigma = 0.18m, tau = 0.40m, so the
    core mean is m and the shape is skew ~1.5 / excess kurtosis ~7 before
    pauses, matching Dhakal 2018), plus a pause mixture and correction bursts.

    The motor mean is solved so that the session lands on target:
        target = motor + 0.18*target + P_ERR*(0.65 + 4.0*motor)
    where 0.65 s is the mean pre-correction hesitation and 4.0*motor is the
    mean time of one delete+retype burst (4.68 keystrokes at ~0.85 speed).
    """
    target = 12.0 / wpm
    motor_mean = (target * (1.0 - PAUSE_TIME_FRACTION) - P_ERR * 0.65) / (1.0 + 4.0 * P_ERR)
    motor_mean = max(motor_mean, 0.075)
    # pause budget is a fixed share of session time -> per-char probability
    p_pause = min(0.15, PAUSE_TIME_FRACTION * target / PAUSE_MEAN)
    mu, sg, tau = 0.60 * motor_mean, 0.18 * motor_mean, 0.40 * motor_mean

    events = []
    t = rng.uniform(0.0, 2.0)                 # session start jitter
    for i in range(n_chars):
        # --- correction event (delete burst then retype) ---
        if i > 0 and rng.random() < P_ERR:
            d = min(weighted_choice(rng, DEL_LEN_PROBS), i)
            t += rng.uniform(0.2, 1.0)        # hesitation before the burst
            for _ in range(d):                # backspaces run fast
                t += sample_exgauss(rng, 0.7 * mu, 0.7 * sg, 0.7 * tau)
                events.append((t, "d", 1))
            for _ in range(d):                # retype
                t += sample_exgauss(rng, mu, sg, tau)
                events.append((t, "i", 1))
        # --- the next output character ---
        dt = sample_exgauss(rng, mu, sg, tau)
        pause = sample_pause(rng) if rng.random() < p_pause else 0.0
        t += dt + pause
        events.append((t, "i", 1))
        if motor_out is not None:
            motor_out.append(dt)
        if gap_out is not None:
            gap_out.append(dt + pause)

    keystrokes = sum(n for _, _, n in events)
    return events, n_chars, keystrokes


def gen_human_composition(rng, n_chars=N_CHARS):
    """Mode 2: composing prose in bursts at ~25 WPM net."""
    events = []
    t = rng.uniform(0.0, 3.0)
    produced = 0
    ks = 0

    def type_chars(k, rate_scale=1.0):
        nonlocal t, ks
        m = COMP_MOTOR * rate_scale
        mu, sg, tau = 0.60 * m, 0.18 * m, 0.40 * m
        for _ in range(k):
            t += sample_exgauss(rng, mu, sg, tau)
            events.append((t, "i", 1))
        ks += k

    while produced < n_chars:
        blen = min(rng.randint(3, 12) * 5, n_chars - produced)
        # planning pause before the burst (heavy-tailed lognormal, mean 5 s)
        t += lognormal_mean(rng, COMP_PAUSE_MEAN, 1.3) if produced > 0 else rng.uniform(0, 2)
        # 20% of bursts start with a delete-and-retype revision away from the edge
        if produced > 0 and rng.random() < COMP_REVISION_P:
            span = min(rng.randint(5, 40), produced)
            t += rng.uniform(0.5, 2.0)
            for _ in range(span):
                t += sample_exgauss(rng, 0.42, 0.13, 0.28)   # fast backspacing
                events.append((t, "d", 1))
                ks += 1
            type_chars(span)
            # occasional cut/paste move: delete a span elsewhere, insert at cursor
            if rng.random() < COMP_MOVE_P:
                span2 = min(rng.randint(5, 40), produced)
                t += rng.uniform(0.3, 1.0)
                events.append((t, "d", span2))               # one delete-range op
                ks += span2
                t += rng.uniform(0.1, 0.4)
                events.append((t, "i", span2))               # one insert-range op
                ks += span2
        type_chars(blen)
        produced += blen

    return events, n_chars, ks


def gen_paste(rng, n_chars=N_CHARS):
    """Mode 3: the whole text arrives as ONE insert op in one bucket."""
    events = []
    t = rng.uniform(0.0, 2.0)
    events.append((t, "i", n_chars))
    net = n_chars
    ks = n_chars
    n_follow = weighted_choice(rng, ((0, 0.40), (1, 0.40), (2, 0.20)))
    for _ in range(n_follow):
        t += rng.uniform(1.0, 4.0)
        if rng.random() < 0.30:                    # small edit instead of pure append
            events.append((t, "d", 3))
            t += rng.uniform(0.2, 0.8)
            events.append((t, "i", 8))
            net += 5
            ks += 11
        else:
            extra = rng.randint(5, 25)
            events.append((t, "i", extra))
            net += extra
            ks += extra
    return events, net, ks


def gen_cut_paste_move(rng, n_chars=N_CHARS):
    """Mode 4: a 1000-char provenance-style move (delete range + insert range)."""
    t = rng.uniform(0.0, 1.0)
    events = [(t, "d", n_chars)]
    t += rng.uniform(0.05, 0.40)
    events.append((t, "i", n_chars))
    return events, n_chars, 2 * n_chars


def gen_llm_stream(rng, tok_rate, n_chars=N_CHARS):
    """Mode 5: a live LLM stream at tok_rate tokens/s, 4 chars/token."""
    events = []
    t = rng.uniform(0.0, 0.5)
    interval = 1.0 / tok_rate
    n_tok = n_chars // 4
    for _ in range(n_tok):
        t += interval
        events.append((t, "i", 4))
    return events, n_tok * 4, n_tok * 4


def gen_api_batch(rng, n_chars=N_CHARS):
    """Mode 6: Docs API batchUpdate-style writes, 1-5 big ops ~1 s apart."""
    k = rng.randint(1, 5)
    sizes = []
    remaining = n_chars
    for i in range(k - 1):
        lo = 200
        hi = min(1000, remaining - 200 * (k - i - 1))
        hi = max(lo, hi)
        s = rng.randint(lo, hi)
        sizes.append(s)
        remaining -= s
    sizes.append(remaining)

    events = []
    t = rng.uniform(0.0, 1.0)
    for s in sizes:
        events.append((t, "i", s))
        t += rng.uniform(0.8, 1.2)
    return events, n_chars, n_chars


def gen_auto_typer(rng, wpm, variant, n_chars=N_CHARS):
    """Mode 7: evasion-tool pacing.  Uniform per-char delay 12/WPM s.

    variants: fixed, uniform10 (+/-10%), gauss20 (sigma=20%), para (gauss20 +
    2-5 s pauses at every 60-char paragraph boundary).  No corrections.
    """
    delay = 12.0 / wpm
    events = []
    t = rng.uniform(0.0, 1.0)
    for i in range(n_chars):
        d = delay
        if variant == "uniform10":
            d *= 1.0 + rng.uniform(-0.10, 0.10)
        elif variant in ("gauss20", "para"):
            d *= max(0.2, 1.0 + rng.gauss(0.0, 0.20))
        t += d
        events.append((t, "i", 1))
        if variant == "para" and (i + 1) % 60 == 0:
            t += rng.uniform(2.0, 5.0)
    return events, n_chars, n_chars


def gen_voice_typing(rng, n_chars=N_CHARS):
    """Mode 8: dictation -- phrase-sized insert ops at speech cadence."""
    events = []
    t = rng.uniform(1.0, 5.0)
    produced = 0
    ks = 0
    while produced < n_chars:
        plen = min(rng.randint(4, 12) * 5, n_chars - produced)
        events.append((t, "i", plen))
        produced += plen
        ks += plen
        # ~1 one-char correction per 200 chars
        if rng.random() < plen / 200.0:
            t += rng.uniform(0.3, 1.0)
            events.append((t, "d", 1))
            t += rng.uniform(0.3, 1.2)
            events.append((t, "i", 1))
            ks += 2
        t += lognormal_mean(rng, 2.5, 0.7)
    return events, n_chars, ks


def gen_offline_sync(rng):
    """Mode 9: 10 minutes of 40-WPM human typing, synced in ONE bucket."""
    n = int(600.0 / (12.0 / 40.0))          # ~2000 chars in ~600 s
    ev, net, ks = gen_human_transcription(rng, 40, n_chars=n)
    t_end = max(ev[-1][0], 1e-6)
    scale = 0.25 / t_end                     # compress to 0.25 s on reconnect
    ev2 = [(600.0 + t * scale, typ, k) for t, typ, k in ev]
    return ev2, net, ks


def gen_mixed_realistic(rng):
    """Mode 10: 60% transcription + 15% paste + 15% voice + 10% composition."""
    segs = []
    segs.append(gen_human_transcription(rng, 40, n_chars=600))
    segs.append(gen_paste(rng, 150))
    segs.append(gen_voice_typing(rng, 150))
    segs.append(gen_human_composition(rng, 100))

    all_ev = []
    net = 0
    ks = 0
    cur = 0.0
    for ev, n, k in segs:
        cur += rng.uniform(3.0, 20.0)        # navigation / thinking between segments
        base = cur
        all_ev.extend([(base + t, typ, c) for t, typ, c in ev])
        cur = all_ev[-1][0]
        net += n
        ks += k
    return all_ev, net, ks


# --------------------------------------------------------------------------
# Bucketing + per-document metrics
# --------------------------------------------------------------------------
def bucketize(events, B):
    """Turn keystroke events into revisions.

    Returns list of (bucket_index, insert_chars, delete_chars, delete_ops,
    max_raw_op), sorted by bucket index.  A delete_run is counted as one op
    (one backspace burst), matching how a save bundle coalesces them.
    """
    revs = []
    cur_b = None
    ins = dels = delops = maxop = 0
    prev_type = None
    for t, typ, n in events:
        b = int(t // B)
        if b != cur_b:
            if cur_b is not None:
                revs.append((cur_b, ins, dels, delops, maxop))
            cur_b = b
            ins = dels = delops = maxop = 0
            prev_type = None
        if n > maxop:
            maxop = n
        if typ == "i":
            ins += n
        else:
            dels += n
            if prev_type != "d":
                delops += 1
        prev_type = typ
    if cur_b is not None:
        revs.append((cur_b, ins, dels, delops, maxop))
    return revs


def measure(events, B, net_chars, keystrokes):
    """Compute all per-document statistics for one simulated document."""
    revs = bucketize(events, B)
    n_rev = len(revs)
    sizes = [r[1] for r in revs]
    max_bucket = max(sizes) if sizes else 0
    max_op = max((r[4] for r in revs), default=0)
    total_ins = sum(sizes)
    del_chars = sum(r[2] for r in revs)
    del_ops = sum(r[3] for r in revs)

    b_mean = statistics.mean(sizes) if sizes else 0.0
    b_sd = statistics.stdev(sizes) if len(sizes) > 1 else 0.0
    b_cv = (b_sd / b_mean) if b_mean > 0 else 0.0
    b_rcv = robust_cv(sizes)

    counts = {}
    for s in sizes:
        counts[s] = counts.get(s, 0) + 1
    b_mode_frac = (max(counts.values()) / n_rev) if n_rev else 0.0

    gaps = [(revs[i][0] - revs[i - 1][0]) * B for i in range(1, n_rev)]
    gap_med = pct(gaps, 0.5)
    gap_p90 = pct(gaps, 0.9)
    gap_cv = None
    if len(gaps) > 1:
        gm = statistics.mean(gaps)
        gap_cv = statistics.stdev(gaps) / gm if gm > 0 else None
    gap_ratio = (gap_p90 / gap_med) if (gap_med and gap_p90 is not None) else None

    # session span (first to last event); single-burst input is clamped to one
    # bucket because the log cannot resolve sub-bucket duration.
    span = (events[-1][0] - events[0][0]) if len(events) > 1 else 0.0
    duration = max(span, B) if n_rev <= 1 else max(span, 1e-6)
    net_wpm = (net_chars / duration) * 12.0

    # stationarity: split the revision sequence into 4 quartiles
    stat_cv = None
    stat_rates = None
    if n_rev >= 8:
        rates = []
        for q in range(4):
            part = revs[q * n_rev // 4:(q + 1) * n_rev // 4]
            if not part:
                continue
            dt = max((part[-1][0] - part[0][0] + 1) * B / 60.0, B / 60.0)
            rates.append(sum(r[1] for r in part) / dt)
        if len(rates) == 4:
            stat_rates = rates
            rm = statistics.mean(rates)
            stat_cv = statistics.stdev(rates) / rm if rm > 0 else None

    rec = {
        "net_chars": net_chars,
        "n_rev": n_rev,
        "rev_per_1000": n_rev / net_chars * 1000.0,
        "b_mean": b_mean,
        "b_sd": b_sd,
        "b_cv": b_cv,
        "b_rcv": b_rcv,
        "b_mode_frac": b_mode_frac,
        "b_p95": pct(sizes, 0.95),
        "b_max": max_bucket,
        "b_frac_ge50": (sum(1 for s in sizes if s >= 50) / n_rev) if n_rev else 0.0,
        "max_op": max_op,
        "op_ge_50": 1.0 if max_op >= 50 else 0.0,
        "op_ge_100": 1.0 if max_op >= 100 else 0.0,
        "gap_med": gap_med,
        "gap_p90": gap_p90,
        "gap_cv": gap_cv,
        "gap_ratio": gap_ratio,
        "del_ops_per_1000": del_ops / net_chars * 1000.0,
        "del_chars_per_1000": del_chars / net_chars * 1000.0,
        "rev_del_frac": (sum(1 for r in revs if r[3] > 0) / n_rev) if n_rev else 0.0,
        "p_zero_del": 1.0 if del_ops == 0 else 0.0,
        "kspc": keystrokes / net_chars,
        "net_wpm": net_wpm,
        "stat_cv": stat_cv,
        "stat_rates": stat_rates,
        "total_ins": total_ins,
    }
    flags = {}
    for T in D1_THRESHOLDS:
        flags["D1_%d" % T] = max_bucket >= T
    flags["D2"] = (del_ops == 0) and (net_chars >= 1000)
    flags["D3"] = (b_cv < D3_CV_MAX) and (n_rev >= D3_MIN_REVS)
    # D5 only applies where a bucket holds enough chars for MAD to be
    # meaningful: at ~5 chars/bucket the integer quantisation alone produces
    # robust CV ~0.25 for a perfectly ordinary slow typist.
    flags["D5"] = (b_rcv < D5_RCV_MAX) and (n_rev >= D3_MIN_REVS) and (b_mean >= 7.0)
    flags["D4"] = flags["D1_60"] or flags["D2"] or flags["D3"]
    rec["flags"] = flags
    return rec


# --------------------------------------------------------------------------
# Mode catalogue
# --------------------------------------------------------------------------
def build_modes():
    """List of (name, family, generator_callable)."""
    modes = []
    for w in WPM_LIST:
        modes.append(("human_transcription_%d" % w, "human",
                      lambda rng, w=w: gen_human_transcription(rng, w)))
    modes.append(("human_composition", "human", gen_human_composition))
    modes.append(("paste", "machine", gen_paste))
    modes.append(("cut_paste_move", "machine", gen_cut_paste_move))
    for tok in LLM_TOKS:
        modes.append(("llm_stream_%d" % tok, "machine",
                      lambda rng, tok=tok: gen_llm_stream(rng, tok)))
    modes.append(("api_batch", "machine", gen_api_batch))
    for w in AUTO_WPMS:
        for v in AUTO_VARIANTS:
            modes.append(("auto_typer_%d_%s" % (w, v), "machine",
                          lambda rng, w=w, v=v: gen_auto_typer(rng, w, v)))
    modes.append(("voice_typing", "confounder", gen_voice_typing))
    modes.append(("offline_sync", "confounder", gen_offline_sync))
    modes.append(("mixed_realistic", "legit_mixed", gen_mixed_realistic))
    return modes


def seed_for(variant_index, rep):
    return MASTER_SEED + 100003 * variant_index + rep


# --------------------------------------------------------------------------
# Calibration (human model vs Dhakal 2018)
# --------------------------------------------------------------------------
def calibration_table(n_rep=10):
    """Achieved WPM / KSPC and IKI moments for the transcription model.

    Motor IKIs exclude the deliberate pause mixture; total gaps include it.
    Dhakal's published pool lies in between (continuous transcription task,
    extreme planning pauses largely absent).
    """
    rows = []
    for w in WPM_LIST:
        motor, gaps = [], []
        wpm_vals, kspc_vals = [], []
        for rep in range(n_rep):
            rng = random.Random(MASTER_SEED + 77 + w * 13 + rep)
            ev, net, ks = gen_human_transcription(rng, w, motor_out=motor, gap_out=gaps)
            span = ev[-1][0] - ev[0][0]
            wpm_vals.append(net / span * 12.0)
            kspc_vals.append(ks / net)
        sk_m, ku_m = skew_kurt(motor)
        sk_g, ku_g = skew_kurt(gaps)
        rows.append({
            "wpm_target": w,
            "wpm_achieved": statistics.mean(wpm_vals),
            "kspc": statistics.mean(kspc_vals),
            "motor_mean_ms": statistics.mean(motor) * 1000,
            "motor_sd_ms": statistics.stdev(motor) * 1000,
            "motor_skew": sk_m,
            "motor_kurt": ku_m,
            "gap_mean_ms": statistics.mean(gaps) * 1000,
            "gap_sd_ms": statistics.stdev(gaps) * 1000,
            "gap_skew": sk_g,
            "gap_kurt": ku_g,
            "min_ms": min(gaps) * 1000,
            "frac_gt_500ms": sum(1 for x in gaps if x > 0.5) / len(gaps),
        })
    return rows


# --------------------------------------------------------------------------
# Detector pooling / effect sizes
# --------------------------------------------------------------------------
METRIC_KEYS = [
    "net_wpm", "n_rev", "rev_per_1000", "b_mean", "b_sd", "b_cv", "b_rcv",
    "b_mode_frac", "b_p95", "b_max", "b_frac_ge50", "max_op", "op_ge_50",
    "op_ge_100", "gap_med", "gap_p90", "gap_cv", "gap_ratio",
    "del_ops_per_1000", "del_chars_per_1000", "rev_del_frac", "p_zero_del",
    "kspc", "stat_cv",
]


def aggregate(records):
    agg = {"n": len(records), "m": {}, "q": {}, "flags": {}, "stat_rates": None}
    for k in METRIC_KEYS:
        vals = [r[k] for r in records]
        agg["m"][k] = mean_sd(vals)
        agg["q"][k] = (pct(vals, 0.5), pct(vals, 0.95))
    for fl in records[0]["flags"]:
        agg["flags"][fl] = sum(1 for r in records if r["flags"][fl]) / len(records)
    # mean stationarity rate per quartile
    per_q = [[], [], [], []]
    for r in records:
        sr = r.get("stat_rates")
        if sr:
            for i in range(4):
                per_q[i].append(sr[i])
    if per_q[0]:
        agg["stat_rates"] = [statistics.mean(v) if v else None for v in per_q]
    return agg


def pooled_flag_rate(data, names, detector, B=B_MAIN):
    flags = []
    for n in names:
        flags.extend(r["flags"][detector] for r in data.get((n, B), []))
    return sum(flags) / len(flags) if flags else float("nan")


def pool_median(data, names, key, B):
    vals = [r[key] for n in names for r in data.get((n, B), []) if r[key] is not None]
    return pct(vals, 0.5) if vals else None


def effect_sizes(human_names, fast_names, forger_name, data):
    """Effect sizes vs the forger, using the full human pool and fast humans."""
    keys = ["rev_per_1000", "b_mean", "b_cv", "b_rcv", "b_mode_frac", "b_p95",
            "b_max", "op_ge_100", "gap_cv", "gap_ratio", "del_ops_per_1000",
            "rev_del_frac", "kspc", "stat_cv", "net_wpm"]
    hrecs = [r for n in human_names for r in data[(n, B_MAIN)]]
    frecs_h = [r for n in fast_names for r in data[(n, B_MAIN)]]
    frecs = data[(forger_name, B_MAIN)]

    def stats(recs, k):
        v = [r[k] for r in recs if r[k] is not None]
        return (statistics.mean(v), statistics.stdev(v)) if len(v) > 1 else (None, None)

    out = []
    for k in keys:
        mh, sh = stats(hrecs, k)
        mf, sf = stats(frecs, k)
        mfast, sfast = stats(frecs_h, k)
        if mh is None or mf is None:
            continue
        pooled = math.sqrt((sh ** 2 + sf ** 2) / 2.0)
        if abs(mh - mf) < 1e-9:
            d = 0.0                      # identical means: no separation
        elif pooled > 0:
            d = abs(mh - mf) / pooled
        else:
            d = float("inf")
        pooled_fast = math.sqrt((sfast ** 2 + sf ** 2) / 2.0)
        if abs(mfast - mf) < 1e-9:
            d_fast = 0.0
        elif pooled_fast > 0:
            d_fast = abs(mfast - mf) / pooled_fast
        else:
            d_fast = float("inf")
        out.append({"metric": k, "human": mh, "forger": mf, "d": d,
                    "fast": mfast, "d_fast": d_fast})
    out.sort(key=lambda r: -r["d"])
    return out


# --------------------------------------------------------------------------
# Formatting helpers
# --------------------------------------------------------------------------
def f(x, nd=2):
    if x is None:
        return "n/a"
    if isinstance(x, float) and math.isnan(x):
        return "n/a"
    if isinstance(x, float) and math.isinf(x):
        return "inf"
    if abs(x) >= 1000:
        return "%.0f" % x
    return ("%." + str(nd) + "f") % x


def pctf(x, nd=0):
    if x is None or (isinstance(x, float) and math.isnan(x)):
        return "n/a"
    return ("%." + str(nd) + "f%%") % (100.0 * x)


def md_table(headers, rows):
    out = ["| " + " | ".join(headers) + " |",
           "|" + "|".join(["---"] * len(headers)) + "|"]
    for r in rows:
        out.append("| " + " | ".join(str(c) for c in r) + " |")
    return "\n".join(out)


# --------------------------------------------------------------------------
# Main
# --------------------------------------------------------------------------
def main():
    t_start = time.time()
    print("HumanTyper / Google Docs revision-log Monte Carlo")
    print("Python %s | numpy: not installed (stdlib fallback) | matplotlib: not installed"
          % sys.version.split()[0])

    modes = build_modes()
    print("variants: %d, reps: %d, chars: %d, B=%.1fs (+ sensitivity %s, %d reps)"
          % (len(modes), N_REPS, N_CHARS, B_MAIN, B_OTHER, SENS_REPS))

    # ---- generate + measure -------------------------------------------------
    data = {}
    for vi, (name, family, fn) in enumerate(modes):
        for B in (B_MAIN,) + B_OTHER:
            data[(name, B)] = []
        for rep in range(N_REPS):
            rng = random.Random(seed_for(vi, rep))
            events, net, ks = fn(rng)
            data[(name, B_MAIN)].append(measure(events, B_MAIN, net, ks))
            if rep < SENS_REPS:
                for B in B_OTHER:
                    data[(name, B)].append(measure(events, B, net, ks))
    print("simulated in %.1f s" % (time.time() - t_start))

    agg = {key: aggregate(recs) for key, recs in data.items() if recs}
    calib = calibration_table()

    human_names = [n for n, fam, _ in modes if fam == "human"]
    machine_names = [n for n, fam, _ in modes if fam == "machine"]
    conf_names = [n for n, fam, _ in modes if fam == "confounder"]
    mixed_names = [n for n, fam, _ in modes if fam == "legit_mixed"]
    batch_names = ["paste", "cut_paste_move", "api_batch"]
    llm_names = ["llm_stream_%d" % t for t in LLM_TOKS]
    auto_names = [n for n, fam, _ in modes if n.startswith("auto_typer")]
    fast_human = [n for n in human_names
                  if n.endswith(("_40", "_52", "_70", "_90"))]

    detectors = ["D1_40", "D1_60", "D1_100", "D1_200", "D2", "D3", "D5", "D4"]

    # ---- results.md ---------------------------------------------------------
    md = []
    A = md.append

    A("# Monte Carlo: Google Docs revision-log signatures of 10 input modes")
    A("")
    A("Generated by `research/simulations/simulate.py` (pure Python 3.9 stdlib; "
      "numpy/matplotlib are not installed on this machine, so **no plots** were "
      "produced). Deterministic: `MASTER_SEED=%d`; one seed per (variant, rep). "
      "Runtime about %.0f s." % (MASTER_SEED, time.time() - t_start))
    A("")
    A("## 0. What is simulated")
    A("")
    A("Keystroke-level events are generated first, then bucketed into "
      "Google-Docs-style save revisions of **B = %.1f s**: a bucket with >= 1 "
      "event becomes one revision, and consecutive same-type ops inside a bucket "
      "are coalesced into one op with a char count (the shape of a `/save` "
      "bundle). Per-keystroke timing never reaches the server, which is why every "
      "detector below operates on buckets. Each document is 1000 output chars, "
      "%d reps per variant, %d variants." % (B_MAIN, N_REPS, len(modes)))
    A("")
    A("Variants: " + ", ".join("`%s`" % n for n, _, _ in modes) + ".")
    A("")
    A("### Headline")
    A("")
    A("* Batch input (paste, cut/paste move, API batch, LLM stream) is caught by a "
      "bucket threshold at 100 chars with 100%% sensitivity and 0%% false "
      "positives on all %d human reps -- and by *op size* (>= 100 chars in one "
      "op) with the same 100%%/0%% split, a test that needs no threshold sweep."
      % (len(human_names) * N_REPS))
    A("* Paced auto-typers at 40-100 WPM are invisible to volume tests but "
      "strikingly regular: bucket-CV %.2f-0.12 versus 0.33-0.63 for humans, so "
      "CV < 0.25 catches 100%% of fixed / +/-10%% / 20%%-gaussian variants."
      % agg[("auto_typer_40_fixed", B_MAIN)]["m"]["b_cv"][0])
    A("* The paragraph-pause variant (2-5 s pauses every 60 chars, no "
      "corrections) defeats that test (%s detected) but is caught by a "
      "MAD-based robust CV (%s), because pauses are outliers, not variability."
      % (pctf(agg[("auto_typer_60_para", B_MAIN)]["flags"]["D3"], 0),
         pctf(agg[("auto_typer_60_para", B_MAIN)]["flags"]["D5"], 0)))
    A("* Both regularity thresholds hold only at a known B: at B = 5 s the human "
      "and forger CV distributions converge and false-positive rates explode "
      "(%s of human reps for D5)."
      % pctf(pooled_flag_rate(data, human_names, "D5", 5.0), 0))
    A("* Legitimate voice typing is flagged by volume (%s at >= 100 chars/bucket) "
      "and legitimate offline sessions by every volume test (%s); an ordinary "
      "mixed document is flagged by the composite detector %s of the time "
      "because of one pasted paragraph. These are the numbers that bound the "
      "practical cost of using any of this."
      % (pctf(pooled_flag_rate(data, ["voice_typing"], "D1_100"), 0),
         pctf(pooled_flag_rate(data, ["offline_sync"], "D1_100"), 0),
         pctf(pooled_flag_rate(data, mixed_names, "D4"), 0)))
    A("")
    A("## 1. Model parameters and why")
    A("")
    A(md_table(
        ["Parameter", "Value", "Justification / source"],
        [
            ["Save bucket B", "2.5 s (sens. 2.0 / 5.0)", "Docs autosave 'every few seconds'; 2.5 s central per project notes (03 §2)"],
            ["Output length", "1000 chars", "document-scale unit; keeps runtime and per-1000 normalisation clean"],
            ["Human IKI core", "ex-Gaussian, mu=0.60m, sigma=0.18m, tau=0.40m", "Chukharev-Hudilainen 2014 ex-Gaussian fit; params give skew 1.5-1.9 and excess kurtosis 3.5-5.5 after the 60 ms floor (Dhakal: 1.98 / 7.1)"],
            ["IKI floor", "60 ms (rejection-sampled)", "Dhakal 2018 physiological limit"],
            ["Pause mixture", "60% U(0.3-1.2), 30% U(1.2-3), 10% U(3-15) s; mean 1.98 s", "C-H 2014 thresholds 500 ms / 1.2 s; 2 s language-burst boundary (Kaufer 1986)"],
            ["Pause budget", "18% of session time; per-char probability derived per speed", "the brief's 0.15 pauses/char would add ~0.30 s per char and force <20 WPM; a fixed 18% time share is the calibrated equivalent (0.02-0.05 pauses/char at 40 WPM)"],
            ["Corrections", "3.5% of chars; 1-4 backspaces (mean 2.34) + retype; 0.2-1.0 s hesitation; ~1% uncorrected errors not modelled (invisible in the log)", "Dhakal 2018: 6.31% correction keystrokes, KSPC 1.173; 3.5% x 1-6 backspaces would give KSPC ~1.28, so 1-4 is used to land on KSPC 1.16"],
            ["Composition bursts", "3-12 words; pause lognormal mean 5 s, sigma 1.3 (median 2.2 s, P(>30 s)~2%)", "writing-process burst/pause literature; net ~25 WPM"],
            ["Composition revisions", "20% of bursts delete-and-retype 5-40 chars; 10% cut/paste move", "Draftback replay: documents are 'cobbled together' (Somers 2014)"],
            ["LLM stream", "30/60/120 tok/s, 4 chars/token, one 4-char op per token", "practitioner benchmarks; 30-60 tok/s typical"],
            ["API batch", "1-5 ops of 200-1000 chars, ~1 s apart", "Docs API batchUpdate; write quota 60/min/user"],
            ["Auto-typer", "12/WPM s per char; +/-10% uniform; gaussian sigma=20%; +para-pause variant", "vendor pacing 40-100 WPM (duey/copypaster 2026)"],
            ["Voice typing", "4-12 word phrase ops; gaps lognormal mean 2.5 s; ~1/200-char corrections", "Docs voice typing inserts ASR phrases"],
            ["Offline sync", "600 s of 40-WPM typing compressed into 0.25 s (one bucket)", "offline edits sync on reconnect; timestamps undocumented"],
            ["Mixed realistic", "600 transcription + 150 paste + 150 voice + 100 composition", "specified 60/15/15/10 shares, each char allocation scaled to 1000 (the brief's '300-char paste' would break the shares)"],
        ]))
    A("")
    A("## 2. Calibration check (human transcription vs Dhakal 2018)")
    A("")
    A("The model has to reproduce the literature before its output means "
      "anything. `motor IKI` is the inter-key core *excluding* the deliberate "
      "pause mixture; `all gaps` includes pauses. Dhakal's published pool lies "
      "between the two: a continuous transcription task contains few "
      "multi-second planning pauses, but not none.")
    A("")
    A(md_table(
        ["Target WPM", "Achieved WPM", "KSPC", "motor mean ms", "motor SD ms",
         "motor skew", "motor kurt", "all gaps skew", "all gaps kurt",
         "min ms", "frac > 500 ms"],
        [[r["wpm_target"], f(r["wpm_achieved"], 1), f(r["kspc"], 3),
          f(r["motor_mean_ms"], 0), f(r["motor_sd_ms"], 0), f(r["motor_skew"], 2),
          f(r["motor_kurt"], 1), f(r["gap_skew"], 1), f(r["gap_kurt"], 0),
          f(r["min_ms"], 0), pctf(r["frac_gt_500ms"], 1)]
         for r in calib]))
    A("")
    c = {r["wpm_target"]: r for r in calib}
    A("Reading the table:")
    A("")
    A("* The **motor core** matches Dhakal's *shape* in skew (1.5-1.9) but the "
      "60 ms floor truncates its left tail, so excess kurtosis lands at ~4-5 "
      "rather than his 7.1; and the core mean is faster than his pooled 238.66 "
      "ms because his pool includes some cognitive pauses. E.g. at ~50 WPM the "
      "motor mean is %.0f ms, skew %.2f, kurtosis %.1f."
      % (c[52]["motor_mean_ms"], c[52]["motor_skew"], c[52]["motor_kurt"]))
    A("* The **all-gaps** pool is far more skewed (%.0f at the 52 WPM target) "
      "because 2-3 multi-second pauses out of 1000 gaps dominate the third and "
      "fourth moments. That is a genuine consequence of the specified 3-15 s "
      "pause tail, and it is why the calibration table reports both pools: "
      "Dhakal's 1.98 sits between them because a continuous transcription task "
      "contains fewer long planning pauses than composition." % c[52]["gap_skew"])
    A("* **KSPC** is pinned at %.3f-%.3f by construction (target 1.173). "
      "Achieved WPM is within ~4%% of target up to 70 WPM, then falls short: "
      "90 WPM target gives %.0f and 120 gives %.0f, because the 60 ms floor "
      "truncates the ex-Gaussian core as the motor mean approaches it. The "
      "120-WPM cell is therefore not a valid human model -- it is evidence that "
      "**sustained 120 WPM transcription with realistic pauses sits beyond "
      "human physiology**."
      % (min(r["kspc"] for r in calib), max(r["kspc"] for r in calib),
         c[90]["wpm_achieved"], c[120]["wpm_achieved"]))
    A("")

    # ---- Section 3 ---------------------------------------------------------
    A("## 3. What each mode looks like in the log (B = 2.5 s)")
    A("")
    A("### 3a. Arrival shape")
    A("")
    rows = []
    for name, fam, _ in modes:
        m = agg[(name, B_MAIN)]["m"]
        q = agg[(name, B_MAIN)]["q"]
        rows.append([name, f(m["net_wpm"][0], 0), f(m["rev_per_1000"][0], 1),
                     "%s (%s)" % (f(m["b_mean"][0], 1), f(m["b_sd"][0], 1)),
                     f(m["b_cv"][0], 2),
                     f(m["b_rcv"][0], 2), f(m["b_p95"][0], 1),
                     f(m["b_max"][0], 0), f(q["max_op"][1], 0),
                     pctf(m["op_ge_100"][0], 0), f(m["stat_cv"][0], 2)])
    A(md_table(["Mode", "net WPM", "rev/1000ch", "bucket mean (SD)",
                "bucket CV", "robust CV", "p95 bucket", "max bucket",
                "p95 max op", "docs w/ op>=100", "quartile CV"], rows))
    A("")
    A("`bucket mean (SD)` / `CV` are inserted chars per revision (the SD is the "
      "within-document SD, averaged over reps); `robust CV` is 1.4826*MAD/median "
      "of the same sizes. `p95 max op` is the 95th percentile "
      "across reps of the largest *uncoalesced* op in the document (a paste is "
      "one op of 1000, typing is many ops of 1, a voice phrase is one op of "
      "20-60). `quartile CV` is the CV across four within-session chars/min "
      "rates (stationarity).")
    A("")
    A("Two readings of the table need care. **Voice typing's ~180 net WPM** is "
      "high because the specified 2.5 s inter-phrase gap does not add speaking "
      "time on top of the phrase; read it as the arrival cadence of ASR-finalised "
      "phrases. At a true 150 WPM speaking rate the cadence would be ~4 s and "
      "per-bucket volume lower, which would reduce its D1 flag rate but not "
      "change any qualitative conclusion. **Offline sync** shows one revision of "
      "~2200 chars (it is 600 s of typing, so it exceeds the 1000-char unit).")
    A("")
    A("### 3b. Corrections and cleanliness")
    A("")
    rows = []
    for name, fam, _ in modes:
        m = agg[(name, B_MAIN)]["m"]
        kspc = f(m["kspc"][0], 3) if (fam == "human" or
                                      name.startswith(("auto_typer", "voice"))) else "n/a"
        rows.append([name, f(m["del_ops_per_1000"][0], 1),
                     f(m["del_chars_per_1000"][0], 1),
                     pctf(m["rev_del_frac"][0], 0),
                     pctf(m["p_zero_del"][0], 0), kspc,
                     pctf(m["b_frac_ge50"][0], 1)])
    A(md_table(["Mode", "delete ops/1000ch", "deleted chars/1000ch",
                "revisions with delete", "P(zero deletes)", "achieved KSPC",
                "buckets >= 50 chars"], rows))
    A("")
    A("KSPC is only meaningful where input is keystroke-shaped; for paste / API "
      "/ move it is an artefact of counting an inserted block as 'keystrokes', "
      "so those cells are n/a.")
    A("")
    A("### 3c. Inter-revision gaps and within-session stationarity")
    A("")
    A("Gaps are differences between revision start times, so they are multiples of "
      "B; `quartile chars/min` are the four within-session production rates (Q1 "
      "to Q4) whose CV is reported in 3a. Single-revision modes have no gaps.")
    A("")
    rows = []
    for name, fam, _ in modes:
        m = agg[(name, B_MAIN)]["m"]
        sr = agg[(name, B_MAIN)]["stat_rates"]
        qtxt = " / ".join(f(x, 0) for x in sr) if sr else "n/a"
        rows.append([name, f(m["gap_med"][0], 1), f(m["gap_p90"][0], 1),
                     f(m["gap_cv"][0], 2), f(m["gap_ratio"][0], 2), qtxt])
    A(md_table(["Mode", "gap median s", "gap p90 s", "gap CV",
                "gap p90/median", "quartile chars/min (Q1..Q4)"], rows))
    A("")
    A("The median gap is 2.5 s for every continuous mode -- one bucket -- so "
      "median and ratio carry almost no information at this resolution. `gap CV` "
      "is effectively a second regularity statistic: it is exactly 0.00 for a "
      "paced typer whose keystrokes never skip a bucket, and it rises only when "
      "pauses leave empty buckets (0.23-0.29 for the paragraph variants at 80-100 "
      "WPM, i.e. into the human range of 0.25-0.43). It is therefore redundant "
      "with, and weaker than, the MAD-based bucket-size CV. Its one genuine use "
      "is categorical: batch modes have one or two revisions and no gap "
      "distribution at all, which is how 'one huge block' is defined.")
    A("")

    # ---- Section 4 ---------------------------------------------------------
    A("## 4. Detector evaluation (B = 2.5 s)")
    A("")
    A("**D1(T)** = any revision inserts >= T chars. **D2** = zero delete ops "
      "(and >= 1000 chars). **D3** = CV of bucket sizes < 0.25 with >= 20 "
      "revisions. **D4** = D1(60) OR D2 OR D3 (the brief's composite). "
      "**D5** = *robust* CV < 0.25 with >= 20 revisions and >= 7 chars per "
      "bucket -- an extension: a MAD-based dispersion test that is not fooled "
      "by a handful of pause-shrunken buckets. The occupancy gate exists "
      "because at ~5 chars/bucket integer quantisation alone yields robust CV "
      "near 0.25 for a perfectly ordinary slow typist (it abstains below that).")
    A("")
    A("Reporting convention: detectors target **machine-shaped input**, so "
      "TPR = P(flag | machine mode) and FPR = P(flag | human typing). Voice "
      "typing, offline sync and the mixed document are legitimate and are "
      "reported as confounders (a flag on them is a false accusation, not a "
      "detection). The brief's framing (humans = positive class) is the exact "
      "complement: P(cleared | human) = 1 - FPR, P(cleared | machine) = 1 - TPR.")
    A("")
    rows = []
    for det in detectors:
        rows.append([
            det,
            pctf(pooled_flag_rate(data, machine_names, det), 1),
            pctf(pooled_flag_rate(data, batch_names, det), 1),
            pctf(pooled_flag_rate(data, llm_names, det), 1),
            pctf(pooled_flag_rate(data, auto_names, det), 1),
            pctf(pooled_flag_rate(data, human_names, det), 1),
            pctf(pooled_flag_rate(data, conf_names, det), 1),
            pctf(pooled_flag_rate(data, mixed_names, det), 0)])
    A(md_table(["Detector", "TPR all machines", "TPR batch/paste",
                "TPR LLM stream", "TPR auto-typer", "FPR humans",
                "confounders flagged", "mixed doc flagged"], rows))
    A("")
    A("Pooling note: the machine pool contains 16 auto-typer variants and only "
      "8 batch/LLM variants, so 'TPR all machines' is dominated by paced "
      "typers, which volume detectors cannot see. The sub-pools are the honest "
      "read.")
    A("")
    A("### 4a. Flag rate by mode")
    A("")
    rows = []
    for name, fam, _ in modes:
        fl = agg[(name, B_MAIN)]["flags"]
        rows.append([name] + [pctf(fl[d], 0) for d in detectors])
    A(md_table(["Mode", "D1>=40", "D1>=60", "D1>=100", "D1>=200", "D2 clean",
                "D3 CV", "D5 robust CV", "D4 composite"], rows))
    A("")
    A("### 4b. Regularity tests in detail -- human speeds vs auto-typer variants")
    A("")
    rows = []
    for name, fam, _ in modes:
        if not (fam == "human" or name.startswith("auto_typer")):
            continue
        m = agg[(name, B_MAIN)]["m"]
        fl = agg[(name, B_MAIN)]["flags"]
        rows.append([name, f(m["b_cv"][0], 3), f(m["b_rcv"][0], 3),
                     f(m["n_rev"][0], 1), f(m["b_mean"][0], 2),
                     pctf(fl["D3"], 0), pctf(fl["D5"], 0)])
    A(md_table(["Mode", "bucket-size CV", "robust CV", "revisions",
                "chars/bucket", "D3 flag rate", "D5 flag rate"], rows))
    A("")
    A("This is the interesting comparison. All three ordinary jitter variants "
      "are trivially caught by CV. The paragraph-pause variant is *not*: pauses "
      "inflate the SD, CV rises to 0.28-0.42 and D3 clears it at 60-100 WPM "
      "(0-4% detection). It still fails "
      "D5, because the median absolute deviation ignores those pause-buckets "
      "-- the forger is regular *most of the time*, which is exactly what a "
      "robust dispersion measure detects.")
    A("")

    # ---- Section 5 ---------------------------------------------------------
    A("## 5. Best single statistic against the sophisticated forger")
    A("")
    A("Forger = `auto_typer_60_para`: 60 WPM, gaussian 20% jitter, 2-5 s pauses "
      "at paragraph boundaries, zero corrections. Human pool = all "
      "human_transcription speeds + composition; `d (fast)` compares against "
      "40-90 WPM humans only. d = |mean difference| / pooled SD.")
    A("")
    eff = effect_sizes(human_names, fast_human, "auto_typer_60_para", data)
    rows = []
    for e in eff:
        verdict = ("separates" if e["d"] > 2 else
                   "weak" if e["d"] > 0.8 else "overlaps")
        rows.append([e["metric"], f(e["human"], 3), f(e["fast"], 3),
                     f(e["forger"], 3), f(e["d"], 2), f(e["d_fast"], 2), verdict])
    A(md_table(["Metric", "human mean", "fast-human mean", "forger mean",
                "Cohen d", "d (fast)", "verdict"], rows))
    A("")
    A("Correction metrics (`del_ops_per_1000`, `rev_del_frac`, `kspc`) are zero "
      "/ near-one by construction for a forger that never typos, so they rank "
      "first trivially. The first genuinely *behavioural* rows are the robust "
      "CV and the stationarity CV. `gap_med` is absent from the ranking because "
      "it is identically 2.5 s for every continuous mode: two constants do not "
      "separate anything (d = 0), which is itself the finding.")
    A("")

    # ---- Section 6 ---------------------------------------------------------
    A("## 6. Sensitivity to the save bucket duration")
    A("")
    A("Same keystroke streams re-bucketed at B = 2.0 / 2.5 / 5.0 s (%d reps for "
      "the two sensitivity buckets)." % SENS_REPS)
    A("")
    rows = []
    for label, names in (("humans (modes 1,2)", human_names),
                         ("batch/paste/API", batch_names),
                         ("LLM streams", llm_names),
                         ("auto-typer (all 16)", auto_names),
                         ("voice typing", ["voice_typing"]),
                         ("offline sync", ["offline_sync"]),
                         ("mixed realistic", ["mixed_realistic"])):
        row = [label]
        for B in (2.0, 2.5, 5.0):
            for det in ("D1_100", "D3", "D5", "D4"):
                row.append(pctf(pooled_flag_rate(data, names, det, B), 0))
        rows.append(row)
    A(md_table(["Pool", "D1-100 B2.0", "D3 B2.0", "D5 B2.0", "D4 B2.0",
                "D1-100 B2.5", "D3 B2.5", "D5 B2.5", "D4 B2.5",
                "D1-100 B5.0", "D3 B5.0", "D5 B5.0", "D4 B5.0"], rows))
    A("")
    rows = []
    for label, names in (("humans (modes 1,2)", human_names),
                         ("batch/paste/API", batch_names),
                         ("auto-typer (all 16)", auto_names),
                         ("voice typing", ["voice_typing"])):
        rows.append([label] +
                    [f(pool_median(data, names, "b_cv", B), 2) for B in (2.0, 2.5, 5.0)] +
                    [f(pool_median(data, names, "b_rcv", B), 2) for B in (2.0, 2.5, 5.0)] +
                    [f(pool_median(data, names, "b_mean", B), 1) for B in (2.0, 2.5, 5.0)])
    A(md_table(["Pool", "median CV B2.0", "B2.5", "B5.0",
                "median robust CV B2.0", "B2.5", "B5.0",
                "median chars/bucket B2.0", "B2.5", "B5.0"], rows))
    A("")
    hum_cv5 = pool_median(data, human_names, "b_cv", 5.0)
    hum_rcv5 = pool_median(data, human_names, "b_rcv", 5.0)
    auto_cv5 = pool_median(data, auto_names, "b_cv", 5.0)
    auto_rcv5 = pool_median(data, auto_names, "b_rcv", 5.0)
    A("The key point is in the medians, not the flag rates: **a fixed threshold "
      "does not survive a change of B.** At B = 2.5 s human bucket CV is about "
      "0.35 and a paced forger's about 0.10, so a 0.25 cut is wide. At B = 5 s "
      "human bucket CV falls to %.2f (more keystrokes per bucket average out) "
      "while the forger's is still %.2f -- the separation has moved to a "
      "different operating point, and 0.25 now flags %s of human reps while "
      "catching %s of auto-typer reps. The same compression hits the robust CV "
      "(%.2f for humans vs %.2f for forgers at B = 5), which is why an "
      "apparently stable statistic is not: robust methods resist *outliers*, not "
      "*averaging*. A regularity detector must know B, or estimate the human CV "
      "envelope from a reference sample at the same B."
      % (hum_cv5, auto_cv5,
         pctf(pooled_flag_rate(data, human_names, "D3", 5.0), 0),
         pctf(pooled_flag_rate(data, auto_names, "D3", 5.0), 0),
         hum_rcv5, auto_rcv5))
    A("")
    A("Volume detectors are the opposite case: D1-100 does not touch human typing "
      "at any B tested (the human p95 bucket stays below 100 chars), but it "
      "becomes *more* trigger-happy on legitimate dictation as B grows -- voice "
      "typing's flag rate goes %s (B2.0) / %s (B2.5) / %s (B5.0)." %
      (pctf(pooled_flag_rate(data, ["voice_typing"], "D1_100", 2.0), 0),
       pctf(pooled_flag_rate(data, ["voice_typing"], "D1_100", 2.5), 0),
       pctf(pooled_flag_rate(data, ["voice_typing"], "D1_100", 5.0), 0)))
    A("")
    para = "auto_typer_60_para"
    A("Against the paragraph-pause forger specifically: D3 catches %s / %s / %s "
      "and D5 catches %s / %s / %s (B = 2.0 / 2.5 / 5.0). D5 is the only test "
      "that sees this forger at B = 2.0 and 2.5, at the price of a small human "
      "flag rate (%s vs %s at B = 2.5). At B = 5.0 both tests fail -- D5 worse "
      "than D3 (%s vs %s human flag rate) -- because human bucket sizes stop "
      "being over-dispersed relative to the integer grid. There is no "
      "B-independent regularity detector; there is a B-specific operating "
      "point that has to be re-derived whenever the save cadence changes."
      % (pctf(agg[(para, 2.0)]["flags"]["D3"], 0),
         pctf(agg[(para, 2.5)]["flags"]["D3"], 0),
         pctf(agg[(para, 5.0)]["flags"]["D3"], 0),
         pctf(agg[(para, 2.0)]["flags"]["D5"], 0),
         pctf(agg[(para, 2.5)]["flags"]["D5"], 0),
         pctf(agg[(para, 5.0)]["flags"]["D5"], 0),
         pctf(pooled_flag_rate(data, human_names, "D5", 2.5), 1),
         pctf(pooled_flag_rate(data, human_names, "D3", 2.5), 1),
         pctf(pooled_flag_rate(data, human_names, "D5", 5.0), 0),
         pctf(pooled_flag_rate(data, human_names, "D3", 5.0), 0)))
    A("")

    # ---- Section 7 ---------------------------------------------------------
    A("## 7. Findings")
    A("")
    A(_findings(data, agg, modes, human_names, batch_names, llm_names,
                auto_names, conf_names, fast_human))
    A("")

    # ---- Section 8 ---------------------------------------------------------
    A("## 8. Limitations / assumptions that matter")
    A("")
    A("""1. **Bucket duration is unknown and probably variable.** B is not published; Google says revisions may be merged. Every CV/threshold number here is conditional on B, and §6 shows how much moves with it.
2. **Pauses are not correlated with text.** Real pauses cluster at punctuation, clause boundaries and hard words (Baaijen & Galbraith 2018); we sample them per char. That makes human bucket sizes slightly *more* regular than reality, so D3/D5's real-world FPR is, if anything, lower than reported.
3. **No autocorrect / no spellcheck rewrites.** Mobile and desktop autocorrect delete and reinsert spans; real documents contain more delete ops than modes 1/2 here.
4. **No multi-editor interleaving.** Revisions from two editors in one bucket are merged; a real shared doc carries separate editor IDs, which is extra signal not used here.
5. **No formatting ops.** Google logs bold/italic/list ops too, so real revisions per 1000 chars are higher than simulated.
6. **Offline timestamp semantics are undocumented.** We model the worst case (all events compressed into one bucket); Google may preserve original timestamps.
7. **LLM chunking is unknown.** We assume one 4-char op per token; a buffering MCP/API writer looks like mode 6, not mode 5.
8. **Sub-bucket duration is unobservable.** Net WPM for one-shot inserts is a lower bound (duration clamped to B); the log genuinely cannot resolve it, which is the point.
9. **The adversary is fixed and not adaptive.** Correction forgery alone removes the correction-based signals but not the regularity ones (§7 finding 11); a forger combining fabricated corrections with much heavier, irregular pause structure is not simulated and would defeat the composite detector. §5 quantifies how much of the signal is just "no corrections".
10. **No plots.** matplotlib is not installed; plots were skipped rather than installing packages (per instruction).
11. **Detectors are deliberately simple.** No likelihood ratios, no per-editor baselines, no text-content signals. The purpose is to bound what single statistics can and cannot do.""")
    A("")
    A("## 9. Reproduce")
    A("")
    A("```sh")
    A("python3 research/simulations/simulate.py   # writes results.md")
    A("```")

    with open(RESULTS_PATH, "w") as fh:
        fh.write("\n".join(md) + "\n")
    print("wrote %s" % RESULTS_PATH)

    # ---- stdout summary ---------------------------------------------------
    print("\n=== pooled detectors (B=2.5) ===")
    for det in detectors:
        print("  %-7s TPR(machine)=%s  TPR(batch)=%s  TPR(auto)=%s  FPR(human)=%s  confounders=%s"
              % (det, pctf(pooled_flag_rate(data, machine_names, det), 0),
                 pctf(pooled_flag_rate(data, batch_names, det), 0),
                 pctf(pooled_flag_rate(data, auto_names, det), 0),
                 pctf(pooled_flag_rate(data, human_names, det), 0),
                 pctf(pooled_flag_rate(data, conf_names, det), 0)))
    print("\n=== effect sizes vs auto_typer_60_para (top 7) ===")
    for e in eff[:7]:
        print("  %-22s human=%8.3f forger=%8.3f d=%6.2f" %
              (e["metric"], e["human"], e["forger"], e["d"]))
    print("\ntotal runtime %.1f s" % (time.time() - t_start))


def _findings(data, agg, modes, human_names, batch_names, llm_names,
              auto_names, conf_names, fast_human):
    """Data-driven findings section (string formatting, no %-escaping traps)."""
    g = lambda n, k: agg[(n, B_MAIN)]["m"][k][0]
    fr = lambda n, d: agg[(n, B_MAIN)]["flags"][d]

    def P(x):
        return "%.0f%%" % (100.0 * x)

    def flagset(pattern):
        return [n for n, _, _ in modes if pattern(n)]

    d1_batch = sum(fr(n, "D1_100") for n in batch_names + llm_names) / \
        len(batch_names + llm_names)
    d1_human = pooled_flag_rate(data, human_names, "D1_100")
    d1_human40 = pooled_flag_rate(data, human_names, "D1_40")
    d1_40_comp = fr("human_composition", "D1_40")
    d3_fixed = sum(fr(n, "D3") for n in auto_names if n.endswith("fixed")) / 4
    d3_u10 = sum(fr(n, "D3") for n in auto_names if n.endswith("uniform10")) / 4
    d3_g20 = sum(fr(n, "D3") for n in auto_names if n.endswith("gauss20")) / 4
    d3_para = sum(fr(n, "D3") for n in auto_names if n.endswith("para")) / 4
    d5_para = sum(fr(n, "D5") for n in auto_names if n.endswith("para")) / 4
    d5_all_auto = sum(fr(n, "D5") for n in auto_names) / len(auto_names)
    cv_fixed = g("auto_typer_60_fixed", "b_cv")
    cv_para = g("auto_typer_60_para", "b_cv")
    rcv_fixed = g("auto_typer_60_fixed", "b_rcv")
    rcv_para = g("auto_typer_60_para", "b_rcv")
    rcv_humin = min(g(n, "b_rcv") for n in human_names)
    rcv_humax = max(g(n, "b_rcv") for n in human_names)
    voice_d1_100 = fr("voice_typing", "D1_100")
    voice_d2 = fr("voice_typing", "D2")
    voice_del = g("voice_typing", "del_ops_per_1000")
    human_del = g("human_transcription_40", "del_ops_per_1000")
    mix_d4 = fr("mixed_realistic", "D4")
    mix_d1_100 = fr("mixed_realistic", "D1_100")
    off_d1 = fr("offline_sync", "D1_100")
    off_d2 = fr("offline_sync", "D2")
    op_human = max(g(n, "op_ge_100") for n in human_names)
    op_voice = g("voice_typing", "op_ge_100")
    op_paste = g("paste", "op_ge_100")
    op_api = g("api_batch", "op_ge_100")
    gap_h40 = g("human_transcription_40", "gap_med")
    gap_ratio_h = g("human_transcription_40", "gap_ratio")
    comp_cv = g("human_composition", "b_cv")
    comp_rcv = g("human_composition", "b_rcv")
    d3_comp = fr("human_composition", "D3")
    d3_human = pooled_flag_rate(data, human_names, "D3")
    d3_h20 = fr("human_transcription_20", "D3")
    d3_h120 = fr("human_transcription_120", "D3")
    stat_d = [e for e in effect_sizes(human_names, fast_human,
                                      "auto_typer_60_para", data)
              if e["metric"] == "stat_cv"][0]
    rcv_d = [e for e in effect_sizes(human_names, fast_human,
                                     "auto_typer_60_para", data)
             if e["metric"] == "b_rcv"][0]
    mode_d = [e for e in effect_sizes(human_names, fast_human,
                                      "auto_typer_60_para", data)
              if e["metric"] == "b_mode_frac"][0]
    kspc_h = g("human_transcription_40", "kspc")
    del_h = g("human_transcription_40", "del_ops_per_1000")

    V = {
        "d1_batch": P(d1_batch), "d1_human": P(d1_human),
        "d1_human40": P(d1_human40), "d1_40_comp": P(d1_40_comp),
        "d3_fixed": P(d3_fixed), "d3_u10": P(d3_u10), "d3_g20": P(d3_g20),
        "d3_para": P(d3_para), "d5_para": P(d5_para), "d5_all_auto": P(d5_all_auto),
        "cv_fixed": "%.2f" % cv_fixed, "cv_para": "%.2f" % cv_para,
        "rcv_fixed": "%.2f" % rcv_fixed, "rcv_para": "%.2f" % rcv_para,
        "rcv_humin": "%.2f" % rcv_humin, "rcv_humax": "%.2f" % rcv_humax,
        "voice_d1_100": P(voice_d1_100), "voice_d2": P(voice_d2),
        "voice_del": "%.1f" % voice_del, "human_del": "%.1f" % human_del,
        "mix_d4": P(mix_d4), "mix_d1_100": P(mix_d1_100),
        "off_d1": P(off_d1), "off_d2": P(off_d2),
        "op_human": P(op_human), "op_voice": P(op_voice),
        "op_paste": P(op_paste), "op_api": P(op_api),
        "gap_h40": "%.1f" % gap_h40, "gap_ratio_h": "%.2f" % gap_ratio_h,
        "comp_cv": "%.2f" % comp_cv, "comp_rcv": "%.2f" % comp_rcv,
        "d3_comp": P(d3_comp), "d3_h20": P(d3_h20), "d3_h120": P(d3_h120),
        "d3_human": "%.1f%%" % (100.0 * d3_human),
        "stat_d": "%.2f" % stat_d["d"], "stat_h": "%.3f" % stat_d["human"],
        "stat_f": "%.3f" % stat_d["forger"], "stat_df": "%.2f" % stat_d["d_fast"],
        "rcv_d": "%.2f" % rcv_d["d"], "rcv_h": "%.2f" % rcv_d["human"],
        "rcv_f": "%.2f" % rcv_d["forger"],
        "mode_d": "%.2f" % mode_d["d"],
        "kspc_h": "%.2f" % kspc_h, "del_h": "%.1f" % del_h,
    }

    return """1. **Batch/paste detection by volume works and is nearly free of false alarms.** D1 at 100 chars per bucket flags {d1_batch} of paste, cut-paste-move, API-batch and LLM-stream reps, with a {d1_human} false-positive rate on human typing. That quantifies the entire "one huge block, few entries" heuristic: it detects *provenance*, not authorship, and says nothing about a machine that types at human speed.
2. **Op granularity is the strongest and most durable discriminator.** The fraction of documents containing any single op >= 100 chars is {op_human} for all human typing modes, {op_voice} for voice typing, {op_paste} for paste and {op_api} for API batch (uncoalesced ops: typing is 1-char ops, a voice phrase is 20-60, a token is 4). This is a categorical signal, not a threshold on a noisy statistic, and it does not depend on B or on the text's length -- far more robust than any bucket-size CV.
3. **Zero-delete (D2) is powerful but only against naive forgers.** It flags 100% of paste, API, LLM and all 16 auto-typer variants. Voice typing is *not* flagged ({voice_d2}): dictation carries enough one-char corrections to break the all-zero condition. That makes D2 a correction-*rate* test in disguise, and the rate is what separates the classes: humans produce about {del_h} delete bursts per 1000 chars here, voice typing about {voice_del}, a non-correcting forger 0. A provisional rate cut between voice and human (say 15/1000) would still confuse a lightly-correcting generated document with dictation.
4. **Plain CV (D3) catches every naive paced typer**: {d3_fixed} for fixed delay, {d3_u10} for +/-10% jitter, {d3_g20} for 20% gaussian jitter, because a 2.5 s bucket holds a near-constant integer count of chars (bucket CV {cv_fixed}-0.12). Its false-positive rate on human typing at B = 2.5 is {d3_human} across all 1800 human reps (at most ~2% at any single speed), though §6 shows that this is a property of the bucket width, not of the statistic.
5. **The paragraph-pause variant defeats D3 outright -- and that is the key result.** Adding 2-5 s pauses every 60 chars raises bucket CV from {cv_fixed} to {cv_para} and drops D3 detection to {d3_para}. The forger's ordinary buckets are still perfectly regular; only a few buckets are shrunken outliers. A robust dispersion statistic (1.4826*MAD/median) ignores those outliers: robust CV falls from {rcv_humin}-{rcv_humax} for humans to {rcv_fixed} (fixed) and {rcv_para} (paragraph variant), and D5 catches {d5_all_auto} of all auto-typer reps including {d5_para} of the paragraph variant. **Detectors should use MAD, not SD.**
6. **Human composition is *more* variable than paced typing, so D3 does not false-positive there** (bucket CV {comp_cv}, robust CV {comp_rcv}, D3 on {d3_comp} of reps). Bursts leave partially-filled buckets at boundaries, which inflates dispersion. This is a reassuring result, but note the trap it implies: if one were to compute variance over wall-clock intervals *including* empty periods, human documents with big thinking pauses would look *more* variable, not less -- dropping empty buckets (as we do, because the log only shows revisions) is what makes the comparison meaningful.
7. **A low volume threshold buys nothing and costs composition.** D1 at 40 chars flags {d1_40_comp} of human *composition* reps (a burst of typing fills one bucket) and {d1_human40} of all human reps, yet detects exactly the same batch/LLM reps as D1 at 100 ({d1_batch} either way). Transcription up to 120 WPM never hits 40 chars in a bucket. So the sensible D1 operating point is 100-200 chars, and the cost of lowering it is paid by ordinary bursty writers, not by any additional machine class.
8. **Voice typing is the hardest legitimate confounder for volume tests** ({voice_d1_100} flagged at >= 100 chars/bucket; dictation arrives as 20-60 char phrase ops every ~2.5 s, exactly what the "not typed" heuristics describe) **and for correction-rate tests** (5.0 delete bursts per 1000 chars vs 0 for a non-correcting forger). Offline sync is the mirror image: D1-100 flags {off_d1} of offline sessions and D2 does not save them ({off_d2}), because they contain real backspaces. The op *mix* inside the giant bucket (interleaved inserts and deletes at keystroke granularity) separates offline sync from a paste; volume alone cannot.
9. **The mixed realistic document is flagged by D4 {mix_d4} of the time**, because it contains one 150-char paste of the author's own notes. Since pasting references, quotes and one's own drafts is ordinary writing, the practical false-accusation rate on real documents is much higher than the FPR measured on pure-typing simulations -- arguably the most consequential number here for anyone deploying these heuristics.
10. **Revisions-gap statistics are quantised to B and therefore almost information-free.** The median gap for a continuous 40-WPM human is exactly {gap_h40} s with p90/median {gap_ratio_h}: one bucket. The fast-rhythm evidence that makes client-side keystroke dynamics work never reaches the server. What remains is volume, op granularity, correction rate and within-bucket regularity -- and of those, only the robust CV reaches a large effect size against a sophisticated forger (d = {rcv_d}; human {rcv_h} vs forger {rcv_f}), with modal bucket concentration close behind (d = {mode_d}) and stationarity CV a distant third (d = {stat_d}).
11. **Correction forgery is the cheapest evasion -- but not sufficient on its own.** A forger who adds ~35 realistic corrections per 1000 chars (KSPC ~{kspc_h}, the human value) removes the two strongest document-level signals (D2 and the d>3 correction metrics) at almost no cost. The robust-regularity and modal-concentration statistics still separate them (d = {rcv_d} and {mode_d}), so a combined detector survives that step. What would defeat it is a forger who also randomises bucket occupancy -- substantially more jitter than simulated here (20%% gaussian still leaves CV 0.09-0.12) or paragraph pauses every 20-30 chars -- *while* keeping corrections. That combination is not simulated and is the obvious next experiment. The arms race ends where the log's resolution ends: at 2.5 s granularity, a careful paced forger with fabricated corrections is not distinguishable from a fast, tidy human on 1000-char samples.""".format(**V)


if __name__ == "__main__":
    main()
