import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  GET as telemetryGET,
  POST as telemetryPOST,
  recordServerTelemetry,
  resetTelemetryMemoryStoreForTests,
} from '../../../api/telemetry';
import {
  AdminTelemetryResponse,
  classifyEnvironment,
  formatDwellDuration,
  normalizeReferrerHost,
} from '../../data/telemetryService';

function getNodeEnv(): Record<string, string | undefined> {
  return (globalThis as unknown as { process: { env: Record<string, string | undefined> } }).process
    .env;
}

describe('telemetry helpers', () => {
  it('classifies production domain vs preview/localhost cleanly', () => {
    expect(classifyEnvironment('tradertrainer.app')).toBe('prod');
    expect(classifyEnvironment('www.tradertrainer.app')).toBe('prod');
    expect(classifyEnvironment('trader-trainer-git-dev-swen.vercel.app')).toBe('preview');
    expect(classifyEnvironment('localhost')).toBe('preview');
  });

  it('normalizes external referrers and ignores same-host navigation', () => {
    expect(normalizeReferrerHost('', 'tradertrainer.app')).toBe('direct');
    expect(normalizeReferrerHost('https://tradertrainer.app/zh', 'tradertrainer.app')).toBe(
      'direct'
    );
    expect(normalizeReferrerHost('https://t.co/abc123', 'tradertrainer.app')).toBe('x.com');
    expect(normalizeReferrerHost('https://www.github.com/swen-chan/trader-trainer', 'tradertrainer.app')).toBe(
      'github.com'
    );
  });

  it('formats active dwell durations in zh and en', () => {
    expect(formatDwellDuration(42, 'en')).toBe('42s');
    expect(formatDwellDuration(42, 'zh')).toBe('42秒');
    expect(formatDwellDuration(275, 'en')).toBe('4m 35s');
    expect(formatDwellDuration(275, 'zh')).toBe('4分35秒');
    expect(formatDwellDuration(3900, 'en')).toBe('1h 5m');
    expect(formatDwellDuration(3900, 'zh')).toBe('1小时5分');
  });
});

describe('Admin telemetry Human vs AI (MCP) isolation', () => {
  const origEnv = { ...getNodeEnv() };

  beforeEach(() => {
    resetTelemetryMemoryStoreForTests();
    const env = getNodeEnv();
    delete env.DATABASE_URL;
    delete env.POSTGRES_URL;
    delete env.STORAGE_DATABASE_URL;
    delete env.STORAGE_POSTGRES_URL;
    env.ADMIN_STATS_KEY = 'test_admin_secret_key';
  });

  afterEach(() => {
    const env = getNodeEnv();
    for (const k of Object.keys(env)) {
      if (!(k in origEnv)) delete env[k];
    }
    Object.assign(env, origEnv);
  });

  it('isolates AI MCP telemetry from human UV/sessions/dwell while aggregating full AI & MCP breakdown', async () => {
    // 1. Human web events on prod
    const humanPost = await telemetryPOST(
      new Request('https://tradertrainer.app/api/telemetry', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'https://tradertrainer.app',
        },
        body: JSON.stringify({
          events: [
            { visitorId: 'v_human_1', visitId: 't_h1', eventType: 'page_view', lang: 'zh', device: 'desktop' },
            {
              visitorId: 'v_human_1',
              visitId: 't_h1',
              eventType: 'session_start',
              symbol: 'BTCUSDT',
              mode: 'SCENARIO',
              scenarioId: '2024_yen_carry_flush',
              sessionId: 'human_ses_1',
            },
            {
              visitorId: 'v_human_1',
              visitId: 't_h1',
              eventType: 'first_trade',
              symbol: 'BTCUSDT',
              sessionId: 'human_ses_1',
            },
            {
              visitorId: 'v_human_1',
              visitId: 't_h1',
              eventType: 'session_settled',
              symbol: 'BTCUSDT',
              sessionId: 'human_ses_1',
            },
            // Spoofed server-only MCP event from browser must be dropped
            {
              visitorId: 'v_human_1',
              visitId: 't_h1',
              eventType: 'mcp_tool_call',
              metaFlag: 'start_replay_session',
            },
          ],
        }),
      })
    );
    expect(humanPost.status).toBe(202);
    const storedJson = (await humanPost.json()) as { stored: number };
    expect(storedJson.stored).toBe(4);

    // 2. Server-side AI MCP events on prod
    await recordServerTelemetry({
      reqOrigin: 'https://tradertrainer.app',
      userId: 'usr_ai_trader_1',
      eventType: 'session_start',
      symbol: 'XAUUSD',
      mode: 'SCENARIO',
      scenarioId: 'xau_2024_ath_breakout',
      sessionId: 'mcp_ses_1',
      aiClient: 'OAuth: ChatGPT',
    });
    await recordServerTelemetry({
      reqOrigin: 'https://tradertrainer.app',
      userId: 'usr_ai_trader_1',
      eventType: 'first_trade',
      symbol: 'XAUUSD',
      sessionId: 'mcp_ses_1',
      aiClient: 'OAuth: ChatGPT',
    });
    await recordServerTelemetry({
      reqOrigin: 'https://tradertrainer.app',
      userId: 'usr_ai_trader_1',
      eventType: 'session_settled',
      symbol: 'XAUUSD',
      sessionId: 'mcp_ses_1',
      aiClient: 'OAuth: ChatGPT',
    });
    await recordServerTelemetry({
      reqOrigin: 'https://tradertrainer.app',
      userId: 'usr_ai_trader_1',
      eventType: 'leaderboard_submit',
      symbol: 'XAUUSD',
      sessionId: 'mcp_ses_1',
      aiClient: 'GPT-5',
    });
    await recordServerTelemetry({
      reqOrigin: 'https://tradertrainer.app',
      userId: 'usr_ai_trader_1',
      eventType: 'mcp_backtest_run',
      symbol: 'XAUUSD',
      metaFlag: 'ema_cross',
      aiClient: 'OAuth: ChatGPT',
    });
    await recordServerTelemetry({
      reqOrigin: 'https://tradertrainer.app',
      userId: 'usr_ai_trader_1',
      eventType: 'mcp_tool_call',
      metaFlag: 'get_portfolio_analytics',
      durationMs: 120,
      aiClient: 'OAuth: ChatGPT',
    });
    await recordServerTelemetry({
      reqOrigin: 'https://tradertrainer.app',
      userId: 'usr_ai_trader_1',
      eventType: 'mcp_tool_call',
      metaFlag: 'start_replay_session',
      durationMs: 380,
      aiClient: 'OAuth: ChatGPT',
    });
    await recordServerTelemetry({
      reqOrigin: 'https://tradertrainer.app',
      userId: 'usr_ai_trader_1',
      eventType: 'mcp_tool_call',
      metaFlag: 'run_strategy_backtest',
      durationMs: 500,
      aiClient: 'OAuth: Claude',
    });

    // 3. Query Admin telemetry API
    const resp = await telemetryGET(
      new Request('https://tradertrainer.app/api/telemetry?days=7&env=prod', {
        headers: { 'x-admin-key': 'test_admin_secret_key' },
      })
    );
    expect(resp.status).toBe(200);
    const data = (await resp.json()) as AdminTelemetryResponse;

    // Human core KPIs MUST NOT include the AI user or AI sessions
    expect(data.summary.todayUv).toBe(1);
    expect(data.summary.dau).toBe(1);
    expect(data.summary.newSessions).toBe(1);
    expect(data.summary.firstTradeSessions).toBe(1);
    expect(data.summary.settledSessions).toBe(1);
    expect(data.summary.leaderboardSubmits).toBe(0);

    // AI / MCP block captures every AI activity cleanly
    expect(data.mcpAndCloud).toBeDefined();
    expect(data.mcpAndCloud!.activeMcpUsers).toBe(1);
    expect(data.mcpAndCloud!.aiNewSessions).toBe(1);
    expect(data.mcpAndCloud!.aiFirstTradeSessions).toBe(1);
    expect(data.mcpAndCloud!.aiSettledSessions).toBe(1);
    expect(data.mcpAndCloud!.aiLeaderboardSubmits).toBe(1);
    expect(data.mcpAndCloud!.aiBacktestRuns).toBe(1);
    expect(data.mcpAndCloud!.mcpToolCalls).toBe(3);
    expect(data.mcpAndCloud!.mcpAvgLatencyMs).toBe(333);
    expect(data.mcpAndCloud!.mcpCategorySplit).toEqual({ coach: 1, blind: 1, backtest: 1 });
    expect(data.mcpAndCloud!.aiTopStrategies).toEqual([{ strategy: 'ema_cross', runs: 1 }]);
    expect(data.mcpAndCloud!.aiClientUsage[0]).toEqual({ client: 'OAuth: ChatGPT', calls: 2 });

    // Symbol breakdown separates Human BTC vs AI Gold
    const btc = data.symbols.find((s) => s.symbol === 'BTCUSDT')!;
    const xau = data.symbols.find((s) => s.symbol === 'XAUUSD')!;
    expect(btc.sessions).toBe(1);
    expect(btc.aiSessions).toBe(0);
    expect(xau.sessions).toBe(0);
    expect(xau.aiSessions).toBe(1);
    expect(xau.aiFirstTrades).toBe(1);
    expect(xau.aiSettled).toBe(1);
    expect(xau.aiBacktests).toBe(1);

    // Scenarios separated cleanly
    expect(data.topScenarios).toEqual([{ scenarioId: '2024_yen_carry_flush', sessions: 1 }]);
    expect(data.aiTopScenarios).toEqual([{ scenarioId: 'xau_2024_ath_breakout', sessions: 1 }]);
    expect(data.combinedTopScenarios?.length).toBe(2);

    // Latest day in dailySeries carries both Human and AI tracks
    const todayPoint = data.dailySeries[data.dailySeries.length - 1];
    expect(todayPoint.uv).toBe(1);
    expect(todayPoint.sessions).toBe(1);
    expect(todayPoint.aiSessions).toBe(1);
    expect(todayPoint.aiBacktests).toBe(1);
    expect(todayPoint.mcpCalls).toBe(3);
  });
});
