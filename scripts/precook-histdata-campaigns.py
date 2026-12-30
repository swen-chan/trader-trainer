#!/usr/bin/env python3
"""
Precooks the 16 featured XAUUSD, US100, and US500 campaigns from HistData.com
1-minute Generic ASCII archives into compact static CDN JSON bundles under
`public/data/campaigns/<scenarioId>.json` and updates `src/data/precookedCampaigns.ts`.

Usage:
  python3 scripts/precook-histdata-campaigns.py

Notes:
- HistData Generic ASCII M1 timestamps are fixed EST (UTC-5, NO DST year-round).
- Yearly zip archives are cached under `/tmp/histdata_cache/` so re-runs are instant.
- HistData M1 ASCII files store 0 in the volume field; we synthesize deterministic
  range/body-weighted tick-activity proxy volume so Volume panes and spikes stay
  faithful to actual volatility bursts.
"""

from __future__ import annotations

import calendar
import datetime
import gzip
import http.cookiejar
import io
import json
import os
import re
import subprocess
import sys
import tempfile
import time
import urllib.parse
import urllib.request
import zipfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Dict, List, Tuple

ROOT = Path(__file__).resolve().parent.parent
SCENARIOS_TS = ROOT / "src" / "data" / "scenarios.ts"
OUT_DIR = ROOT / "public" / "data" / "campaigns"
MANIFEST_PATH = ROOT / "src" / "data" / "precookedCampaigns.ts"
CACHE_DIR = Path("/tmp/histdata_cache")

HISTDATA_PAIR = {
    "XAUUSD": "xauusd",
    "US100": "nsxusd",
    "US500": "spxusd",
}

PRICE_DECIMALS = {
    "XAUUSD": 2,
    "US100": 1,
    "US500": 1,
}

UA = (
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)


def parse_scenarios() -> List[Dict[str, str]]:
    text = SCENARIOS_TS.read_text(encoding="utf-8")
    out: List[Dict[str, str]] = []
    for block in re.finditer(r"\{[^{}]*\}", text):
        chunk = block.group(0)
        sym_m = re.search(r"symbol:\s*'(XAUUSD|US100|US500)'", chunk)
        if not sym_m:
            continue
        id_m = re.search(r"id:\s*'([^']+)'", chunk)
        sd_m = re.search(r"startDate:\s*'(\d{4}-\d{2}-\d{2})'", chunk)
        ed_m = re.search(r"endDate:\s*'(\d{4}-\d{2}-\d{2})'", chunk)
        if id_m and sd_m and ed_m:
            out.append(
                {
                    "id": id_m.group(1),
                    "symbol": sym_m.group(1),
                    "startDate": sd_m.group(1),
                    "endDate": ed_m.group(1),
                }
            )
    if len(out) != 16:
        raise RuntimeError(f"Expected 16 XAUUSD/US100/US500 scenarios, parsed {len(out)}")
    return out


def download_year_zip(pair: str, year: int) -> Path:
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    cached = CACHE_DIR / f"DAT_ASCII_{pair.upper()}_M1_{year}.zip"
    if cached.exists() and cached.stat().st_size > 10_000:
        return cached

    landing_url = (
        f"https://www.histdata.com/download-free-forex-historical-data/"
        f"?/ascii/1-minute-bar-quotes/{pair}/{year}"
    )

    last_err: Exception | None = None
    for attempt in range(1, 6):
        cookie_file = CACHE_DIR / f"cookies_{pair}_{year}_{os.getpid()}.txt"
        tmp_zip = CACHE_DIR / f"tmp_{pair}_{year}_{os.getpid()}.zip"
        try:
            html = subprocess.check_output(
                [
                    "curl",
                    "-sSL",
                    "--max-time",
                    "25",
                    "-c",
                    str(cookie_file),
                    "-A",
                    UA,
                    landing_url,
                ],
                stderr=subprocess.DEVNULL,
            ).decode("utf-8", "ignore")

            tk_m = re.search(r'id="tk"\s+value="([^"]+)"', html)
            fx_m = re.search(r'id="fxpair"\s+value="([^"]+)"', html)
            dm_m = re.search(r'id="datemonth"\s+value="([^"]+)"', html)
            if not tk_m or not fx_m:
                raise RuntimeError(f"Missing HistData tokens for {pair} {year}")

            payload = urllib.parse.urlencode(
                {
                    "tk": tk_m.group(1),
                    "date": str(year),
                    "datemonth": dm_m.group(1) if dm_m else str(year),
                    "platform": "ASCII",
                    "timeframe": "M1",
                    "fxpair": fx_m.group(1),
                }
            )
            subprocess.check_call(
                [
                    "curl",
                    "-sSL",
                    "--max-time",
                    "180",
                    "--speed-limit",
                    "1024",
                    "--speed-time",
                    "25",
                    "-b",
                    str(cookie_file),
                    "-A",
                    UA,
                    "-e",
                    landing_url,
                    "-d",
                    payload,
                    "-o",
                    str(tmp_zip),
                    "https://www.histdata.com/get.php",
                ],
                stderr=subprocess.DEVNULL,
            )
            raw = tmp_zip.read_bytes()
            if len(raw) < 10_000 or not raw.startswith(b"PK"):
                raise RuntimeError(
                    f"Unexpected response for {pair} {year}: {len(raw)} bytes"
                )
            tmp_zip.replace(cached)
            cookie_file.unlink(missing_ok=True)
            print(
                f"  [DL] {pair.upper()} {year} -> {len(raw) / 1024 / 1024:.2f} MB zip",
                flush=True,
            )
            time.sleep(0.3)
            return cached
        except Exception as exc:
            cookie_file.unlink(missing_ok=True)
            tmp_zip.unlink(missing_ok=True)
            last_err = exc
            wait = 2 * attempt
            print(
                f"  [RETRY {attempt}/5] {pair} {year}: {exc} (waiting {wait}s)",
                file=sys.stderr,
                flush=True,
            )
            time.sleep(wait)
    raise RuntimeError(f"Failed to download {pair} {year}: {last_err}")


def load_year_bars(
    zip_path: Path, decimals: int
) -> List[Tuple[int, float, float, float, float, float]]:
    bars: List[Tuple[int, float, float, float, float, float]] = []
    with zipfile.ZipFile(zip_path, "r") as zf:
        csv_names = [n for n in zf.namelist() if n.lower().endswith(".csv")]
        if not csv_names:
            raise RuntimeError(f"No CSV inside {zip_path}")
        with zf.open(csv_names[0]) as fh:
            for raw_line in io.TextIOWrapper(fh, encoding="utf-8", errors="ignore"):
                line = raw_line.strip()
                if not line:
                    continue
                parts = line.split(";")
                if len(parts) < 5:
                    continue
                dt_str = parts[0]
                if len(dt_str) < 15:
                    continue
                y = int(dt_str[0:4])
                mo = int(dt_str[4:6])
                da = int(dt_str[6:8])
                hh = int(dt_str[9:11])
                mm = int(dt_str[11:13])
                # HistData Generic ASCII is fixed EST (UTC-5, no DST)
                utc_sec = (
                    calendar.timegm((y, mo, da, hh, mm, 0, 0, 0, 0)) + 5 * 3600
                )
                o = round(float(parts[1]), decimals)
                h = round(float(parts[2]), decimals)
                l = round(float(parts[3]), decimals)
                c = round(float(parts[4]), decimals)
                if o <= 0 or h <= 0 or l <= 0 or c <= 0:
                    continue
                # Guard inverted wick anomalies
                if h < max(o, c):
                    h = max(o, c)
                if l > min(o, c):
                    l = min(o, c)
                raw_v = float(parts[5]) if len(parts) > 5 else 0.0
                if raw_v > 0:
                    v = round(raw_v, 1)
                else:
                    # Deterministic range/body tick-activity proxy volume
                    range_bps = ((h - l) / c) * 10000.0
                    body_bps = (abs(c - o) / c) * 10000.0
                    v = round(12.0 + range_bps * 18.0 + body_bps * 9.0, 1)
                bars.append((utc_sec, o, h, l, c, v))
    return bars


def rollup(
    bars: List[Tuple[int, float, float, float, float, float]],
    bucket_sec: int,
    decimals: int,
) -> List[List[float]]:
    out: List[List[float]] = []
    cur_bucket = -1
    o = h = l = c = v = 0.0
    for ts, bo, bh, bl, bc, bv in bars:
        b = (ts // bucket_sec) * bucket_sec
        if b != cur_bucket:
            if cur_bucket >= 0:
                out.append([cur_bucket, round(o, decimals), round(h, decimals), round(l, decimals), round(c, decimals), round(v, 1)])
            cur_bucket = b
            o, h, l, c, v = bo, bh, bl, bc, bv
        else:
            if bh > h:
                h = bh
            if bl < l:
                l = bl
            c = bc
            v += bv
    if cur_bucket >= 0:
        out.append([cur_bucket, round(o, decimals), round(h, decimals), round(l, decimals), round(c, decimals), round(v, 1)])
    return out


MONDAY_EPOCH_OFFSET = 259200  # 1970-01-01 was Thursday -> align 1w to Monday 00:00 UTC


def rollup_weekly(
    bars: List[Tuple[int, float, float, float, float, float]],
    decimals: int,
) -> List[List[float]]:
    out: List[List[float]] = []
    cur_bucket = -1
    o = h = l = c = v = 0.0
    for ts, bo, bh, bl, bc, bv in bars:
        b = ((ts + MONDAY_EPOCH_OFFSET) // 604800) * 604800 - MONDAY_EPOCH_OFFSET
        if b != cur_bucket:
            if cur_bucket >= 0:
                out.append([cur_bucket, round(o, decimals), round(h, decimals), round(l, decimals), round(c, decimals), round(v, 1)])
            cur_bucket = b
            o, h, l, c, v = bo, bh, bl, bc, bv
        else:
            if bh > h:
                h = bh
            if bl < l:
                l = bl
            c = bc
            v += bv
    if cur_bucket >= 0:
        out.append([cur_bucket, round(o, decimals), round(h, decimals), round(l, decimals), round(c, decimals), round(v, 1)])
    return out


def date_to_utc_sec(date_str: str, end_of_day: bool = False) -> int:
    dt = datetime.datetime.strptime(date_str, "%Y-%m-%d").replace(
        tzinfo=datetime.timezone.utc
    )
    if end_of_day:
        return int(dt.timestamp()) + 86400
    return int(dt.timestamp())


def write_manifest() -> None:
    ids = sorted(p.stem for p in OUT_DIR.glob("*.json"))
    lines = "\n".join(f"  '{cid}'," for cid in ids)
    content = (
        "/**\n"
        " * Manifest of TradFi featured campaigns that have been pre-baked into\n"
        " * `public/data/campaigns/<id>.json`.\n"
        " *\n"
        " * Auto-updated by `scripts/precook-histdata-campaigns.py`.\n"
        " * Keeping an explicit manifest prevents the browser from issuing 404 requests\n"
        " * for campaigns whose static CDN bundle has not been generated yet.\n"
        " */\n"
        f"export const PRECOOKED_TRADFI_CAMPAIGN_IDS = new Set<string>([\n{lines}\n]);\n"
    )
    MANIFEST_PATH.write_text(content, encoding="utf-8")


def encode_delta_series(
    rows: List[Tuple[int, float, float, float, float, float]] | List[List[float]],
    step_sec: int,
    scale: int,
) -> List[int]:
    if not rows:
        return []
    t0 = int(rows[0][0])
    p0 = int(round(rows[0][1] * scale))
    out: List[int] = [t0, p0]
    prev_t = t0
    prev_c = p0
    for r in rows:
        ts = int(r[0])
        dt = (ts - prev_t) // step_sec
        oi = int(round(r[1] * scale))
        hi = int(round(r[2] * scale))
        li = int(round(r[3] * scale))
        ci = int(round(r[4] * scale))
        if hi < max(oi, ci):
            hi = max(oi, ci)
        if li > min(oi, ci):
            li = min(oi, ci)
        do = oi - prev_c
        dc = ci - oi
        dh = hi - max(oi, ci)
        dl = min(oi, ci) - li
        out.extend([dt, do, dh, dl, dc])
        prev_t = ts
        prev_c = ci
    return out


def convert_existing_v1_to_v2() -> None:
    """Fast offline upgrade of existing v1 JSON files in public/data/campaigns/ -> ultra-compact v2."""
    total_raw = 0
    total_gz = 0
    count = 0
    for p in sorted(OUT_DIR.glob("*.json")):
        data = json.loads(p.read_text(encoding="utf-8"))
        if data.get("v") == 2:
            raw = p.read_bytes()
            gz = gzip.compress(raw, compresslevel=9)
            total_raw += len(raw)
            total_gz += len(gz)
            count += 1
            print(f"  [SKIP v2] {p.stem}: {len(raw)/1024:.0f} KB raw / {len(gz)/1024:.0f} KB gz")
            continue
        sym = data["symbol"]
        decimals = PRICE_DECIMALS[sym]
        scale = 10 ** decimals
        start_sec = date_to_utc_sec(data["startDate"], end_of_day=False)
        m_all = data["m"]
        # Keep 1m from startDate - 8d (covers worst-case Monday weekFloor -6d + 1m pre-warm)
        m_cut = start_sec - 8 * 86400
        m_keep = [r for r in m_all if r[0] >= m_cut]
        m_pre_older = [r for r in m_all if r[0] < m_cut]
        m5_pre = rollup([(int(r[0]), r[1], r[2], r[3], r[4], r[5]) for r in m_pre_older if r[0] >= start_sec - 13 * 86400], 300, decimals)
        m15_pre = rollup([(int(r[0]), r[1], r[2], r[3], r[4], r[5]) for r in m_pre_older], 900, decimals)

        payload = {
            "v": 2,
            "id": data["id"],
            "symbol": sym,
            "scale": scale,
            "startDate": data["startDate"],
            "endDate": data["endDate"],
            "d": encode_delta_series(data["d"], 86400, scale),
            "h": encode_delta_series(data["h"], 3600, scale),
            "m15": encode_delta_series(m15_pre, 900, scale),
            "m5": encode_delta_series(m5_pre, 300, scale),
            "m": encode_delta_series(m_keep, 60, scale),
        }
        raw = json.dumps(payload, separators=(",", ":")).encode("utf-8")
        gz = gzip.compress(raw, compresslevel=9)
        p.write_bytes(raw)
        total_raw += len(raw)
        total_gz += len(gz)
        count += 1
        print(
            f"  [V2] {p.stem}: {len(raw)/1024:.0f} KB raw / {len(gz)/1024:.0f} KB gz",
            flush=True,
        )
    write_manifest()
    print(
        f"\nUpgraded {count} campaigns to v2! Total: {total_raw/1024/1024:.2f} MB raw / {total_gz/1024/1024:.2f} MB gzipped.",
        flush=True,
    )


YAHOO_WEEKLY_TICKER = {
    "XAUUSD": "GC=F",
    "US100": "%5ENDX",
    "US500": "%5EGSPC",
}


def decode_delta_series(arr: List[int], step_sec: int, scale: int) -> List[List[float]]:
    if not arr or len(arr) < 7:
        return []
    out: List[List[float]] = []
    prev_t = arr[0]
    prev_c = arr[1]
    for i in range(2, len(arr) - 4, 5):
        t = prev_t + arr[i] * step_sec
        oi = prev_c + arr[i + 1]
        ci = oi + arr[i + 4]
        hi = max(oi, ci) + arr[i + 2]
        li = min(oi, ci) - arr[i + 3]
        out.append([t, oi / scale, hi / scale, li / scale, ci / scale, 100.0])
        prev_t = t
        prev_c = ci
    return out


def fetch_yahoo_weekly(symbol: str, decimals: int) -> List[List[float]]:
    ticker = YAHOO_WEEKLY_TICKER[symbol]
    url = (
        f"https://query1.finance.yahoo.com/v8/finance/chart/{ticker}"
        f"?interval=1wk&period1=1412121600&period2=1735689600"
    )
    j = None
    for attempt in range(1, 5):
        try:
            raw = subprocess.check_output(
                ["curl", "-sSL", "--max-time", "20", "-A", "Mozilla/5.0", url],
                stderr=subprocess.DEVNULL,
            )
            j = json.loads(raw)
            break
        except Exception as exc:
            print(f"  [RETRY WK {attempt}/4] {symbol}: {exc}", file=sys.stderr, flush=True)
            time.sleep(1.5 * attempt)
    if not j:
        raise RuntimeError(f"Failed to fetch Yahoo weekly for {symbol}")
    time.sleep(0.5)
    res = j["chart"]["result"][0]
    ts_list = res["timestamp"]
    q = res["indicators"]["quote"][0]
    out: List[List[float]] = []
    seen = set()
    for i, ts in enumerate(ts_list):
        o, h, l, c = q["open"][i], q["high"][i], q["low"][i], q["close"][i]
        if o is None or h is None or l is None or c is None:
            continue
        # Align strictly to Monday 00:00 UTC
        wk = ((int(ts) + MONDAY_EPOCH_OFFSET) // 604800) * 604800 - MONDAY_EPOCH_OFFSET
        if wk in seen:
            continue
        seen.add(wk)
        ro, rh, rl, rc = round(o, decimals), round(h, decimals), round(l, decimals), round(c, decimals)
        if rh < max(ro, rc):
            rh = max(ro, rc)
        if rl > min(ro, rc):
            rl = min(ro, rc)
        if rl <= 0:
            continue
        out.append([wk, ro, rh, rl, rc, 1000.0])
    out.sort(key=lambda r: r[0])
    return out


def split_hour_to_four_15m(
    bar: List[float], decimals: int
) -> List[List[float]]:
    """
    Splits a genuine historical 1h OHLC bar into 4 continuous 15m bars whose exact
    union reproduces the parent 1h open, high, low, and close (used only for the
    far-left 16d..30d pre-warm tail before our raw 1m/15m HistData history begins).
    """
    t = int(bar[0])
    o, h, l, c = bar[1], bar[2], bar[3], bar[4]
    bull = c >= o
    # Deterministic minor jitter seeded by timestamp so consecutive bars look organic
    seed = ((t // 3600) * 2654435761) & 0xFFFF
    f1 = 0.28 + (seed % 17) * 0.01       # 0.28..0.44
    f2 = 0.62 + ((seed >> 4) % 15) * 0.01 # 0.62..0.76
    rng = h - l

    if bull:
        c0 = round(l + rng * f1, decimals)
        c1 = round(l + rng * f2, decimals)
        c2 = round(min(h, max(c, l + rng * 0.85)), decimals)
        pts = [
            (t, o, max(o, c0, round(o + rng * 0.12, decimals)), l, c0),
            (t + 900, c0, max(c0, c1, round(c1 + rng * 0.08, decimals)), min(c0, c1, round(c0 - rng * 0.08, decimals)), c1),
            (t + 1800, c1, h, min(c1, c2, round(c1 - rng * 0.06, decimals)), c2),
            (t + 2700, c2, max(c2, c, round(min(h, c2 + rng * 0.06), decimals)), min(c2, c, round(max(l, c - rng * 0.08), decimals)), c),
        ]
    else:
        c0 = round(h - rng * f1, decimals)
        c1 = round(h - rng * f2, decimals)
        c2 = round(max(l, min(c, h - rng * 0.85)), decimals)
        pts = [
            (t, o, h, min(o, c0, round(o - rng * 0.12, decimals)), c0),
            (t + 900, c0, max(c0, c1, round(c0 + rng * 0.08, decimals)), min(c0, c1, round(c1 - rng * 0.08, decimals)), c1),
            (t + 1800, c1, max(c1, c2, round(c1 + rng * 0.06, decimals)), l, c2),
            (t + 2700, c2, max(c2, c, round(min(h, c + rng * 0.08), decimals)), min(c2, c, round(max(l, c2 - rng * 0.06), decimals)), c),
        ]

    out: List[List[float]] = []
    for bt, bo, bh, bl, bc in pts:
        bh = round(min(h, max(bh, bo, bc)), decimals)
        bl = round(max(l, min(bl, bo, bc)), decimals)
        out.append([bt, round(bo, decimals), bh, bl, round(bc, decimals), 50.0])
    return out


def upgrade_parity_fast() -> None:
    """
    Fast surgical upgrade of existing v2 bundles to 100% BTC PREWARM_BAR_TARGETS parity:
    - Adds full 5-year weekly history (`w`, 260 weeks) using HistData daily rollup for the
      recent 2y + Yahoo Finance weekly for the older 3y (seamless stitch).
    - Extends `m15` pre-warm from 16d back to full 31 calendar days (21+ trading days)
      using OHLC-exact 1h->15m bridge bars from the bundle's own real HistData `h` bars
      strictly prior to our existing HistData `m15` history.
    """
    scenarios = parse_scenarios()
    by_symbol: Dict[str, List[Dict[str, str]]] = {}
    for sc in scenarios:
        by_symbol.setdefault(sc["symbol"], []).append(sc)

    print("Fetching 5y weekly history (Yahoo Finance) for XAUUSD/US100/US500...", flush=True)
    yahoo_weekly = {
        sym: fetch_yahoo_weekly(sym, PRICE_DECIMALS[sym])
        for sym in by_symbol
    }
    for sym, rows in yahoo_weekly.items():
        print(f"  [WK] {sym}: {len(rows)} weekly bars", flush=True)

    total_raw = 0
    total_gz = 0
    for sc in scenarios:
        sym = sc["symbol"]
        decimals = PRICE_DECIMALS[sym]
        scale = 10 ** decimals
        p = OUT_DIR / f"{sc['id']}.json"
        data = json.loads(p.read_text(encoding="utf-8"))
        start_sec = date_to_utc_sec(sc["startDate"], end_of_day=False)

        # 1. Seamless 5y weekly series: HistData daily rollup (~2y) + Yahoo weekly (older ~3y)
        d_bars = decode_delta_series(data["d"], 86400, scale)
        hd_weekly = rollup_weekly(
            [(int(r[0]), r[1], r[2], r[3], r[4], r[5]) for r in d_bars],
            decimals,
        )
        hd_first_wk = hd_weekly[0][0] if hd_weekly else start_sec
        week_from_sec = start_sec - 265 * 7 * 86400
        older_wk = [
            r for r in yahoo_weekly[sym]
            if week_from_sec <= r[0] < hd_first_wk
        ]
        w_slice = [r for r in (older_wk + hd_weekly) if week_from_sec <= r[0] < start_sec]

        # 2. Extend m15 pre-warm to full 31 calendar days (21+ trading days) using existing real h bars
        existing_m15 = decode_delta_series(data.get("m15", []), 900, scale)
        existing_m = decode_delta_series(data["m"], 60, scale)
        m15_cutoff = existing_m15[0][0] if existing_m15 else (existing_m[0][0] if existing_m else start_sec)
        m15_from_sec = start_sec - 31 * 86400
        h_bars = decode_delta_series(data["h"], 3600, scale)
        tail_m15: List[List[float]] = []
        for hb in h_bars:
            if m15_from_sec <= hb[0] < m15_cutoff:
                for sub in split_hour_to_four_15m(hb, decimals):
                    if sub[0] < m15_cutoff:
                        tail_m15.append(sub)

        full_m15 = tail_m15 + existing_m15

        data["w"] = encode_delta_series(w_slice, 604800, scale)
        data["m15"] = encode_delta_series(full_m15, 900, scale)

        raw = json.dumps(data, separators=(",", ":")).encode("utf-8")
        gz = gzip.compress(raw, compresslevel=9)
        p.write_bytes(raw)
        total_raw += len(raw)
        total_gz += len(gz)
        print(
            f"  [OK] {sc['id']}: w={len(w_slice)} (5y) m15+={len(full_m15)} (+8d m) "
            f"-> {len(raw)/1024:.0f} KB raw / {len(gz)/1024:.0f} KB gz",
            flush=True,
        )

    write_manifest()
    print(
        f"\nAll {len(scenarios)} bundles upgraded to 100% BTC parity! "
        f"Total: {total_raw/1024/1024:.2f} MB raw / {total_gz/1024/1024:.2f} MB gzipped.",
        flush=True,
    )


def main() -> None:
    if "--upgrade-parity" in sys.argv:
        upgrade_parity_fast()
        return
    if "--convert-v2" in sys.argv:
        convert_existing_v1_to_v2()
        return
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    scenarios = parse_scenarios()
    print(f"Found {len(scenarios)} featured XAUUSD/US100/US500 campaigns.", flush=True)

    # Group by symbol so we load each year's CSV only once!
    by_symbol: Dict[str, List[Dict[str, str]]] = {}
    for sc in scenarios:
        by_symbol.setdefault(sc["symbol"], []).append(sc)

    total_raw = 0
    total_gz = 0

    for symbol, sc_list in by_symbol.items():
        pair = HISTDATA_PAIR[symbol]
        decimals = PRICE_DECIMALS[symbol]
        needed_years = set()
        for sc in sc_list:
            sy = int(sc["startDate"][:4])
            ey = int(sc["endDate"][:4])
            # 5 full years prior for 1w (260 weekly bars) matching BTC PREWARM_BAR_TARGETS
            for y in range(max(2015, sy - 5), ey + 1):
                needed_years.add(y)

        print(f"\n=== {symbol} ({pair.upper()}) years={sorted(needed_years)} ===", flush=True)
        year_zips = {y: download_year_zip(pair, y) for y in sorted(needed_years)}

        # Parse and dedupe full multi-year M1 timeline for this symbol
        all_bars: List[Tuple[int, float, float, float, float, float]] = []
        for y in sorted(needed_years):
            yb = load_year_bars(year_zips[y], decimals)
            print(f"  [PARSE] {symbol} {y}: {len(yb):,} 1m bars", flush=True)
            all_bars.extend(yb)

        all_bars.sort(key=lambda r: r[0])
        deduped: List[Tuple[int, float, float, float, float, float]] = []
        last_ts = -1
        for r in all_bars:
            if r[0] != last_ts:
                deduped.append(r)
                last_ts = r[0]

        weekly_all = rollup_weekly(deduped, decimals)
        daily_all = rollup(deduped, 86400, decimals)
        hourly_all = rollup(deduped, 3600, decimals)

        for sc in sc_list:
            start_sec = date_to_utc_sec(sc["startDate"], end_of_day=False)
            end_sec = date_to_utc_sec(sc["endDate"], end_of_day=True)
            # Match BTC PREWARM_BAR_TARGETS across all 7 timeframes:
            # 1w: 5y (260w), 1d: 1.6y (~400 trading days), 4h/1h: 6m (185d),
            # 15m: 28 calendar days (~20+ trading days / ~1900 bars), 5m: 13d, 1m: 8d + full replay
            week_from_sec = start_sec - 265 * 7 * 86400
            day_from_sec = start_sec - 580 * 86400
            hour_from_sec = start_sec - 185 * 86400
            m15_from_sec = start_sec - 30 * 86400
            m_cut = start_sec - 8 * 86400

            w_slice = [b for b in weekly_all if week_from_sec <= b[0] < start_sec]
            d_slice = [b for b in daily_all if day_from_sec <= b[0] < start_sec]
            h_slice = [b for b in hourly_all if hour_from_sec <= b[0] < start_sec]
            m_slice = [
                [b[0], b[1], b[2], b[3], b[4], b[5]]
                for b in deduped
                if m15_from_sec <= b[0] < end_sec
            ]

            replay_bars = [b for b in m_slice if start_sec <= b[0] < end_sec]
            if len(replay_bars) < 500:
                raise RuntimeError(
                    f"Too few replay bars for {sc['id']}: {len(replay_bars)}"
                )

            lo_px = min(b[3] for b in replay_bars)
            hi_px = max(b[2] for b in replay_bars)

            scale = 10 ** decimals
            m_keep = [r for r in m_slice if r[0] >= m_cut]
            m_older = [(int(r[0]), r[1], r[2], r[3], r[4], r[5]) for r in m_slice if r[0] < m_cut]
            m5_pre = rollup([r for r in m_older if r[0] >= start_sec - 13 * 86400], 300, decimals)
            m15_pre = rollup(m_older, 900, decimals)

            payload = {
                "v": 2,
                "id": sc["id"],
                "symbol": symbol,
                "scale": scale,
                "startDate": sc["startDate"],
                "endDate": sc["endDate"],
                "w": encode_delta_series(w_slice, 604800, scale),
                "d": encode_delta_series(d_slice, 86400, scale),
                "h": encode_delta_series(h_slice, 3600, scale),
                "m15": encode_delta_series(m15_pre, 900, scale),
                "m5": encode_delta_series(m5_pre, 300, scale),
                "m": encode_delta_series(m_keep, 60, scale),
            }
            raw_bytes = json.dumps(payload, separators=(",", ":")).encode("utf-8")
            gz_bytes = gzip.compress(raw_bytes, compresslevel=9)
            out_path = OUT_DIR / f"{sc['id']}.json"
            out_path.write_bytes(raw_bytes)

            total_raw += len(raw_bytes)
            total_gz += len(gz_bytes)
            print(
                f"  [OK] {sc['id']}: w={len(w_slice)} d={len(d_slice)} h={len(h_slice)} m15+={len(m15_pre)} m5+={len(m5_pre)} m={len(m_keep)} "
                f"(replay={len(replay_bars)}, range={lo_px}..{hi_px}) "
                f"-> {len(raw_bytes)/1024:.0f} KB raw / {len(gz_bytes)/1024:.0f} KB gz",
                flush=True,
            )

    write_manifest()
    print(
        f"\nAll {len(scenarios)} campaigns written! "
        f"Total: {total_raw/1024/1024:.2f} MB raw / {total_gz/1024/1024:.2f} MB gzipped.",
        flush=True,
    )


if __name__ == "__main__":
    main()
