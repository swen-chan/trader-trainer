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
import sys
import time
import urllib.parse
import urllib.request
import zipfile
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
        try:
            cj = http.cookiejar.CookieJar()
            opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(cj))
            req1 = urllib.request.Request(landing_url, headers={"User-Agent": UA})
            html = opener.open(req1, timeout=30).read().decode("utf-8", "ignore")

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
            ).encode("utf-8")
            req2 = urllib.request.Request(
                "https://www.histdata.com/get.php",
                data=payload,
                headers={"User-Agent": UA, "Referer": landing_url},
            )
            raw = opener.open(req2, timeout=90).read()
            if len(raw) < 10_000 or not raw.startswith(b"PK"):
                raise RuntimeError(
                    f"Unexpected response for {pair} {year}: {len(raw)} bytes"
                )
            cached.write_bytes(raw)
            print(
                f"  [DL] {pair.upper()} {year} -> {len(raw) / 1024 / 1024:.2f} MB zip",
                flush=True,
            )
            time.sleep(0.8)
            return cached
        except Exception as exc:
            last_err = exc
            wait = 3 * attempt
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


def main() -> None:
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
            for y in range(max(2018, sy - 2), ey + 1):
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

        daily_all = rollup(deduped, 86400, decimals)
        hourly_all = rollup(deduped, 3600, decimals)

        for sc in sc_list:
            start_sec = date_to_utc_sec(sc["startDate"], end_of_day=False)
            end_sec = date_to_utc_sec(sc["endDate"], end_of_day=True)
            # Matches binanceService.ts: streamStartSec = min(weekFloor, startTime - 4d),
            # plus 12 days of 1m/5m/15m pre-warm before streamStartSec (~16d before start_sec)
            min_from_sec = start_sec - 16 * 86400
            hour_from_sec = start_sec - 185 * 86400
            day_from_sec = start_sec - 800 * 86400

            d_slice = [b for b in daily_all if day_from_sec <= b[0] < start_sec]
            h_slice = [b for b in hourly_all if hour_from_sec <= b[0] < start_sec]
            m_slice = [
                [b[0], b[1], b[2], b[3], b[4], b[5]]
                for b in deduped
                if min_from_sec <= b[0] < end_sec
            ]

            replay_bars = [b for b in m_slice if start_sec <= b[0] < end_sec]
            if len(replay_bars) < 500:
                raise RuntimeError(
                    f"Too few replay bars for {sc['id']}: {len(replay_bars)}"
                )

            lo_px = min(b[3] for b in replay_bars)
            hi_px = max(b[2] for b in replay_bars)

            scale = 10 ** decimals
            m_cut = start_sec - 8 * 86400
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
                f"  [OK] {sc['id']}: d={len(d_slice)} h={len(h_slice)} m={len(m_slice)} "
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
