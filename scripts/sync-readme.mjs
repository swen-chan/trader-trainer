#!/usr/bin/env node
/**
 * Single-Source-of-Truth README Sync & Project Consistency Guard.
 *
 * 1. Syncs supported markets & campaign counts from src/data/assets.ts + src/data/scenarios.ts
 *    into <!-- AUTO-ASSETS:START --> ... <!-- AUTO-ASSETS:END --> in README.md & README.zh-CN.md.
 * 2. Syncs Cloud MCP tool catalog from api/mcp.ts
 *    into <!-- AUTO-MCP-TOOLS:START --> ... <!-- AUTO-MCP-TOOLS:END --> in README.md & README.zh-CN.md.
 * 3. Verifies package.json === package-lock.json version alignment.
 * 4. Guards Vercel Hobby Serverless Function cap (<= 12 files in api/*.ts).
 * 5. Guards Node ESM `.js` extensions on all relative imports inside `api/` TypeScript files.
 * 6. Guards scenario & static CDN campaign ID parity between frontend (src/) and MCP backend (api/_lib/).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const isCheckMode = process.argv.includes('--check');
let drifted = false;

const assetsSrc = fs.readFileSync(path.join(rootDir, 'src/data/assets.ts'), 'utf8');
const scenariosSrc = fs.readFileSync(path.join(rootDir, 'src/data/scenarios.ts'), 'utf8');
const mcpSrc = fs.readFileSync(path.join(rootDir, 'api/mcp.ts'), 'utf8');
const mcpMarketSrc = fs.readFileSync(path.join(rootDir, 'api/_lib/mcpMarketData.ts'), 'utf8');
const precookedSrc = fs.readFileSync(path.join(rootDir, 'src/data/precookedCampaigns.ts'), 'utf8');

// === 1. Extract Supported Markets & Campaign Counts ===
const symbolsMatch = assetsSrc.match(/export const ALL_SYMBOLS[^=]*=\s*\[([^\]]+)\]/);
if (!symbolsMatch) {
  throw new Error('Could not parse ALL_SYMBOLS from src/data/assets.ts');
}
const symbols = [...symbolsMatch[1].matchAll(/'([A-Z0-9]+)'/g)].map((m) => m[1]);

const assetEntries = symbols.map((sym) => {
  const blockRe = new RegExp(`\\b${sym}:\\s*\\{([\\s\\S]*?)\\n  \\},`);
  const m = assetsSrc.match(blockRe);
  if (!m) throw new Error(`Could not parse ASSET_SPECS.${sym}`);
  const block = m[1];
  const pick = (key) => {
    const km = block.match(new RegExp(`${key}:\\s*'([^']+)'`));
    return km ? km[1] : '';
  };
  const scMatches = scenariosSrc.match(new RegExp(`symbol:\\s*'${sym}'`, 'g')) || [];
  const implicitBtc =
    sym === 'BTCUSDT'
      ? (scenariosSrc.match(/^\s{2}\{\n\s{4}id:\s*'(?!xau_|us100_|us500_|cn50_)/gm) || []).length -
        scMatches.length
      : 0;
  const campaignCount = scMatches.length + Math.max(0, implicitBtc);

  return {
    symbol: sym,
    nameZh: pick('nameZh'),
    nameEn: pick('nameEn'),
    feedZh: pick('feedZh'),
    feedEn: pick('feedEn'),
    hoursHintZh: pick('hoursHintZh'),
    hoursHintEn: pick('hoursHintEn'),
    campaignCount,
  };
});

const totalCampaigns = assetEntries.reduce((acc, a) => acc + a.campaignCount, 0);

const enTable = [
  `<!-- AUTO-ASSETS:START -->`,
  `> **${assetEntries.length} Supported Markets** · **${totalCampaigns} Historic Campaigns** *(auto-synced from [assets.ts](./src/data/assets.ts))*`,
  ``,
  `| Symbol | Market | Historical 1m Feed | Session Hours | Campaigns |`,
  `| :--- | :--- | :--- | :--- | :---: |`,
  ...assetEntries.map(
    (a) =>
      `| \`${a.symbol}\` | **${a.nameEn}** | ${a.feedEn} | ${a.hoursHintEn} | ${a.campaignCount} |`
  ),
  `<!-- AUTO-ASSETS:END -->`,
].join('\n');

const zhTable = [
  `<!-- AUTO-ASSETS:START -->`,
  `> 当前已支持 **${assetEntries.length} 大全球市场** · **${totalCampaigns} 场历史经典战役** *（由 [assets.ts](./src/data/assets.ts) 自动同步生成）*`,
  ``,
  `| 交易标的 | 市场名称 | 1m 历史数据源 | 交易时段机制 | 经典战役 |`,
  `| :--- | :--- | :--- | :--- | :---: |`,
  ...assetEntries.map(
    (a) =>
      `| \`${a.symbol}\` | **${a.nameZh}** | ${a.feedZh} | ${a.hoursHintZh} | ${a.campaignCount} 场 |`
  ),
  `<!-- AUTO-ASSETS:END -->`,
].join('\n');

// === 2. Extract Cloud MCP Tools Catalog ===
const mcpToolsBlock = mcpSrc.match(/export const MCP_TOOL_DEFINITIONS = \[([\s\S]*?)\n\];/);
if (!mcpToolsBlock) {
  throw new Error('Could not parse MCP_TOOL_DEFINITIONS from api/mcp.ts');
}
const mcpToolNames = [...mcpToolsBlock[1].matchAll(/^\s{4}name:\s*'([a-z0-9_]+)'/gm)].map(
  (m) => m[1]
);

const TOOL_GROUPS = {
  list_my_sessions: { en: 'AI Coach', zh: 'AI 复盘教练' },
  get_session_detail: { en: 'AI Coach', zh: 'AI 复盘教练' },
  get_portfolio_analytics: { en: 'AI Coach', zh: 'AI 复盘教练' },
  list_scenarios: { en: 'Blind Trading', zh: 'AI 盲测竞技' },
  start_replay_session: { en: 'Blind Trading', zh: 'AI 盲测竞技' },
  get_market_state: { en: 'Blind Trading', zh: 'AI 盲测竞技' },
  step_replay: { en: 'Blind Trading', zh: 'AI 盲测竞技' },
  place_order: { en: 'Blind Trading', zh: 'AI 盲测竞技' },
  manage_position: { en: 'Blind Trading', zh: 'AI 盲测竞技' },
  settle_session: { en: 'Blind Trading', zh: 'AI 盲测竞技' },
  run_strategy_backtest: { en: 'Quant Backtest', zh: '1m 量化回测' },
};

const enMcpTable = [
  `<!-- AUTO-MCP-TOOLS:START -->`,
  `> **${mcpToolNames.length} Cloud MCP Tools** via Streamable HTTP + OAuth 2.1 at \`https://tradertrainer.app/api/mcp\` *(auto-synced from [api/mcp.ts](./api/mcp.ts))*`,
  ``,
  `| Pillar | Tools |`,
  `| :--- | :--- |`,
  `| **AI Trading Coach** | ${mcpToolNames.filter((t) => TOOL_GROUPS[t]?.en === 'AI Coach').map((t) => `\`${t}\``).join(', ')} |`,
  `| **Zero-Lookahead Blind Trading** | ${mcpToolNames.filter((t) => TOOL_GROUPS[t]?.en === 'Blind Trading').map((t) => `\`${t}\``).join(', ')} |`,
  `| **1m Quant Strategy Backtest** | ${mcpToolNames.filter((t) => TOOL_GROUPS[t]?.en === 'Quant Backtest').map((t) => `\`${t}\``).join(', ')} |`,
  `<!-- AUTO-MCP-TOOLS:END -->`,
].join('\n');

const zhMcpTable = [
  `<!-- AUTO-MCP-TOOLS:START -->`,
  `> 共开放 **${mcpToolNames.length} 个云端 MCP 工具**（Streamable HTTP + OAuth 2.1，端点 \`https://tradertrainer.app/api/mcp\`，*由 [api/mcp.ts](./api/mcp.ts) 自动同步*）`,
  ``,
  `| 场景模块 | 开放工具 |`,
  `| :--- | :--- |`,
  `| **AI 交易复盘教练** | ${mcpToolNames.filter((t) => TOOL_GROUPS[t]?.en === 'AI Coach').map((t) => `\`${t}\``).join('、')} |`,
  `| **AI 零未来函数盲测** | ${mcpToolNames.filter((t) => TOOL_GROUPS[t]?.en === 'Blind Trading').map((t) => `\`${t}\``).join('、')} |`,
  `| **1m 量化策略回测** | ${mcpToolNames.filter((t) => TOOL_GROUPS[t]?.en === 'Quant Backtest').map((t) => `\`${t}\``).join('、')} |`,
  `<!-- AUTO-MCP-TOOLS:END -->`,
].join('\n');

function syncBlock(relPath, markerName, replacement) {
  const fullPath = path.join(rootDir, relPath);
  const content = fs.readFileSync(fullPath, 'utf8');
  const markerRe = new RegExp(
    `<!-- ${markerName}:START -->[\\s\\S]*?<!-- ${markerName}:END -->`
  );
  if (!markerRe.test(content)) {
    throw new Error(`Missing ${markerName} markers in ${relPath}`);
  }
  const updated = content.replace(markerRe, replacement);
  if (updated !== content) {
    if (isCheckMode) {
      console.error(`DRIFT DETECTED (${markerName}) in ${relPath}: run "npm run sync:docs" to update.`);
      drifted = true;
    } else {
      fs.writeFileSync(fullPath, updated, 'utf8');
      console.log(`Updated ${markerName} in ${relPath}`);
    }
  }
}

syncBlock('README.md', 'AUTO-ASSETS', enTable);
syncBlock('README.zh-CN.md', 'AUTO-ASSETS', zhTable);
syncBlock('README.md', 'AUTO-MCP-TOOLS', enMcpTable);
syncBlock('README.zh-CN.md', 'AUTO-MCP-TOOLS', zhMcpTable);

// === 3. Version Alignment (package.json === package-lock.json) ===
const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
const lock = JSON.parse(fs.readFileSync(path.join(rootDir, 'package-lock.json'), 'utf8'));
if (pkg.version !== lock.version || pkg.version !== lock.packages?.['']?.version) {
  if (isCheckMode) {
    console.error(
      `VERSION DRIFT: package.json (${pkg.version}) != package-lock.json (${lock.version})`
    );
    drifted = true;
  } else {
    lock.version = pkg.version;
    if (lock.packages?.['']) lock.packages[''].version = pkg.version;
    fs.writeFileSync(path.join(rootDir, 'package-lock.json'), `${JSON.stringify(lock, null, 2)}\n`);
    console.log(`Synced package-lock.json version to ${pkg.version}`);
  }
}

// === 4. Vercel Hobby Serverless Function Cap Guard (<= 12) ===
const apiDir = path.join(rootDir, 'api');
const serverlessFunctions = fs
  .readdirSync(apiDir)
  .filter((f) => f.endsWith('.ts') && !f.startsWith('_'));
if (serverlessFunctions.length > 12) {
  console.error(
    `VERCEL FUNCTION CAP EXCEEDED: ${serverlessFunctions.length}/12 in api/ (${serverlessFunctions.join(', ')})`
  );
  drifted = true;
}

// === 5. Node ESM `.js` Relative Import Guard inside api/**/*.ts ===
function walkTsFiles(dir) {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) results.push(...walkTsFiles(full));
    else if (entry.name.endsWith('.ts')) results.push(full);
  }
  return results;
}
for (const filePath of walkTsFiles(apiDir)) {
  const src = fs.readFileSync(filePath, 'utf8');
  const imports = [...src.matchAll(/from\s+['"](\.\.?\/[^'"]+)['"]/g)];
  for (const m of imports) {
    const spec = m[1];
    if (!spec.endsWith('.js') && !spec.endsWith('.json')) {
      console.error(
        `ESM IMPORT ERROR in ${path.relative(rootDir, filePath)}: "${spec}" must end with .js for Vercel Node ESM`
      );
      drifted = true;
    }
  }
}

// === 6. Static CDN Campaign & Scenario Parity Guard (Frontend <-> MCP Backend) ===
const extractIdsFromSet = (src, varName) => {
  const m = src.match(new RegExp(`${varName}[\\s\\S]*?\\[([\\s\\S]*?)\\]`));
  if (!m) return [];
  return [...m[1].matchAll(/'([a-z0-9_]+)'/g)].map((x) => x[1]).sort();
};
const fePrecooked = extractIdsFromSet(precookedSrc, 'PRECOOKED_TRADFI_CAMPAIGN_IDS');
const bePrecooked = extractIdsFromSet(mcpMarketSrc, 'PRECOOKED_CAMPAIGN_IDS');
const diskCampaigns = fs
  .readdirSync(path.join(rootDir, 'public/data/campaigns'))
  .filter((f) => f.endsWith('.json'))
  .map((f) => f.replace(/\.json$/, ''))
  .sort();

if (JSON.stringify(fePrecooked) !== JSON.stringify(bePrecooked)) {
  console.error(
    `PRECOOKED CAMPAIGN DRIFT: frontend (${fePrecooked.length}) != api/_lib/mcpMarketData.ts (${bePrecooked.length})`
  );
  drifted = true;
}
if (JSON.stringify(fePrecooked) !== JSON.stringify(diskCampaigns)) {
  console.error(
    `STATIC CDN FILE DRIFT: precooked list (${fePrecooked.length}) != public/data/campaigns (${diskCampaigns.length})`
  );
  drifted = true;
}

const feScenarioIds = [...scenariosSrc.matchAll(/^\s{4}id:\s*'([a-z0-9_]+)'/gm)]
  .map((m) => m[1])
  .sort();
const beScenarioIds = [...mcpMarketSrc.matchAll(/\{\s*id:\s*'([a-z0-9_]+)'/g)]
  .map((m) => m[1])
  .sort();
if (JSON.stringify(feScenarioIds) !== JSON.stringify(beScenarioIds)) {
  console.error(
    `SCENARIO PARITY DRIFT: src/data/scenarios.ts (${feScenarioIds.length}) != api/_lib/mcpMarketData.ts (${beScenarioIds.length})`
  );
  drifted = true;
}

// === 7. Vercel config & seasonal theme parity guard ===
try {
  const vercelCfg = JSON.parse(fs.readFileSync(path.join(rootDir, 'vercel.json'), 'utf8'));
  const globalHeaders =
    vercelCfg.headers?.find((h) => h.source === '/(.*)')?.headers?.map((x) => x.key) ?? [];
  for (const requiredHeader of [
    'X-Content-Type-Options',
    'X-Frame-Options',
    'Strict-Transport-Security',
  ]) {
    if (!globalHeaders.includes(requiredHeader)) {
      console.error(`VERCEL SECURITY HEADER MISSING in vercel.json: ${requiredHeader}`);
      drifted = true;
    }
  }
  const rewriteSources = new Set((vercelCfg.rewrites ?? []).map((r) => r.source));
  for (const requiredRewrite of [
    '/.well-known/oauth-protected-resource',
    '/.well-known/oauth-authorization-server',
  ]) {
    if (!rewriteSources.has(requiredRewrite)) {
      console.error(`VERCEL OAUTH REWRITE MISSING in vercel.json: ${requiredRewrite}`);
      drifted = true;
    }
  }
} catch (err) {
  console.error(`INVALID vercel.json: ${err instanceof Error ? err.message : String(err)}`);
  drifted = true;
}

const seasonalSrc = fs.readFileSync(path.join(rootDir, 'src/config/seasonalTheme.ts'), 'utf8');
const ogCardSrc = fs.readFileSync(path.join(rootDir, 'api/og-card.ts'), 'utf8');
const feXmas = seasonalSrc.match(/CHRISTMAS_EDITION\s*=\s*(true|false)/)?.[1];
const beXmas = ogCardSrc.match(/CHRISTMAS_EDITION\s*=\s*(true|false)/)?.[1];
if (feXmas && beXmas && feXmas !== beXmas) {
  console.error(
    `SEASONAL THEME DRIFT: src/config/seasonalTheme.ts (${feXmas}) != api/og-card.ts (${beXmas})`
  );
  drifted = true;
}

if (drifted) {
  process.exit(1);
}

console.log(
  `Consistency checks passed: ${assetEntries.length} markets, ${totalCampaigns} campaigns, ${diskCampaigns.length} CDN bundles, ${mcpToolNames.length} MCP tools, ${serverlessFunctions.length}/12 Vercel functions.`
);
