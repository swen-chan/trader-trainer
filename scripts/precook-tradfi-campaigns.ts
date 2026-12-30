/**
 * Precooks all featured TradFi campaigns (XAUUSD, US100, US500, CN50) from Dukascopy
 * into compact static JSON files under `public/data/campaigns/<scenarioId>.json`.
 *
 * Usage:
 *   ./node_modules/.bin/esbuild scripts/precook-tradfi-campaigns.ts --bundle --platform=node --format=esm --outfile=/tmp/precook.mjs
 *   node --use-env-proxy /tmp/precook.mjs [--force] [--s3]
 *
 * Features:
 * - Reuses the exact `parseDukascopyBi5` decoder from `api/market-data.ts`
 * - Supports both Dukascopy HTTP (`datafeed.dukascopy.com`) and official AWS S3 Requester Pays (`--s3`, bucket `cfg-public-proper-wallaby`)
 * - Polite pacing + exponential retry so Dukascopy never throttles the run
 * - Resumable: skips already-verified campaign JSON files unless `--force` is passed
 * - Automatically regenerates `src/data/precookedCampaigns.ts` after each saved campaign
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { parseDukascopyBi5 } from '../api/market-data';
import { SCENARIO_PRESETS } from '../src/data/scenarios';

type TradFiSymbol = 'XAUUSD' | 'US100' | 'US500' | 'CN50';
type CompactTuple = [number, number, number, number, number, number];

const INSTRUMENT: Record<TradFiSymbol, string> = {
  XAUUSD: 'XAUUSD',
  US100: 'USATECHIDXUSD',
  US500: 'USA500IDXUSD',
  CN50: 'CHIIDXUSD',
};

const OUT_DIR = path.resolve(process.cwd(), 'public/data/campaigns');
const MANIFEST_PATH = path.resolve(process.cwd(), 'src/data/precookedCampaigns.ts');
const FORCE = process.argv.includes('--force');
const USE_S3 = process.argv.includes('--s3');
const S3_BUCKET = 'cfg-public-proper-wallaby';
const S3_REGION = 'eu-west-1';

function writeManifest() {
  const ids = fs.existsSync(OUT_DIR)
    ? fs
        .readdirSync(OUT_DIR)
        .filter((f) => f.endsWith('.json'))
        .map((f) => f.replace(/\.json$/, ''))
        .sort()
    : [];
  const list = ids.map((id) => `  '${id}',`).join('\n');
  const content = `/**
 * Manifest of TradFi featured campaigns that have been pre-baked into
 * \`public/data/campaigns/<id>.json\`.
 *
 * Auto-updated by \`scripts/precook-tradfi-campaigns.ts\`.
 * Keeping an explicit manifest prevents the browser from issuing 404 requests
 * for campaigns whose static CDN bundle has not been generated yet.
 */
export const PRECOOKED_TRADFI_CAMPAIGN_IDS = new Set<string>([${ids.length ? `\n${list}\n` : ''}]);
`;
  fs.writeFileSync(MANIFEST_PATH, content, 'utf8');
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const bi5Memo = new Map<string, CompactTuple[]>();

async function fetchBi5(
  symbol: TradFiSymbol,
  granularity: 'day' | 'hour' | 'min',
  year: number,
  month?: number,
  day?: number
): Promise<CompactTuple[]> {
  const key = `${symbol}_${granularity}_${year}_${month ?? 'x'}_${day ?? 'x'}`;
  const memo = bi5Memo.get(key);
  if (memo) return memo;

  const inst = INSTRUMENT[symbol];
  let url = '';
  let baseTimeSec = 0;

  if (granularity === 'day') {
    url = `https://datafeed.dukascopy.com/datafeed/${inst}/${year}/BID_candles_day_1.bi5`;
    baseTimeSec = Math.floor(Date.UTC(year, 0, 1) / 1000);
  } else if (granularity === 'hour') {
    const mm = String(month).padStart(2, '0');
    url = `https://datafeed.dukascopy.com/datafeed/${inst}/${year}/${mm}/BID_candles_hour_1.bi5`;
    baseTimeSec = Math.floor(Date.UTC(year, month!, 1) / 1000);
  } else {
    const mm = String(month).padStart(2, '0');
    const dd = String(day).padStart(2, '0');
    url = `https://datafeed.dukascopy.com/datafeed/${inst}/${year}/${mm}/${dd}/BID_candles_min_1.bi5`;
    baseTimeSec = Math.floor(Date.UTC(year, month!, day!) / 1000);
  }

  if (USE_S3) {
    const relKey = url.replace('https://datafeed.dukascopy.com/datafeed/', '');
    const tmpFile = `/tmp/duka_${key}.bi5`;
    try {
      execFileSync(
        'aws',
        [
          's3',
          'cp',
          `s3://${S3_BUCKET}/${relKey}`,
          tmpFile,
          '--region',
          S3_REGION,
          '--request-payer',
          'requester',
          '--only-show-errors',
        ],
        { stdio: 'pipe' }
      );
      const bytes = new Uint8Array(fs.readFileSync(tmpFile));
      fs.rmSync(tmpFile, { force: true });
      const parsed = bytes.length ? (parseDukascopyBi5(bytes, baseTimeSec, symbol) as CompactTuple[]) : [];
      bi5Memo.set(key, parsed);
      return parsed;
    } catch (err) {
      fs.rmSync(tmpFile, { force: true });
      const msg = String(err);
      if (msg.includes('404') || msg.includes('does not exist')) {
        bi5Memo.set(key, []);
        return [];
      }
      throw err;
    }
  }

  let lastErr: unknown = null;
  for (let attempt = 1; attempt <= 4; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 12000);
    try {
      const resp = await fetch(url, {
        signal: ctrl.signal,
        headers: { 'User-Agent': 'Mozilla/5.0 (compatible; TraderTrainerPrecook/0.8)' },
      });
      clearTimeout(timer);
      if (resp.status === 404) {
        bi5Memo.set(key, []);
        return [];
      }
      if (!resp.ok) {
        throw new Error(`HTTP ${resp.status}`);
      }
      const bytes = new Uint8Array(await resp.arrayBuffer());
      if (bytes.length === 0) {
        bi5Memo.set(key, []);
        return [];
      }
      const parsed = parseDukascopyBi5(bytes, baseTimeSec, symbol) as CompactTuple[];
      bi5Memo.set(key, parsed);
      return parsed;
    } catch (err) {
      clearTimeout(timer);
      lastErr = err;
      const waitMs = 600 * attempt * attempt;
      process.stderr.write(`  retry ${attempt}/4 for ${key} (${String(err)}), waiting ${waitMs}ms...\n`);
      await sleep(waitMs);
    }
  }
  throw lastErr ?? new Error(`Failed to fetch ${key}`);
}

function dedupeTuples(rows: CompactTuple[]): CompactTuple[] {
  const sorted = [...rows].sort((a, b) => a[0] - b[0]);
  const out: CompactTuple[] = [];
  for (const r of sorted) {
    if (out.length === 0 || out[out.length - 1][0] !== r[0]) {
      out.push(r);
    }
  }
  return out;
}

async function runPool<T>(jobs: Array<() => Promise<T>>, concurrency = 3): Promise<T[]> {
  const out: T[] = new Array(jobs.length);
  let idx = 0;
  const worker = async () => {
    while (idx < jobs.length) {
      const cur = idx++;
      out[cur] = await jobs[cur]();
      await sleep(80);
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, jobs.length) }, () => worker()));
  return out;
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const tradFiScenarios = SCENARIO_PRESETS.filter(
    (s): s is typeof s & { symbol: TradFiSymbol } =>
      s.symbol === 'XAUUSD' || s.symbol === 'US100' || s.symbol === 'US500' || s.symbol === 'CN50'
  );

  console.log(`Precooking ${tradFiScenarios.length} featured TradFi campaigns -> ${OUT_DIR}`);
  let totalRawBytes = 0;
  let totalGzipBytes = 0;
  let succeeded = 0;

  for (const sc of tradFiScenarios) {
    const outPath = path.join(OUT_DIR, `${sc.id}.json`);
    if (!FORCE && fs.existsSync(outPath)) {
      const existing = fs.readFileSync(outPath);
      const gz = zlib.gzipSync(existing);
      totalRawBytes += existing.length;
      totalGzipBytes += gz.length;
      succeeded++;
      console.log(
        `[SKIP] ${sc.id} (${sc.symbol} ${sc.startDate}..${sc.endDate}) — already cached (${(existing.length / 1024).toFixed(0)} KB raw / ${(gz.length / 1024).toFixed(0)} KB gz)`
      );
      continue;
    }

    const startTimeSec = Math.floor(Date.parse(`${sc.startDate}T00:00:00Z`) / 1000);
    const endTimeSec = Math.floor(Date.parse(`${sc.endDate}T23:59:00Z`) / 1000) + 60;
    // Matches binanceService.ts: streamStartSec = startTimeSec - 48h
    const streamStartSec = startTimeSec - 48 * 3600;
    const startDateObj = new Date(streamStartSec * 1000);
    const startYear = startDateObj.getUTCFullYear();
    const startMonth = startDateObj.getUTCMonth();

    const dailyYears = [startYear - 2, startYear - 1, startYear].filter((y) => y >= 2016);
    const hourlyMonths: { y: number; m: number }[] = [];
    for (let offset = 5; offset >= 0; offset--) {
      const dt = new Date(Date.UTC(startYear, startMonth - offset, 1));
      hourlyMonths.push({ y: dt.getUTCFullYear(), m: dt.getUTCMonth() });
    }

    const streamDayFloor = Math.floor(streamStartSec / 86400) * 86400;
    const streamEndDayCeil = Math.ceil(endTimeSec / 86400) * 86400;
    // Include 12 days pre-warm + full replay window (+1 extra buffer day for Sunday open)
    const minDays: Date[] = [];
    for (let d = streamDayFloor - 12 * 86400; d < streamEndDayCeil; d += 86400) {
      const dt = new Date(d * 1000);
      if (dt.getUTCDay() === 6) continue;
      minDays.push(dt);
    }

    console.log(
      `[FETCH] ${sc.id} (${sc.symbol} ${sc.startDate}..${sc.endDate}) — ${dailyYears.length}d + ${hourlyMonths.length}h + ${minDays.length}m files...`
    );

    const dailyChunks = await runPool(
      dailyYears.map((y) => () => fetchBi5(sc.symbol, 'day', y)),
      3
    );
    const hourlyChunks = await runPool(
      hourlyMonths.map(({ y, m }) => () => fetchBi5(sc.symbol, 'hour', y, m)),
      3
    );
    const minChunks = await runPool(
      minDays.map((dt) => () => fetchBi5(sc.symbol, 'min', dt.getUTCFullYear(), dt.getUTCMonth(), dt.getUTCDate())),
      3
    );

    const d = dedupeTuples(dailyChunks.flat()).filter((r) => r[0] < startTimeSec);
    const h = dedupeTuples(hourlyChunks.flat()).filter((r) => r[0] < startTimeSec);
    const m = dedupeTuples(minChunks.flat()).filter((r) => r[0] < endTimeSec);

    if (m.filter((r) => r[0] >= streamStartSec && r[0] < endTimeSec).length < 30) {
      throw new Error(`Insufficient 1m bars for ${sc.id}: got ${m.length} total`);
    }

    const payload = {
      v: 1,
      id: sc.id,
      symbol: sc.symbol,
      startDate: sc.startDate,
      endDate: sc.endDate,
      d,
      h,
      m,
    };

    const raw = Buffer.from(JSON.stringify(payload), 'utf8');
    const gz = zlib.gzipSync(raw);
    fs.writeFileSync(outPath, raw);
    writeManifest();
    totalRawBytes += raw.length;
    totalGzipBytes += gz.length;
    succeeded++;
    console.log(
      `  [OK] ${sc.id}: d=${d.length}, h=${h.length}, m=${m.length} -> ${(raw.length / 1024).toFixed(0)} KB raw / ${(gz.length / 1024).toFixed(0)} KB gz`
    );
  }

  writeManifest();
  console.log(
    `\nDone! ${succeeded}/${tradFiScenarios.length} campaigns ready. Total: ${(totalRawBytes / 1024 / 1024).toFixed(2)} MB raw / ${(totalGzipBytes / 1024 / 1024).toFixed(2)} MB gzipped.`
  );
}

main().catch((err) => {
  console.error('Precook failed:', err);
  process.exit(1);
});
