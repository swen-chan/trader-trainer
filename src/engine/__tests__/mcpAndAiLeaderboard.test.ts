import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DELETE as authDELETE,
  GET as authGET,
  POST as authPOST,
  SESSION_COOKIE_NAME,
  resetAuthMemoryStoreForTests,
} from '../../../api/auth';
import { resetArchivesMemoryStoreForTests } from '../../../api/archives';
import {
  GET as lbGET,
  POST as lbPOST,
  resetLeaderboardMemoryStoreForTests,
  upsertLeaderboardEntryFromServer,
} from '../../../api/leaderboard';
import { GET as mcpGET, POST as mcpPOST } from '../../../api/mcp';

function getNodeEnv(): Record<string, string | undefined> {
  return (globalThis as unknown as { process: { env: Record<string, string | undefined> } }).process
    .env;
}

function extractCookieValue(resp: Response, cookieName: string): string {
  const header = resp.headers.get('set-cookie') || '';
  const re = new RegExp(`${cookieName}=([^;]+)`);
  const match = header.match(re);
  return match ? decodeURIComponent(match[1]) : '';
}

async function signInTestUser(email: string): Promise<string> {
  let sentCode = '';
  globalThis.fetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body || '{}')) as { subject?: string };
    const match = String(body.subject || '').match(/(\d{6})/);
    sentCode = match ? match[1] : '';
    return new Response(JSON.stringify({ id: 'email_mcp_test' }), { status: 200 });
  }) as typeof fetch;

  await authPOST(
    new Request('https://tradertrainer.app/api/auth?action=otp-request', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'https://tradertrainer.app' },
      body: JSON.stringify({ email, lang: 'en' }),
    })
  );
  const v = await authPOST(
    new Request('https://tradertrainer.app/api/auth?action=otp-verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'https://tradertrainer.app' },
      body: JSON.stringify({ email, code: sentCode }),
    })
  );
  return extractCookieValue(v, SESSION_COOKIE_NAME);
}

async function callMcp(
  apiKey: string,
  method: string,
  params: Record<string, unknown> = {},
  id = 1
) {
  const resp = await mcpPOST(
    new Request('https://tradertrainer.app/api/mcp', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
    })
  );
  return { status: resp.status, json: (await resp.json()) as Record<string, unknown> };
}

async function callMcpTool(apiKey: string, name: string, args: Record<string, unknown> = {}) {
  const { status, json } = await callMcp(apiKey, 'tools/call', { name, arguments: args });
  expect(status).toBe(200);
  const result = json.result as { content: Array<{ text: string }>; isError?: boolean };
  return {
    isError: Boolean(result.isError),
    data: JSON.parse(result.content[0].text) as Record<string, unknown>,
  };
}

describe('Cloud MCP Server (Coach + AI Blind Trading + Quant Backtest) & Human/AI Leaderboard', () => {
  const origEnv = { ...getNodeEnv() };
  const origFetch = globalThis.fetch;

  beforeEach(() => {
    resetAuthMemoryStoreForTests();
    resetArchivesMemoryStoreForTests();
    resetLeaderboardMemoryStoreForTests();
    const env = getNodeEnv();
    delete env.DATABASE_URL;
    delete env.POSTGRES_URL;
    delete env.STORAGE_DATABASE_URL;
    delete env.STORAGE_POSTGRES_URL;
    env.RESEND_API_KEY = 're_test_key';
  });

  afterEach(() => {
    const env = getNodeEnv();
    for (const k of Object.keys(env)) {
      if (!(k in origEnv)) delete env[k];
    }
    Object.assign(env, origEnv);
    globalThis.fetch = origFetch;
    vi.restoreAllMocks();
  });

  it('manages personal MCP API keys, enforces Bearer auth, and lists all 11 MCP tools', async () => {
    // Discovery GET works publicly
    const infoResp = await mcpGET();
    expect(infoResp.status).toBe(200);
    const infoJson = (await infoResp.json()) as { toolCount: number };
    expect(infoJson.toolCount).toBe(11);

    // Unauthenticated POST is rejected with 401
    const unauth = await callMcp('tt_live_invalid_token_1234567890123456', 'initialize');
    expect(unauth.status).toBe(401);

    // Sign in and create API key
    const sessionCookie = await signInTestUser('quant@tradertrainer.app');
    const createResp = await authPOST(
      new Request('https://tradertrainer.app/api/auth?action=api-keys', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'https://tradertrainer.app',
          Cookie: `${SESSION_COOKIE_NAME}=${sessionCookie}`,
        },
        body: JSON.stringify({ label: 'Antigravity Test' }),
      })
    );
    expect(createResp.status).toBe(200);
    const created = (await createResp.json()) as {
      ok: boolean;
      apiKey: string;
      key: { id: string; label: string };
    };
    expect(created.apiKey.startsWith('tt_live_')).toBe(true);

    // List keys returns metadata only
    const listResp = await authGET(
      new Request('https://tradertrainer.app/api/auth?action=api-keys', {
        headers: { Cookie: `${SESSION_COOKIE_NAME}=${sessionCookie}` },
      })
    );
    const listJson = (await listResp.json()) as { keys: Array<{ id: string; label: string }> };
    expect(listJson.keys).toHaveLength(1);
    expect(listJson.keys[0].label).toBe('Antigravity Test');

    // MCP initialize & tools/list succeed with Bearer key
    const init = await callMcp(created.apiKey, 'initialize');
    expect(init.status).toBe(200);
    const toolsList = await callMcp(created.apiKey, 'tools/list');
    const tools = (toolsList.json.result as { tools: Array<{ name: string }> }).tools;
    expect(tools).toHaveLength(11);
    expect(tools.map((t) => t.name)).toContain('run_strategy_backtest');

    // Revoking key immediately blocks MCP access
    const delResp = await authDELETE(
      new Request(`https://tradertrainer.app/api/auth?action=api-keys&id=${created.key.id}`, {
        method: 'DELETE',
        headers: {
          Origin: 'https://tradertrainer.app',
          Cookie: `${SESSION_COOKIE_NAME}=${sessionCookie}`,
        },
      })
    );
    expect(delResp.status).toBe(200);

    const blocked = await callMcp(created.apiKey, 'ping');
    expect(blocked.status).toBe(401);
  });

  it('runs complete zero-lookahead AI blind drill -> settles to cloud archives & AI Leaderboard -> queries Human/AI/Combined tabs & AI Coach', async () => {
    const sessionCookie = await signInTestUser('ai_arena@tradertrainer.app');
    const createResp = await authPOST(
      new Request('https://tradertrainer.app/api/auth?action=api-keys', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'https://tradertrainer.app',
          Cookie: `${SESSION_COOKIE_NAME}=${sessionCookie}`,
        },
        body: JSON.stringify({ label: 'Gemini Trader' }),
      })
    );
    const { apiKey } = (await createResp.json()) as { apiKey: string };

    // 1. Start blind Base-100 session (offline deterministic synthetic for fast test)
    const startRes = await callMcpTool(apiKey, 'start_replay_session', {
      symbol: 'XAUUSD',
      scenarioId: 'xau_2024_ath_breakout',
      blindReveal: true,
      indexedPrice: true,
      volatilitySlippage: true,
      aiModel: 'Gemini 2.5 Pro',
      forceSynthetic: true,
    });
    expect(startRes.isError).toBe(false);
    const sessionObj = startRes.data.session as {
      sessionId: string;
      markPrice: number;
      priceScaleMode: string;
      blindMode: boolean;
    };
    expect(sessionObj.priceScaleMode).toBe('BASE_100');
    expect(sessionObj.blindMode).toBe(true);
    expect(sessionObj.markPrice).toBeCloseTo(100, 1);
    expect(startRes.data.scenarioRevealed).toBeNull();

    // 2. Place a Risk%-sized Market LONG in Base-100 coordinates
    const orderRes = await callMcpTool(apiKey, 'place_order', {
      sessionId: sessionObj.sessionId,
      side: 'LONG',
      orderType: 'MARKET',
      leverage: 10,
      riskPct: 1.5,
      stopLoss: 98.5,
      takeProfit: 103.5,
      note: 'Opening breakout long',
    });
    expect(orderRes.isError).toBe(false);
    expect(orderRes.data.ok).toBe(true);

    // 3. Step forward 180 minutes
    const stepRes = await callMcpTool(apiKey, 'step_replay', {
      sessionId: sessionObj.sessionId,
      minutes: 180,
      stopOnEvent: true,
    });
    expect(stepRes.isError).toBe(false);
    expect(Number(stepRes.data.barsStepped)).toBeGreaterThan(0);

    // 4. Settle session -> saves to cloud_archives + publishes to AI Leaderboard
    const settleRes = await callMcpTool(apiKey, 'settle_session', {
      sessionId: sessionObj.sessionId,
      reviewNote: 'Followed 1.5% risk sizing discipline.',
      submitToAiLeaderboard: true,
      aiModel: 'Gemini 2.5 Pro',
    });
    expect(settleRes.isError).toBe(false);
    expect(settleRes.data.savedToCloudArchives).toBe(true);
    expect(settleRes.data.revealedScenario).toBeTruthy();
    const aiLb = settleRes.data.aiLeaderboard as { rank: number; totalAiEntries: number };
    expect(aiLb.rank).toBe(1);
    expect(aiLb.totalAiEntries).toBe(1);

    // 5. Also submit a Human entry to the leaderboard & verify Combined / Human / AI filters!
    const humanPost = await lbPOST(
      new Request('https://tradertrainer.app/api/leaderboard', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'https://tradertrainer.app',
        },
        body: JSON.stringify({
          id: 'human_sess_001',
          username: 'HumanPro',
          symbol: 'XAUUSD',
          mode: 'SCENARIO',
          scenarioId: 'xau_2024_ath_breakout',
          sessionLabel: 'Gold ATH',
          durationDays: 10,
          returnPct: 24.5,
          netPnl: 2450,
          maxDrawdownPct: 4.2,
          winRatePct: 65,
          payoffRatio: 2.1,
          closedTradeCount: 4,
          totalExecutions: 8,
        }),
      })
    );
    expect(humanPost.status).toBe(200);

    const allBoard = (await (
      await lbGET(new Request('https://tradertrainer.app/api/leaderboard?traderType=ALL'))
    ).json()) as { entries: Array<{ traderType: string; aiModel?: string }> };
    const humanBoard = (await (
      await lbGET(new Request('https://tradertrainer.app/api/leaderboard?traderType=HUMAN'))
    ).json()) as { entries: Array<{ traderType: string; username: string }> };
    const aiBoard = (await (
      await lbGET(new Request('https://tradertrainer.app/api/leaderboard?traderType=AI'))
    ).json()) as { entries: Array<{ traderType: string; aiModel?: string; hasReplay?: boolean }> };

    expect(allBoard.entries).toHaveLength(2);
    expect(humanBoard.entries).toHaveLength(1);
    expect(humanBoard.entries[0].username).toBe('HumanPro');
    expect(aiBoard.entries).toHaveLength(1);
    expect(aiBoard.entries[0].traderType).toBe('AI');
    expect(aiBoard.entries[0].aiModel).toBe('Gemini 2.5 Pro');
    expect(aiBoard.entries[0].hasReplay).toBe(true);

    // 6. AI Coach tools read the settled cloud archive & compute portfolio analytics
    const coachList = await callMcpTool(apiKey, 'list_my_sessions', { status: 'COMPLETED' });
    expect(coachList.isError).toBe(false);
    expect(coachList.data.count).toBe(1);

    const coachDetail = await callMcpTool(apiKey, 'get_session_detail', {
      sessionId: sessionObj.sessionId,
    });
    expect(coachDetail.isError).toBe(false);
    expect(coachDetail.data.reviewNote).toBe('Followed 1.5% risk sizing discipline.');

    const coachAnalytics = await callMcpTool(apiKey, 'get_portfolio_analytics');
    expect(coachAnalytics.isError).toBe(false);
    expect((coachAnalytics.data.analytics as { settledCount: number }).settledCount).toBe(1);
  });

  it('executes fast 1m quant strategy backtest across campaigns and saves best run when requested', async () => {
    const sessionCookie = await signInTestUser('backtester@tradertrainer.app');
    const createResp = await authPOST(
      new Request('https://tradertrainer.app/api/auth?action=api-keys', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'https://tradertrainer.app',
          Cookie: `${SESSION_COOKIE_NAME}=${sessionCookie}`,
        },
        body: JSON.stringify({ label: 'Quant Runner' }),
      })
    );
    const { apiKey } = (await createResp.json()) as { apiKey: string };

    const bt = await callMcpTool(apiKey, 'run_strategy_backtest', {
      symbol: 'BTCUSDT',
      strategy: 'ema_cross',
      scenarioIds: ['2020_dec_20k_breakout', '2024_yen_carry_flush'],
      timeframe: '15m',
      leverage: 10,
      riskPctPerTrade: 1.5,
      stopLossPct: 1.0,
      takeProfitRR: 2.0,
      saveBestToArchives: true,
      forceSynthetic: true,
    });

    expect(bt.isError).toBe(false);
    expect(bt.data.campaignsTested).toBe(2);
    expect(Array.isArray(bt.data.results)).toBe(true);
    expect(typeof bt.data.savedArchiveId).toBe('string');

    // Confirm saved best backtest appears in cloud archives
    const list = await callMcpTool(apiKey, 'list_my_sessions');
    expect(list.data.count).toBe(1);
  });

  it('decodes real static CDN TradFi v2 campaign bundles (XAUUSD / US100) into finite Base-100 candles', async () => {
    const sessionCookie = await signInTestUser('gold-blind@tradertrainer.app');
    const createResp = await authPOST(
      new Request('https://tradertrainer.app/api/auth?action=api-keys', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'https://tradertrainer.app',
          Cookie: `${SESSION_COOKIE_NAME}=${sessionCookie}`,
        },
        body: JSON.stringify({ label: 'Gold Blind Tester' }),
      })
    );
    const { apiKey } = (await createResp.json()) as { apiKey: string };

    const fsMod = (await import(/* @vite-ignore */ 'node:' + 'fs')) as {
      readFileSync: (p: URL, enc: 'utf8') => string;
    };
    const rawJson = fsMod.readFileSync(
      new URL('../../../public/data/campaigns/xau_2024_ath_breakout.json', import.meta.url),
      'utf8'
    );
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/data/campaigns/xau_2024_ath_breakout.json')) {
        return new Response(rawJson, {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('not found', { status: 404 });
    }) as typeof fetch;

    const started = await callMcpTool(apiKey, 'start_replay_session', {
      symbol: 'XAUUSD',
      scenarioId: 'xau_2024_ath_breakout',
      blindReveal: true,
      indexedPrice: true,
      volatilitySlippage: true,
      positionMode: 'ONE_WAY',
      aiModel: 'GPT-5',
    });

    expect(started.isError).toBe(false);
    const sess = started.data.session as {
      sessionId: string;
      markPrice: number;
      equity: number;
      priceScaleMode: string;
    };
    expect(sess.priceScaleMode).toBe('BASE_100');
    expect(typeof sess.markPrice).toBe('number');
    expect(Number.isFinite(sess.markPrice)).toBe(true);
    expect(sess.markPrice).toBeCloseTo(100, 2);

    const candles = started.data.initialCandles as {
      '15m': Array<{ o: number; h: number; l: number; c: number; v: number }>;
      '1h': Array<{ o: number; h: number; l: number; c: number; v: number }>;
    };
    expect(candles['15m'].length).toBeGreaterThan(10);
    expect(candles['1h'].length).toBeGreaterThan(10);
    for (const c of [...candles['15m'], ...candles['1h']]) {
      expect(typeof c.o).toBe('number');
      expect(typeof c.h).toBe('number');
      expect(typeof c.l).toBe('number');
      expect(typeof c.c).toBe('number');
      expect(Number.isFinite(c.o) && c.o > 50 && c.o < 200).toBe(true);
      expect(c.h >= c.l).toBe(true);
    }
  });

  it('filters leaderboard entries by rolling 7D, 30D, and 6M windows', async () => {
    const now = Date.now();
    const dayMs = 24 * 60 * 60 * 1000;
    const baseEntry = {
      traderType: 'HUMAN' as const,
      symbol: 'BTCUSDT' as const,
      mode: 'RANDOM' as const,
      sessionLabel: 'BTC Window Test',
      durationDays: 7,
      netPnl: 1200,
      maxDrawdownPct: 5,
      winRatePct: 60,
      payoffRatio: 2,
      closedTradeCount: 4,
      totalExecutions: 8,
      calmarScore: 2.4,
    };

    await upsertLeaderboardEntryFromServer({
      ...baseEntry,
      id: 'lb_win_3d',
      username: 'FreshTrader',
      returnPct: 12,
      submittedAt: now - 3 * dayMs,
    });
    await upsertLeaderboardEntryFromServer({
      ...baseEntry,
      id: 'lb_win_15d',
      username: 'MonthTrader',
      returnPct: 45,
      submittedAt: now - 15 * dayMs,
    });
    await upsertLeaderboardEntryFromServer({
      ...baseEntry,
      id: 'lb_win_90d',
      username: 'SeasonTrader',
      returnPct: 90,
      submittedAt: now - 90 * dayMs,
    });
    await upsertLeaderboardEntryFromServer({
      ...baseEntry,
      id: 'lb_win_220d',
      username: 'AncientTrader',
      returnPct: 500,
      submittedAt: now - 220 * dayMs,
    });

    const r7 = (await (
      await lbGET(new Request('https://tradertrainer.app/api/leaderboard?window=7D'))
    ).json()) as { entries: Array<{ id: string }>; totalCount: number };
    expect(r7.totalCount).toBe(1);
    expect(r7.entries.map((e) => e.id)).toEqual(['lb_win_3d']);

    const r30 = (await (
      await lbGET(new Request('https://tradertrainer.app/api/leaderboard?window=30D'))
    ).json()) as { entries: Array<{ id: string }>; totalCount: number };
    expect(r30.totalCount).toBe(2);
    expect(r30.entries.map((e) => e.id)).toEqual(['lb_win_15d', 'lb_win_3d']);

    const r6m = (await (
      await lbGET(new Request('https://tradertrainer.app/api/leaderboard?window=6M'))
    ).json()) as { entries: Array<{ id: string }>; totalCount: number };
    expect(r6m.totalCount).toBe(3);
    expect(r6m.entries.map((e) => e.id)).toEqual(['lb_win_90d', 'lb_win_15d', 'lb_win_3d']);
  });
});
