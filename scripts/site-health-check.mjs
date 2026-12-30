#!/usr/bin/env node
/**
 * Live Production Health & Smoke Check for Trader Trainer.
 *
 * Modes:
 *   node scripts/site-health-check.mjs                        # Fast HTTP / API / CDN / Binance checks (zero external deps)
 *   node scripts/site-health-check.mjs --browser              # Full HTTP + Playwright Desktop (1280x800) & Mobile (390x844) smoke checks
 *   node scripts/site-health-check.mjs --base-url https://... # Custom target origin
 *
 * Exits 0 if all checks pass, 1 if any check fails.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

function parseArgs(argv) {
  let baseUrl = process.env.HEALTH_BASE_URL || 'https://tradertrainer.app';
  let runBrowser = false;
  let skipBinance = false;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--browser') runBrowser = true;
    else if (arg === '--skip-binance') skipBinance = true;
    else if (arg === '--base-url' && argv[i + 1]) {
      baseUrl = argv[i + 1];
      i += 1;
    } else if (arg.startsWith('--base-url=')) {
      baseUrl = arg.slice('--base-url='.length);
    }
  }
  return {
    baseUrl: baseUrl.replace(/\/+$/, ''),
    runBrowser,
    skipBinance,
  };
}

const { baseUrl, runBrowser, skipBinance } = parseArgs(process.argv.slice(2));
const results = [];

async function runCheck(group, name, fn) {
  const started = Date.now();
  try {
    const detail = await fn();
    const ms = Date.now() - started;
    results.push({ ok: true, group, name, ms, detail: detail || 'ok' });
    console.log(`  [PASS] [${group}] ${name} (${ms}ms)${detail ? ` — ${detail}` : ''}`);
  } catch (err) {
    const ms = Date.now() - started;
    const message = err instanceof Error ? err.message : String(err);
    results.push({ ok: false, group, name, ms, detail: message });
    console.error(`  [FAIL] [${group}] ${name} (${ms}ms) — ${message}`);
  }
}

async function fetchWithRetry(url, init = {}, retries = 2, timeoutMs = 15000) {
  let lastErr;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const resp = await fetch(url, {
        ...init,
        signal: ctrl.signal,
        headers: {
          'User-Agent': 'TraderTrainer-HealthCheck/1.0',
          ...(init.headers || {}),
        },
      });
      clearTimeout(timer);
      if (resp.status >= 500 && attempt < retries) {
        await new Promise((r) => setTimeout(r, 600 * (attempt + 1)));
        continue;
      }
      return resp;
    } catch (err) {
      clearTimeout(timer);
      lastErr = err;
      if (attempt < retries) {
        await new Promise((r) => setTimeout(r, 600 * (attempt + 1)));
      }
    }
  }
  throw lastErr;
}

function getTodayUtcDate() {
  return new Date().toISOString().slice(0, 10);
}

async function checkPagesAndHeaders() {
  const pages = ['/', '/zh', '/en', '/pricing', '/terms', '/privacy'];
  for (const route of pages) {
    await runCheck('Pages', `GET ${route}`, async () => {
      const resp = await fetchWithRetry(`${baseUrl}${route}`);
      if (resp.status !== 200) {
        throw new Error(`Expected 200, got ${resp.status}`);
      }
      const html = await resp.text();
      if (!html.includes('id="root"')) {
        throw new Error('Missing SPA #root container in HTML');
      }
      if (route === '/') {
        const nosniff = resp.headers.get('x-content-type-options');
        const frame = resp.headers.get('x-frame-options');
        const hsts = resp.headers.get('strict-transport-security');
        if (nosniff?.toLowerCase() !== 'nosniff') {
          throw new Error(`Invalid X-Content-Type-Options: ${nosniff}`);
        }
        if (frame?.toUpperCase() !== 'DENY') {
          throw new Error(`Invalid X-Frame-Options: ${frame}`);
        }
        if (!hsts || !hsts.toLowerCase().includes('max-age=')) {
          throw new Error(`Missing Strict-Transport-Security: ${hsts}`);
        }
        return '200 + SPA + security headers verified';
      }
      return '200 + SPA root';
    });
  }
}

async function checkApisAndOAuth() {
  await runCheck('OAuth', 'GET /.well-known/oauth-protected-resource', async () => {
    const resp = await fetchWithRetry(`${baseUrl}/.well-known/oauth-protected-resource`);
    if (resp.status !== 200) throw new Error(`Expected 200, got ${resp.status}`);
    const data = await resp.json();
    if (!data.resource || !Array.isArray(data.authorization_servers)) {
      throw new Error('Missing resource or authorization_servers fields');
    }
    return `resource=${data.resource}`;
  });

  await runCheck('OAuth', 'GET /.well-known/oauth-authorization-server', async () => {
    const resp = await fetchWithRetry(`${baseUrl}/.well-known/oauth-authorization-server`);
    if (resp.status !== 200) throw new Error(`Expected 200, got ${resp.status}`);
    const data = await resp.json();
    if (!data.authorization_endpoint || !data.token_endpoint) {
      throw new Error('Missing authorization_endpoint or token_endpoint');
    }
    return 'OAuth 2.1 metadata valid';
  });

  await runCheck('MCP', 'GET /api/mcp (discovery metadata & tool count)', async () => {
    const resp = await fetchWithRetry(`${baseUrl}/api/mcp`);
    if (resp.status !== 200) throw new Error(`Expected 200, got ${resp.status}`);
    const data = await resp.json();
    if (!data.auth?.oauth2 || typeof data.toolCount !== 'number' || data.toolCount < 11) {
      throw new Error(`Unexpected MCP discovery payload: ${JSON.stringify(data)}`);
    }
    return `tools=${data.toolCount}, protocol=${data.protocolVersion}`;
  });

  await runCheck('MCP', 'POST /api/mcp (unauthenticated 401 OAuth challenge)', async () => {
    const resp = await fetchWithRetry(`${baseUrl}/api/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize' }),
    });
    if (resp.status !== 401) throw new Error(`Expected 401, got ${resp.status}`);
    const wwwAuth = resp.headers.get('www-authenticate') || '';
    if (!wwwAuth.includes('Bearer') || !wwwAuth.includes('resource_metadata')) {
      throw new Error(`Invalid WWW-Authenticate header: ${wwwAuth}`);
    }
    return '401 + Bearer resource_metadata';
  });

  await runCheck('API', 'GET /api/auth?action=me', async () => {
    const resp = await fetchWithRetry(`${baseUrl}/api/auth?action=me`);
    if (resp.status !== 200) throw new Error(`Expected 200, got ${resp.status}`);
    const data = await resp.json();
    if (data.authenticated !== false) {
      throw new Error(`Expected authenticated=false for guest, got ${JSON.stringify(data)}`);
    }
    return 'guest status ok';
  });

  await runCheck('API', 'GET /api/leaderboard?window=7D', async () => {
    const resp = await fetchWithRetry(`${baseUrl}/api/leaderboard?window=7D&limit=5`);
    if (resp.status !== 200) throw new Error(`Expected 200, got ${resp.status}`);
    const data = await resp.json();
    if (!Array.isArray(data.entries) || typeof data.totalCount !== 'number') {
      throw new Error('Invalid leaderboard payload shape');
    }
    return `totalCount=${data.totalCount}, returned=${data.entries.length}`;
  });

  const todayUtc = getTodayUtcDate();
  await runCheck('API', `GET /api/leaderboard?dailyDate=${todayUtc}`, async () => {
    const resp = await fetchWithRetry(
      `${baseUrl}/api/leaderboard?dailyDate=${encodeURIComponent(todayUtc)}&limit=5`
    );
    if (resp.status !== 200) throw new Error(`Expected 200, got ${resp.status}`);
    const data = await resp.json();
    if (!Array.isArray(data.entries) || typeof data.dailyAttemptsCount !== 'number') {
      throw new Error('Invalid daily leaderboard payload shape');
    }
    return `dailyAttempts=${data.dailyAttemptsCount}, traders=${data.totalCount}`;
  });

  await runCheck('API', 'GET /api/og-card?mode=home (PNG magic bytes)', async () => {
    const resp = await fetchWithRetry(`${baseUrl}/api/og-card?mode=home`, {}, 2, 20000);
    if (resp.status !== 200) throw new Error(`Expected 200, got ${resp.status}`);
    const ct = resp.headers.get('content-type') || '';
    if (!ct.toLowerCase().includes('image/png')) {
      throw new Error(`Expected image/png, got ${ct}`);
    }
    const buf = new Uint8Array(await resp.arrayBuffer());
    const pngSig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
    if (buf.length < 1024 || !pngSig.every((b, idx) => buf[idx] === b)) {
      throw new Error(`Invalid PNG payload (${buf.length} bytes)`);
    }
    return `valid PNG (${Math.round(buf.length / 1024)} KB)`;
  });
}

async function checkMarketData() {
  const campaignsDir = path.join(rootDir, 'public/data/campaigns');
  const campaignFiles = fs.existsSync(campaignsDir)
    ? fs
        .readdirSync(campaignsDir)
        .filter((f) => f.endsWith('.json'))
        .sort()
    : ['xau_2024_ath_breakout.json', 'us100_2024_yen_carry.json', 'us500_2024_yen_carry.json'];

  await runCheck('CDN', `Verify ${campaignFiles.length} static campaign bundles`, async () => {
    const missing = [];
    await Promise.all(
      campaignFiles.map(async (file) => {
        const resp = await fetchWithRetry(`${baseUrl}/data/campaigns/${file}`, { method: 'HEAD' });
        if (resp.status !== 200) {
          missing.push(`${file}:${resp.status}`);
        }
      })
    );
    if (missing.length > 0) {
      throw new Error(`Failed bundles: ${missing.join(', ')}`);
    }
    // Deep-verify first bundle JSON parses cleanly with valid v2 compact OHLCV arrays
    const sampleFile = campaignFiles[0];
    const sampleResp = await fetchWithRetry(`${baseUrl}/data/campaigns/${sampleFile}`);
    const payload = await sampleResp.json();
    const bars = Array.isArray(payload)
      ? payload
      : payload?.m || payload?.candles || payload?.bars || [];
    if (!payload?.id || !payload?.symbol || !Array.isArray(bars) || bars.length < 1000) {
      throw new Error(
        `Sample bundle ${sampleFile} has unexpected structure (id=${payload?.id}, symbol=${payload?.symbol}, bars=${bars?.length ?? 0})`
      );
    }
    return `all ${campaignFiles.length} reachable; ${sampleFile} (${payload.symbol}, v${payload.v ?? 1}, ${bars.length} encoded ints)`;
  });

  if (!skipBinance) {
    await runCheck('MarketFeed', 'Binance BTCUSDT 1m klines feed', async () => {
      const endpoints = [
        'https://data-api.binance.vision/api/v3/klines?symbol=BTCUSDT&interval=1m&limit=5',
        'https://api.binance.com/api/v3/klines?symbol=BTCUSDT&interval=1m&limit=5',
      ];
      let lastErr = 'no endpoint succeeded';
      for (const ep of endpoints) {
        try {
          const resp = await fetchWithRetry(ep, {}, 1, 10000);
          if (resp.status !== 200) {
            lastErr = `${ep} -> HTTP ${resp.status}`;
            continue;
          }
          const rows = await resp.json();
          if (Array.isArray(rows) && rows.length === 5 && Number.isFinite(Number(rows[0][4]))) {
            return `${new URL(ep).hostname} ok (last close ${rows[4][4]})`;
          }
          lastErr = `${ep} -> invalid kline array`;
        } catch (err) {
          lastErr = `${ep} -> ${err instanceof Error ? err.message : String(err)}`;
        }
      }
      throw new Error(lastErr);
    });
  }
}

// Home prefetches historical candles in the background, even after it is usable.
async function openLauncher(page, lang) {
  await page.goto(`${baseUrl}/${lang}`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  for (const selector of ['.swiss-daily-strip', '.swiss-deck', '.daily-strip-cta']) {
    await page.locator(selector).waitFor({ state: 'visible', timeout: 15000 });
  }
  await page.waitForFunction(() => document.fonts.status === 'loaded', null, { timeout: 15000 });
}

async function runBrowserSmokeChecks() {
  let chromium;
  try {
    ({ chromium } = await import('playwright'));
  } catch (err) {
    throw new Error(
      `Playwright is not installed. Run "npm install --no-save playwright && npx playwright install chromium" first. (${err instanceof Error ? err.message : String(err)})`
    );
  }

  const browser = await chromium.launch({ headless: true });
  const failureScreenshotPath = path.join(rootDir, 'health-failure.png');

  try {
    // 1. Desktop 1280x800 full Daily Challenge flow + topbar overflow & anti-spoiler guard
    await runCheck('Browser/Desktop', '1280x800 Home -> Daily Challenge -> Topbar & Anti-Spoiler', async () => {
      const context = await browser.newContext({
        viewport: { width: 1280, height: 800 },
        locale: 'en-US',
      });
      const page = await context.newPage();
      const pageErrors = [];
      const consoleErrors = [];
      page.on('pageerror', (err) => pageErrors.push(err.message || String(err)));
      page.on('console', (msg) => {
        if (msg.type() === 'error') consoleErrors.push(msg.text());
      });

      try {
        await openLauncher(page, 'en');

        const homeOverflow = await page.evaluate(
          () => document.documentElement.scrollWidth - window.innerWidth
        );
        if (homeOverflow > 0) {
          throw new Error(`Homepage horizontal overflow detected: +${homeOverflow}px`);
        }

        // Launch Today's Daily Challenge
        await page.locator('.daily-strip-cta').click();
        await page.locator('.daily-briefing-modal').waitFor({ state: 'visible', timeout: 45000 });
        await page.locator('.daily-briefing-cta').click();
        await page.locator('.terminal-topbar .settle-btn').waitFor({ state: 'visible', timeout: 15000 });

        // Guard 1: Topbar Settle button must stay strictly inside 1280px viewport
        const layoutCheck = await page.evaluate(() => {
          const settle = document.querySelector('.terminal-topbar .settle-btn');
          const settleRect = settle ? settle.getBoundingClientRect() : null;
          const dailyTag = document.querySelector('.terminal-topbar .source-tag.daily-topbar-tag');
          const slippageToggle = document.querySelectorAll('.terminal-topbar .slippage-toggle-btn').length;
          const indexedToggle = document.querySelectorAll('.terminal-topbar .indexed-toggle-btn').length;
          const calendarToggle = Array.from(document.querySelectorAll('.terminal-topbar .tool-btn')).filter(
            (el) => /Calendar|财经日历/.test(el.textContent || '')
          ).length;
          const newsTicker = document.querySelectorAll('.desktop-news-ticker').length;
          const macroWidget = document.querySelectorAll('.macro-widget-box').length;
          return {
            viewportWidth: window.innerWidth,
            settleRight: settleRect ? settleRect.right : null,
            settleWidth: settleRect ? Math.round(settleRect.width) : 0,
            hasDailyTag: Boolean(dailyTag),
            slippageToggle,
            indexedToggle,
            calendarToggle,
            newsTicker,
            macroWidget,
          };
        });

        if (!layoutCheck.hasDailyTag) {
          throw new Error('Daily Challenge topbar badge missing');
        }
        if (
          layoutCheck.settleRight === null ||
          layoutCheck.settleWidth < 20 ||
          layoutCheck.settleRight > layoutCheck.viewportWidth
        ) {
          throw new Error(
            `Settle button overflows 1280px topbar (right=${layoutCheck.settleRight}px > viewport=${layoutCheck.viewportWidth}px)`
          );
        }
        if (
          layoutCheck.slippageToggle > 0 ||
          layoutCheck.indexedToggle > 0 ||
          layoutCheck.calendarToggle > 0
        ) {
          throw new Error(
            `Locked Daily Challenge toggles leaked into topbar (slippage=${layoutCheck.slippageToggle}, indexed=${layoutCheck.indexedToggle}, calendar=${layoutCheck.calendarToggle})`
          );
        }
        if (layoutCheck.newsTicker > 0 || layoutCheck.macroWidget > 0) {
          throw new Error(
            `Anti-spoiler violation in Daily Challenge (newsTicker=${layoutCheck.newsTicker}, macroWidget=${layoutCheck.macroWidget})`
          );
        }
        if (pageErrors.length > 0) {
          throw new Error(`Uncaught pageerror: ${pageErrors.join(' | ')}`);
        }
        if (consoleErrors.length > 0) {
          throw new Error(`Console errors: ${consoleErrors.join(' | ')}`);
        }

        return `Settle right=${layoutCheck.settleRight}/${layoutCheck.viewportWidth}px, rules locked, anti-spoiler clean, 0 errors`;
      } catch (err) {
        await page.screenshot({ path: failureScreenshotPath, fullPage: false }).catch(() => {});
        throw err;
      } finally {
        await context.close();
      }
    });

    // 2. Desktop secondary routes (/pricing, /terms, /privacy)
    await runCheck('Browser/Pages', 'Pricing, Terms & Privacy render cleanly', async () => {
      const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      const page = await context.newPage();
      const pageErrors = [];
      page.on('pageerror', (err) => pageErrors.push(err.message || String(err)));
      try {
        for (const route of ['/pricing', '/terms', '/privacy']) {
          await page.goto(`${baseUrl}${route}`, { waitUntil: 'networkidle', timeout: 20000 });
          const textLen = await page.evaluate(() => (document.body.innerText || '').trim().length);
          if (textLen < 200) {
            throw new Error(`Route ${route} rendered too little content (${textLen} chars)`);
          }
        }
        if (pageErrors.length > 0) {
          throw new Error(`Uncaught pageerror on secondary pages: ${pageErrors.join(' | ')}`);
        }
        return '/pricing, /terms, /privacy verified';
      } finally {
        await context.close();
      }
    });

    // 3. Mobile 390x844 layout & zero-error smoke check
    await runCheck('Browser/Mobile', '390x844 Mobile Homepage layout & 0 errors', async () => {
      const context = await browser.newContext({
        viewport: { width: 390, height: 844 },
        isMobile: true,
        hasTouch: true,
        locale: 'zh-CN',
      });
      const page = await context.newPage();
      const pageErrors = [];
      const consoleErrors = [];
      page.on('pageerror', (err) => pageErrors.push(err.message || String(err)));
      page.on('console', (msg) => {
        if (msg.type() === 'error') consoleErrors.push(msg.text());
      });
      try {
        await openLauncher(page, 'zh');

        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth - window.innerWidth
        );
        if (overflow > 0) {
          throw new Error(`Mobile horizontal overflow detected: +${overflow}px`);
        }
        if (pageErrors.length > 0) {
          throw new Error(`Mobile pageerror: ${pageErrors.join(' | ')}`);
        }
        if (consoleErrors.length > 0) {
          throw new Error(`Mobile console.error: ${consoleErrors.join(' | ')}`);
        }
        return '390x844 zero overflow, 0 errors';
      } catch (err) {
        await page.screenshot({ path: failureScreenshotPath, fullPage: false }).catch(() => {});
        throw err;
      } finally {
        await context.close();
      }
    });
  } finally {
    await browser.close();
  }
}

function writeGithubStepSummary(passed, failed) {
  const summaryPath = process.env.GITHUB_STEP_SUMMARY;
  if (!summaryPath) return;
  const lines = [
    `## Trader Trainer Live Health Check (${failed === 0 ? 'PASS' : 'FAIL'})`,
    `- **Target**: \`${baseUrl}\``,
    `- **Time (UTC)**: \`${new Date().toISOString()}\``,
    `- **Result**: ${passed} passed, ${failed} failed`,
    '',
    '| Status | Group | Check | Latency | Detail |',
    '| :---: | :--- | :--- | ---: | :--- |',
    ...results.map(
      (r) =>
        `| ${r.ok ? '✅' : '❌'} | ${r.group} | ${r.name} | ${r.ms}ms | ${r.detail.replace(/\|/g, '\\|')} |`
    ),
    '',
  ];
  fs.appendFileSync(summaryPath, lines.join('\n'), 'utf8');
}

async function main() {
  console.log(`\nRunning Trader Trainer Health Check against ${baseUrl} (browser=${runBrowser})...\n`);
  await checkPagesAndHeaders();
  await checkApisAndOAuth();
  await checkMarketData();
  if (runBrowser) {
    await runBrowserSmokeChecks();
  }

  const passed = results.filter((r) => r.ok).length;
  const failed = results.filter((r) => !r.ok).length;
  writeGithubStepSummary(passed, failed);

  console.log(`\nSummary: ${passed} passed, ${failed} failed.`);
  if (failed > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('Fatal health check error:', err);
  process.exit(1);
});
