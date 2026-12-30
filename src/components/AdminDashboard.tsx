import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  ArrowLeft,
  Bot,
  Clock,
  Cpu,
  Database,
  Globe,
  Lock,
  LogOut,
  Monitor,
  RefreshCw,
  ShieldCheck,
  TrendingUp,
  Users,
} from 'lucide-react';
import { SCENARIO_PRESETS } from '../data/scenarios';
import {
  AdminTelemetryResponse,
  TelemetryEnv,
  classifyEnvironment,
  fetchAdminTelemetry,
  formatDwellDuration,
  loadSavedAdminKey,
  saveAdminKey,
} from '../data/telemetryService';
import { useI18n } from '../i18n/I18nContext';
import { BrandLogo } from './BrandLogo';

const DAY_RANGES = [7, 14, 30, 90] as const;
type ActorScope = 'ALL' | 'HUMAN' | 'AI';

function pctRatio(num: number, den: number): string {
  if (den <= 0) return '--';
  return `${((num / den) * 100).toFixed(1)}%`;
}

export const AdminDashboard: React.FC = () => {
  const { lang, toggleLang, tr } = useI18n();
  const [adminKey, setAdminKey] = useState<string>(() => loadSavedAdminKey());
  const [keyInput, setKeyInput] = useState<string>(() => loadSavedAdminKey());
  const [rememberKey, setRememberKey] = useState<boolean>(true);
  const [env, setEnv] = useState<TelemetryEnv>(() =>
    typeof window !== 'undefined' ? classifyEnvironment(window.location.hostname) : 'prod'
  );
  const [days, setDays] = useState<number>(7);
  const [actorScope, setActorScope] = useState<ActorScope>('ALL');
  const [loading, setLoading] = useState<boolean>(false);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [stats, setStats] = useState<AdminTelemetryResponse | null>(null);
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  const scenarioTitleMap = useMemo(() => {
    const map = new Map<string, { zh: string; en: string }>();
    for (const s of SCENARIO_PRESETS) {
      map.set(s.id, { zh: s.title, en: s.titleEn ?? s.title });
    }
    return map;
  }, []);

  const loadStats = useCallback(
    async (keyToUse: string, targetDays: number, targetEnv: TelemetryEnv) => {
      if (!keyToUse.trim()) return;
      setLoading(true);
      setErrorCode(null);
      const res = await fetchAdminTelemetry({
        adminKey: keyToUse.trim(),
        days: targetDays,
        env: targetEnv,
      });
      setLoading(false);
      if (res.data) {
        setStats(res.data);
        setAdminKey(keyToUse.trim());
        if (rememberKey) {
          saveAdminKey(keyToUse.trim());
        }
      } else {
        setStats(null);
        setErrorCode(res.error || 'UNKNOWN_ERROR');
        if (res.status === 401) {
          saveAdminKey('');
        }
      }
    },
    [rememberKey]
  );

  // Auto-load on mount if a saved admin key exists
  useEffect(() => {
    if (adminKey) {
      void loadStats(adminKey, days, env);
    }
  }, [adminKey, days, env, loadStats]);

  const handleSubmitLogin = (e: React.FormEvent) => {
    e.preventDefault();
    if (!keyInput.trim()) return;
    void loadStats(keyInput.trim(), days, env);
  };

  const handleSignOut = () => {
    saveAdminKey('');
    setAdminKey('');
    setKeyInput('');
    setStats(null);
    setErrorCode(null);
  };

  const chartGeom = useMemo(() => {
    if (!stats || stats.dailySeries.length === 0) return null;
    const width = 760;
    const height = 180;
    const padL = 34;
    const padR = 14;
    const padT = 18;
    const padB = 26;
    const plotW = width - padL - padR;
    const plotH = height - padT - padB;
    const n = stats.dailySeries.length;
    const maxVal = Math.max(
      4,
      ...stats.dailySeries.map((d) => {
        const aiActivity = (d.aiSessions ?? 0) + (d.aiBacktests ?? 0);
        if (actorScope === 'AI') {
          return Math.max(aiActivity, d.mcpCalls ?? 0);
        }
        if (actorScope === 'HUMAN') {
          return Math.max(d.uv, d.sessions);
        }
        return Math.max(d.uv, d.sessions, aiActivity);
      })
    );
    const stepX = plotW / Math.max(1, n);
    const barW = Math.max(4, Math.min(22, stepX * 0.56));

    const points = stats.dailySeries.map((d, idx) => {
      const cx = padL + stepX * idx + stepX / 2;
      const aiActivity = (d.aiSessions ?? 0) + (d.aiBacktests ?? 0);
      const barVal = actorScope === 'AI' ? (d.mcpCalls ?? 0) : d.uv;
      const barH = (barVal / maxVal) * plotH;
      const sesY = padT + plotH - (d.sessions / maxVal) * plotH;
      const aiY = padT + plotH - (aiActivity / maxVal) * plotH;
      return {
        ...d,
        aiActivity,
        cx,
        barX: cx - barW / 2,
        barY: padT + plotH - barH,
        barH: Math.max(barVal > 0 ? 2 : 0, barH),
        sesY,
        aiY,
      };
    });

    const sessionLinePath = points
      .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${p.cx.toFixed(1)} ${p.sesY.toFixed(1)}`)
      .join(' ');
    const aiLinePath = points
      .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${p.cx.toFixed(1)} ${p.aiY.toFixed(1)}`)
      .join(' ');

    return {
      width,
      height,
      padL,
      padR,
      padT,
      padB,
      plotW,
      plotH,
      maxVal,
      barW,
      points,
      sessionLinePath,
      aiLinePath,
    };
  }, [stats, actorScope]);

  const isUnlocked = Boolean(stats);

  if (!isUnlocked) {
    return (
      <div className="admin-shell admin-gate-shell">
        <div className="admin-gate-card">
          <div className="admin-gate-top">
            <div className="admin-brand-row">
              <BrandLogo size={26} showWordmark={false} />
              <div className="admin-brand-text">
                <strong>TRADER TRAINER</strong>
                <span>{tr('开发者私有统计看板', 'DEVELOPER ANALYTICS')}</span>
              </div>
            </div>
            <button type="button" className="admin-ghost-btn" onClick={toggleLang}>
              {lang === 'zh' ? 'EN' : '中文'}
            </button>
          </div>

          <form className="admin-gate-form" onSubmit={handleSubmitLogin}>
            <label className="admin-gate-label" htmlFor="admin-key-input">
              <Lock size={13} />
              <span>{tr('输入管理员密钥 (ADMIN_STATS_KEY)', 'Enter Admin Key (ADMIN_STATS_KEY)')}</span>
            </label>
            <input
              id="admin-key-input"
              type="password"
              autoFocus
              className="admin-key-input"
              placeholder={tr('在 Vercel 环境变量中配置的密码', 'Secret configured in Vercel Env Vars')}
              value={keyInput}
              onChange={(e) => setKeyInput(e.target.value)}
            />
            <label className="admin-remember-row">
              <input
                type="checkbox"
                checked={rememberKey}
                onChange={(e) => setRememberKey(e.target.checked)}
              />
              <span>{tr('在本机浏览器记住密钥（下次直达）', 'Remember key in this browser')}</span>
            </label>

            {errorCode && (
              <div className="admin-error-box">
                {errorCode === 'ADMIN_STATS_KEY_NOT_CONFIGURED'
                  ? tr(
                      '服务端尚未配置 ADMIN_STATS_KEY：请先到 Vercel 项目 Settings → Environment Variables 添加 ADMIN_STATS_KEY 并重新部署。',
                      'ADMIN_STATS_KEY is not configured on the server. Add it in Vercel Project Settings → Environment Variables and redeploy.'
                    )
                  : errorCode === 'UNAUTHORIZED'
                    ? tr('密钥不正确，请核对 Vercel 中的 ADMIN_STATS_KEY。', 'Invalid admin key. Please check ADMIN_STATS_KEY.')
                    : tr(`拉取统计失败：${errorCode}`, `Failed to load stats: ${errorCode}`)}
              </div>
            )}

            <button
              type="submit"
              className="admin-primary-btn"
              disabled={loading || !keyInput.trim()}
            >
              <ShieldCheck size={14} />
              <span>
                {loading
                  ? tr('正在验证并加载数据...', 'Verifying...')
                  : tr('解锁开发者看板', 'Unlock Dashboard')}
              </span>
            </button>
          </form>

          <a href={lang === 'en' ? '/en' : '/zh'} className="admin-back-link">
            <ArrowLeft size={13} />
            <span>{tr('返回 Trader Trainer 主页', 'Back to Trader Trainer')}</span>
          </a>
        </div>
      </div>
    );
  }

  const s = stats!.summary;
  const mcp = stats!.mcpAndCloud ?? {
    cloudUsersTotal: 0,
    cloudUsersNewWindow: 0,
    activeOAuthConnections: 0,
    oauthClients: [],
    activeApiKeys: 0,
    activeMcpUsers: 0,
    mcpToolCalls: 0,
    mcpAvgLatencyMs: 0,
    mcpToolBreakdown: [],
    mcpCategorySplit: { coach: 0, blind: 0, backtest: 0 },
    aiNewSessions: 0,
    aiFirstTradeSessions: 0,
    aiSettledSessions: 0,
    aiLeaderboardSubmits: 0,
    aiBacktestRuns: 0,
    aiTopStrategies: [],
    aiClientUsage: [],
    aiLeaderboardModels: [],
  };
  const totalLangUv = Math.max(1, stats!.languages.zh + stats!.languages.en);
  const totalDeviceUv = Math.max(1, stats!.devices.desktop + stats!.devices.mobile);
  const totalModes = Math.max(1, stats!.modes.random + stats!.modes.scenario);
  const totalCatCalls = Math.max(
    1,
    mcp.mcpCategorySplit.coach + mcp.mcpCategorySplit.blind + mcp.mcpCategorySplit.backtest
  );
  const hoveredDay = hoveredIdx !== null ? chartGeom?.points[hoveredIdx] ?? null : null;

  const activeTopScenarios =
    actorScope === 'AI'
      ? stats!.aiTopScenarios ?? []
      : actorScope === 'ALL'
        ? stats!.combinedTopScenarios ?? stats!.topScenarios
        : stats!.topScenarios;

  const funnelSteps =
    actorScope === 'AI'
      ? [
          {
            label: tr('MCP 活跃交易员 (Active AI Users)', 'Active MCP Users'),
            value: mcp.activeMcpUsers,
            base: Math.max(1, mcp.activeMcpUsers),
            sub: tr(
              `工具总调用 ${mcp.mcpToolCalls} 次 · 均耗 ${mcp.mcpAvgLatencyMs}ms`,
              `${mcp.mcpToolCalls} MCP tool calls · ${mcp.mcpAvgLatencyMs}ms avg`
            ),
          },
          {
            label: tr('AI 盲测开局 (AI Blind Sessions)', 'AI Blind Sessions'),
            value: mcp.aiNewSessions,
            base: Math.max(1, mcp.aiNewSessions),
            sub: tr(
              `另发起量化策略回测 ${mcp.aiBacktestRuns} 次`,
              `+${mcp.aiBacktestRuns} quant strategy backtests`
            ),
          },
          {
            label: tr('AI 首笔下单 (AI First Trade)', 'AI First Trade'),
            value: mcp.aiFirstTradeSessions,
            base: Math.max(1, mcp.aiNewSessions),
            sub: tr('AI 开局后实际下单率', 'Of AI blind sessions'),
          },
          {
            label: tr('AI 跑完并结算 (AI Settled)', 'AI Settled'),
            value: mcp.aiSettledSessions,
            base: Math.max(1, mcp.aiNewSessions),
            sub: tr('AI 盲测完局率', 'AI completion rate'),
          },
          {
            label: tr('提交至 AI 竞技榜 (AI Leaderboard)', 'AI Leaderboard Submits'),
            value: mcp.aiLeaderboardSubmits,
            base: Math.max(1, mcp.aiSettledSessions),
            sub: tr('AI 结算后上榜率', 'Of settled AI runs'),
          },
        ]
      : actorScope === 'ALL'
        ? [
            {
              label: tr('独立访问会话（人工网页 Visits）', 'Web Visits (Human)'),
              value: s.windowVisits,
              base: Math.max(1, s.windowVisits),
              sub: `${s.windowUv} UV · ${s.windowPv} PV · ${tr('另有', '+')} ${mcp.activeMcpUsers} ${tr('位 MCP 活跃用户', 'MCP users')}`,
            },
            {
              label: tr('开启新训练局（人工 + AI）', 'New Sessions (Human + AI)'),
              value: s.newSessions + mcp.aiNewSessions,
              base: Math.max(1, s.windowVisits),
              sub: tr(
                `人工 ${s.newSessions} · AI 盲测 ${mcp.aiNewSessions} · AI 回测 ${mcp.aiBacktestRuns}`,
                `Human ${s.newSessions} · AI Blind ${mcp.aiNewSessions} · AI Backtests ${mcp.aiBacktestRuns}`
              ),
            },
            {
              label: tr('完成首笔下单（人工 + AI）', 'First Trade (Human + AI)'),
              value: s.firstTradeSessions + mcp.aiFirstTradeSessions,
              base: Math.max(1, s.newSessions + mcp.aiNewSessions),
              sub: tr(
                `人工 ${s.firstTradeSessions} · AI ${mcp.aiFirstTradeSessions}`,
                `Human ${s.firstTradeSessions} · AI ${mcp.aiFirstTradeSessions}`
              ),
            },
            {
              label: tr('跑完并结算（人工 + AI）', 'Settled (Human + AI)'),
              value: s.settledSessions + mcp.aiSettledSessions,
              base: Math.max(1, s.newSessions + mcp.aiNewSessions),
              sub: tr(
                `人工 ${s.settledSessions} · AI ${mcp.aiSettledSessions}`,
                `Human ${s.settledSessions} · AI ${mcp.aiSettledSessions}`
              ),
            },
            {
              label: tr('上榜 / 导出 / 分享（含 AI 上榜）', 'Leaderboard / Export / Share'),
              value:
                s.leaderboardSubmits +
                mcp.aiLeaderboardSubmits +
                s.statementExports +
                s.shareClicks,
              base: Math.max(1, s.settledSessions + mcp.aiSettledSessions),
              sub: `${tr('人工榜', 'Human LB')} ${s.leaderboardSubmits} · ${tr('AI 榜', 'AI LB')} ${mcp.aiLeaderboardSubmits} · ${tr('导出', 'CSV')} ${s.statementExports} · ${tr('分享', 'Share')} ${s.shareClicks}`,
            },
            {
              label: tr('合作返佣点击 (Affiliate)', 'Partner Clicks (Affiliate)'),
              value: s.affiliateClicks ?? 0,
              base: Math.max(1, s.settledSessions),
              sub:
                Object.keys(s.affiliateByPartner ?? {}).length > 0
                  ? Object.entries(s.affiliateByPartner ?? {})
                      .map(([k, v]) => `${k.toUpperCase()} ${v}`)
                      .join(' · ')
                  : tr('Binance / OKX 实盘入口点击', 'Binance / OKX settlement links'),
            },
          ]
        : [
            {
              label: tr('独立访问会话 (Visits)', 'Visits'),
              value: s.windowVisits,
              base: Math.max(1, s.windowVisits),
              sub: `${s.windowUv} UV · ${s.windowPv} PV`,
            },
            {
              label: tr('开启新训练局（人工）', 'New Sessions (Human)'),
              value: s.newSessions,
              base: Math.max(1, s.windowVisits),
              sub:
                s.resumedSessions > 0
                  ? tr(`另恢复旧档 ${s.resumedSessions} 次`, `+${s.resumedSessions} resumed`)
                  : tr('不含读档恢复', 'Excludes archive resumes'),
            },
            {
              label: tr('完成首笔下单 (First Trade)', 'First Trade'),
              value: s.firstTradeSessions,
              base: Math.max(1, s.newSessions),
              sub: tr('开局后实际下单率', 'Of new sessions'),
            },
            {
              label: tr('跑完并结算 (Settled)', 'Settled'),
              value: s.settledSessions,
              base: Math.max(1, s.newSessions),
              sub: tr('开局完局率', 'Completion rate'),
            },
            {
              label: tr('上榜 / 导出交割单 / 分享', 'Leaderboard / Export / Share'),
              value: s.leaderboardSubmits + s.statementExports + s.shareClicks,
              base: Math.max(1, s.settledSessions),
              sub: `${tr('上榜', 'LB')} ${s.leaderboardSubmits} · ${tr('导出', 'CSV')} ${s.statementExports} · ${tr('分享', 'Share')} ${s.shareClicks}`,
            },
            {
              label: tr('合作返佣点击 (Affiliate)', 'Partner Clicks (Affiliate)'),
              value: s.affiliateClicks ?? 0,
              base: Math.max(1, s.settledSessions),
              sub:
                Object.keys(s.affiliateByPartner ?? {}).length > 0
                  ? Object.entries(s.affiliateByPartner ?? {})
                      .map(([k, v]) => `${k.toUpperCase()} ${v}`)
                      .join(' · ')
                  : tr('Binance / OKX 实盘入口点击', 'Binance / OKX settlement links'),
            },
          ];

  return (
    <div className="admin-shell">
      <header className="admin-topbar">
        <div className="admin-topbar-left">
          <a href={lang === 'en' ? '/en' : '/zh'} className="admin-brand-row">
            <BrandLogo size={24} showWordmark={false} />
            <div className="admin-brand-text">
              <strong>TRADER TRAINER</strong>
              <span>{tr('开发者私有统计看板', 'DEVELOPER ANALYTICS')}</span>
            </div>
          </a>
          <span className={`admin-storage-tag ${stats!.storage === 'postgres' ? 'pg' : 'mem'}`}>
            <Database size={11} />
            <span>{stats!.storage === 'postgres' ? 'Neon Postgres' : 'Memory'}</span>
          </span>
        </div>

        <div className="admin-topbar-controls">
          <div className="admin-pill-group" role="group" aria-label="Actor Scope">
            <button
              type="button"
              className={actorScope === 'ALL' ? 'active' : ''}
              onClick={() => setActorScope('ALL')}
            >
              {tr('全部 (人+AI)', 'All (Human+AI)')}
            </button>
            <button
              type="button"
              className={actorScope === 'HUMAN' ? 'active' : ''}
              onClick={() => setActorScope('HUMAN')}
            >
              {tr('仅人工', 'Human')}
            </button>
            <button
              type="button"
              className={actorScope === 'AI' ? 'active' : ''}
              onClick={() => setActorScope('AI')}
            >
              {tr('仅 AI (MCP)', 'AI (MCP)')}
            </button>
          </div>

          <div className="admin-pill-group" role="group" aria-label="Environment">
            <button
              type="button"
              className={env === 'prod' ? 'active' : ''}
              onClick={() => setEnv('prod')}
            >
              {tr('正式 Prod', 'Prod')}
            </button>
            <button
              type="button"
              className={env === 'preview' ? 'active' : ''}
              onClick={() => setEnv('preview')}
            >
              {tr('测试 Preview', 'Preview')}
            </button>
          </div>

          <div className="admin-pill-group" role="group" aria-label="Range">
            {DAY_RANGES.map((d) => (
              <button
                key={d}
                type="button"
                className={days === d ? 'active' : ''}
                onClick={() => setDays(d)}
              >
                {d}D
              </button>
            ))}
          </div>

          <button
            type="button"
            className="admin-ghost-btn"
            onClick={() => void loadStats(adminKey, days, env)}
            disabled={loading}
            title={tr('立即刷新数据', 'Refresh stats')}
          >
            <RefreshCw size={13} className={loading ? 'spin' : ''} />
            <span>{tr('刷新', 'Refresh')}</span>
          </button>

          <button type="button" className="admin-ghost-btn" onClick={toggleLang}>
            {lang === 'zh' ? 'EN' : '中文'}
          </button>

          <button
            type="button"
            className="admin-ghost-btn"
            onClick={handleSignOut}
            title={tr('退出并清除本机记住的密钥', 'Sign out & clear saved key')}
          >
            <LogOut size={13} />
          </button>
        </div>
      </header>

      <main className="admin-main">
        {/* KPI Row */}
        <section className="admin-kpi-grid">
          <div className="admin-kpi-card">
            <div className="admin-kpi-head">
              <span>{tr('今日访客 (Today UV)', 'Today UV')}</span>
              <Users size={14} />
            </div>
            <strong>{s.todayUv}</strong>
            <small>
              PV {s.todayPv} · {tr('开局', 'Sessions')} {s.todaySessions}
            </small>
          </div>

          <div className="admin-kpi-card">
            <div className="admin-kpi-head">
              <span>DAU / WAU / MAU</span>
              <Activity size={14} />
            </div>
            <strong>
              {s.dau} / {s.wau} / {s.mau}
            </strong>
            <small>
              {tr(`近 ${days} 天独立访客`, `${days}D unique browsers`)}: {s.windowUv}
            </small>
          </div>

          <div className="admin-kpi-card">
            <div className="admin-kpi-head">
              <span>{tr('平均活跃停留', 'Avg Active Dwell')}</span>
              <Clock size={14} />
            </div>
            <strong>{formatDwellDuration(s.avgDwellSec, lang)}</strong>
            <small>
              {tr('中位数', 'Median')}: {formatDwellDuration(s.medianDwellSec, lang)} ·{' '}
              {tr('今日', 'Today')}: {formatDwellDuration(s.todayAvgDwellSec, lang)}
            </small>
          </div>

          <div className="admin-kpi-card">
            <div className="admin-kpi-head">
              <span>{tr(`近 ${days} 天人工开局 / 结算`, `${days}D Human Sessions / Settled`)}</span>
              <TrendingUp size={14} />
            </div>
            <strong>
              {s.newSessions} / {s.settledSessions}
            </strong>
            <small>
              {tr('完局率', 'Completion')}: {pctRatio(s.settledSessions, s.newSessions)} ·{' '}
              {tr('每日挑战', 'Daily')}: {s.dailyChallengeStarts ?? 0}/{s.dailyChallengeSettled ?? 0} ·{' '}
              {tr('AI 盲测', '+AI')}: {mcp.aiNewSessions}
            </small>
          </div>

          <div className="admin-kpi-card">
            <div className="admin-kpi-head">
              <span>{tr('次日留存 (D1)', 'D1 Retention')}</span>
              <ShieldCheck size={14} />
            </div>
            <strong>{s.d1RetentionPct !== null ? `${s.d1RetentionPct}%` : '--'}</strong>
            <small>
              {tr(`成熟样本 ${s.d1CohortSize} 人`, `Matured cohort: ${s.d1CohortSize}`)}
            </small>
          </div>

          <div className="admin-kpi-card">
            <div className="admin-kpi-head">
              <span>{tr('7日复训留存 (D7+)', 'D7+ Retention')}</span>
              <ShieldCheck size={14} />
            </div>
            <strong>{s.d7RetentionPct !== null ? `${s.d7RetentionPct}%` : '--'}</strong>
            <small>
              {tr(`成熟样本 ${s.d7CohortSize} 人`, `Matured cohort: ${s.d7CohortSize}`)}
            </small>
          </div>
        </section>

        {/* AI (MCP) Ecosystem & Cloud Accounts Section */}
        <section className="admin-mcp-section">
          <div className="admin-mcp-head">
            <h2>
              <Bot size={15} />
              <span>{tr('AI (MCP) 生态与云端账户监控（与人工统计严格隔离）', 'AI (MCP) Ecosystem & Cloud Accounts (Isolated from Human Web KPIs)')}</span>
            </h2>
            <span className="admin-actor-badge">
              {tr(`近 ${days} 天 AI 活跃`, `${days}D AI Telemetry`)}
            </span>
          </div>

          <div className="admin-mcp-kpis">
            <div className="admin-mcp-kpi">
              <span>{tr('云端注册用户', 'Cloud Users')}</span>
              <strong>{mcp.cloudUsersTotal}</strong>
              <small>
                {tr(`近 ${days} 天新增 +${mcp.cloudUsersNewWindow}`, `+${mcp.cloudUsersNewWindow} in ${days}D`)}
              </small>
            </div>
            <div className="admin-mcp-kpi">
              <span>{tr('已授权 OAuth / API Key', 'OAuth Apps / API Keys')}</span>
              <strong>
                {mcp.activeOAuthConnections} / {mcp.activeApiKeys}
              </strong>
              <small>{tr('当前有效连接数', 'Active credentials')}</small>
            </div>
            <div className="admin-mcp-kpi">
              <span>{tr('MCP 活跃交易员', 'Active MCP Users')}</span>
              <strong>{mcp.activeMcpUsers}</strong>
              <small>{tr(`近 ${days} 天调用过 MCP`, `Used MCP in ${days}D`)}</small>
            </div>
            <div className="admin-mcp-kpi">
              <span>{tr('AI 盲测开局 / 结算', 'AI Blind Sessions / Settled')}</span>
              <strong>
                {mcp.aiNewSessions} / {mcp.aiSettledSessions}
              </strong>
              <small>
                {tr('下单率', 'Traded')} {pctRatio(mcp.aiFirstTradeSessions, mcp.aiNewSessions)} ·{' '}
                {tr('AI 上榜', 'AI LB')} {mcp.aiLeaderboardSubmits}
              </small>
            </div>
            <div className="admin-mcp-kpi">
              <span>{tr('AI 量化回测次数', 'AI Quant Backtests')}</span>
              <strong>{mcp.aiBacktestRuns}</strong>
              <small>
                {mcp.aiTopStrategies[0]
                  ? `${tr('最热', 'Top')}: ${mcp.aiTopStrategies[0].strategy}`
                  : tr('1m 多战役策略回测', '1m campaign backtests')}
              </small>
            </div>
            <div className="admin-mcp-kpi">
              <span>{tr('MCP 工具总调用', 'MCP Tool Calls')}</span>
              <strong>{mcp.mcpToolCalls}</strong>
              <small>
                {mcp.mcpAvgLatencyMs > 0
                  ? `${tr('平均耗时', 'Avg')} ${mcp.mcpAvgLatencyMs}ms`
                  : tr('11 个 MCP 工具合计', 'Across 11 MCP tools')}
              </small>
            </div>
          </div>

          <div className="admin-subgrid-two">
            <div className="admin-mini-card">
              <h3>
                <Cpu size={13} />
                <span>{tr('MCP 三大场景占比 & 热门工具', 'MCP Workflow Split & Top Tools')}</span>
              </h3>
              <div className="admin-cat-bar">
                <div
                  className="cat-coach"
                  style={{ width: `${(mcp.mcpCategorySplit.coach / totalCatCalls) * 100}%` }}
                />
                <div
                  className="cat-blind"
                  style={{ width: `${(mcp.mcpCategorySplit.blind / totalCatCalls) * 100}%` }}
                />
                <div
                  className="cat-backtest"
                  style={{ width: `${(mcp.mcpCategorySplit.backtest / totalCatCalls) * 100}%` }}
                />
              </div>
              <div className="admin-cat-legend">
                <span>
                  <i style={{ background: '#a78bfa' }} />
                  {tr('复盘教练', 'Coach')} {mcp.mcpCategorySplit.coach}
                </span>
                <span>
                  <i style={{ background: '#38bdf8' }} />
                  {tr('AI 盲测', 'Blind Trade')} {mcp.mcpCategorySplit.blind}
                </span>
                <span>
                  <i style={{ background: '#f59e0b' }} />
                  {tr('量化回测', 'Backtest')} {mcp.mcpCategorySplit.backtest}
                </span>
              </div>
              {mcp.mcpToolBreakdown.length === 0 ? (
                <div className="admin-empty">{tr('暂无 MCP 调用记录', 'No MCP tool calls yet')}</div>
              ) : (
                <div className="admin-kv-list">
                  {mcp.mcpToolBreakdown.slice(0, 6).map((item) => (
                    <div key={item.tool} className="admin-kv-row">
                      <span>
                        <em className={`admin-tool-tag ${item.category}`}>
                          {item.category === 'COACH'
                            ? tr('教练', 'COACH')
                            : item.category === 'BACKTEST'
                              ? tr('回测', 'QUANT')
                              : tr('盲测', 'BLIND')}
                        </em>
                        {item.tool}
                      </span>
                      <b>{item.calls}</b>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="admin-mini-card">
              <h3>
                <Bot size={13} />
                <span>{tr('AI 客户端来源 · 榜单模型 · 热门策略', 'AI Clients · Models · Strategies')}</span>
              </h3>
              {mcp.oauthClients.length === 0 &&
              mcp.aiClientUsage.length === 0 &&
              mcp.aiLeaderboardModels.length === 0 ? (
                <div className="admin-empty">
                  {tr('暂无 AI 客户端或模型数据', 'No connected AI clients or model stats yet')}
                </div>
              ) : (
                <div className="admin-kv-list">
                  {mcp.oauthClients.map((c) => (
                    <div key={`oauth-${c.clientName}`} className="admin-kv-row">
                      <span>OAuth · {c.clientName}</span>
                      <b>
                        {c.count} {tr('连接', 'conn')}
                      </b>
                    </div>
                  ))}
                  {mcp.aiClientUsage.slice(0, 4).map((u) => (
                    <div key={`src-${u.client}`} className="admin-kv-row">
                      <span>{u.client}</span>
                      <b>
                        {u.calls} {tr('次调用', 'calls')}
                      </b>
                    </div>
                  ))}
                  {mcp.aiLeaderboardModels.slice(0, 4).map((m) => (
                    <div key={`mod-${m.model}`} className="admin-kv-row">
                      <span>🤖 {m.model}</span>
                      <b>
                        {m.entries} {tr('条上榜', 'entries')}
                      </b>
                    </div>
                  ))}
                  {mcp.aiTopStrategies.slice(0, 3).map((st) => (
                    <div key={`strat-${st.strategy}`} className="admin-kv-row">
                      <span>{tr('策略', 'Strategy')} · {st.strategy}</span>
                      <b>
                        {st.runs} {tr('次', 'runs')}
                      </b>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </section>

        {/* Daily Trend Chart */}
        <section className="admin-panel">
          <div className="admin-panel-head">
            <div>
              <h2>{tr(`近 ${days} 天趋势（UTC 按日）`, `${days}-Day Trend (UTC)`)}</h2>
              <span className="admin-panel-sub">
                {hoveredDay
                  ? `${hoveredDay.day} · ${tr('人工 UV', 'Human UV')} ${hoveredDay.uv} · ${tr('人工开局', 'Human')} ${hoveredDay.sessions} · ${tr('AI 盲测', 'AI Blind')} ${hoveredDay.aiSessions ?? 0} · ${tr('AI 回测', 'AI Backtest')} ${hoveredDay.aiBacktests ?? 0} · MCP ${hoveredDay.mcpCalls ?? 0}`
                  : actorScope === 'AI'
                    ? tr(
                        '柱状 = 每日 MCP 工具调用量，青线 = 每日 AI 盲测开局 + 量化回测（悬停查看当日详情）',
                        'Bars = Daily MCP Calls, Cyan line = AI Blind Sessions + Backtests (hover for details)'
                      )
                    : actorScope === 'HUMAN'
                      ? tr(
                          '柱状 = 每日人工 UV，绿线 = 每日人工新开局（悬停查看当日详情）',
                          'Bars = Daily Human UV, Emerald line = Human New Sessions (hover for details)'
                        )
                      : tr(
                          '柱状 = 每日人工 UV，绿线 = 人工新开局，青线 = AI 盲测 + 量化回测（悬停查看当日详情）',
                          'Bars = Human UV, Emerald = Human Sessions, Cyan = AI Blind + Backtests (hover for details)'
                        )}
              </span>
            </div>
            <div className="admin-chart-legend">
              <span>
                <i className="dot-uv" /> {actorScope === 'AI' ? tr('MCP 调用', 'MCP Calls') : tr('人工 UV', 'Human UV')}
              </span>
              {actorScope !== 'AI' && (
                <span>
                  <i className="dot-ses" /> {tr('人工开局', 'Human Sessions')}
                </span>
              )}
              {actorScope !== 'HUMAN' && (
                <span>
                  <i className="dot-ai" /> {tr('AI 开局+回测', 'AI Runs')}
                </span>
              )}
            </div>
          </div>

          {chartGeom && (
            <div className="admin-chart-wrap">
              <svg
                viewBox={`0 0 ${chartGeom.width} ${chartGeom.height}`}
                className="admin-trend-svg"
                onMouseLeave={() => setHoveredIdx(null)}
              >
                {[0, 0.5, 1].map((frac) => {
                  const y = chartGeom.padT + chartGeom.plotH * (1 - frac);
                  const val = Math.round(chartGeom.maxVal * frac);
                  return (
                    <g key={frac}>
                      <line
                        x1={chartGeom.padL}
                        y1={y}
                        x2={chartGeom.width - chartGeom.padR}
                        y2={y}
                        stroke="#1c2128"
                        strokeDasharray={frac === 0 ? undefined : '3 3'}
                      />
                      <text
                        x={chartGeom.padL - 6}
                        y={y + 3.5}
                        textAnchor="end"
                        fill="#6b7485"
                        fontSize={10}
                        fontFamily="'JetBrains Mono', monospace"
                      >
                        {val}
                      </text>
                    </g>
                  );
                })}

                {chartGeom.points.map((p, idx) => {
                  const isHov = hoveredIdx === idx;
                  const showLabel =
                    chartGeom.points.length <= 14 ||
                    idx === 0 ||
                    idx === chartGeom.points.length - 1 ||
                    idx % Math.ceil(chartGeom.points.length / 8) === 0;
                  return (
                    <g key={p.day} onMouseEnter={() => setHoveredIdx(idx)}>
                      <rect
                        x={p.cx - chartGeom.plotW / chartGeom.points.length / 2}
                        y={chartGeom.padT}
                        width={chartGeom.plotW / chartGeom.points.length}
                        height={chartGeom.plotH}
                        fill={isHov ? 'rgba(255,255,255,0.035)' : 'transparent'}
                      />
                      <rect
                        x={p.barX}
                        y={p.barY}
                        width={chartGeom.barW}
                        height={p.barH}
                        rx={1.5}
                        fill={isHov ? '#f2f4f7' : 'rgba(242, 244, 247, 0.32)'}
                      />
                      {showLabel && (
                        <text
                          x={p.cx}
                          y={chartGeom.height - 8}
                          textAnchor="middle"
                          fill={isHov ? '#f2f4f7' : '#6b7485'}
                          fontSize={9.5}
                          fontFamily="'JetBrains Mono', monospace"
                        >
                          {p.day.slice(5)}
                        </text>
                      )}
                    </g>
                  );
                })}

                {actorScope !== 'AI' && (
                  <>
                    <path
                      d={chartGeom.sessionLinePath}
                      fill="none"
                      stroke="#00d084"
                      strokeWidth={2}
                    />
                    {chartGeom.points.map((p, idx) => (
                      <circle
                        key={`pt-${p.day}`}
                        cx={p.cx}
                        cy={p.sesY}
                        r={hoveredIdx === idx ? 4 : 2.3}
                        fill="#00d084"
                        stroke="#090a0c"
                        strokeWidth={1}
                        style={{ pointerEvents: 'none' }}
                      />
                    ))}
                  </>
                )}
                {actorScope !== 'HUMAN' && (
                  <>
                    <path
                      d={chartGeom.aiLinePath}
                      fill="none"
                      stroke="#38bdf8"
                      strokeWidth={2}
                      strokeDasharray={actorScope === 'ALL' ? '4 2' : undefined}
                    />
                    {chartGeom.points.map((p, idx) => (
                      <circle
                        key={`ai-pt-${p.day}`}
                        cx={p.cx}
                        cy={p.aiY}
                        r={hoveredIdx === idx ? 4 : 2.3}
                        fill="#38bdf8"
                        stroke="#090a0c"
                        strokeWidth={1}
                        style={{ pointerEvents: 'none' }}
                      />
                    ))}
                  </>
                )}
              </svg>
            </div>
          )}
        </section>

        {/* Funnel + Market Feed Health */}
        <section className="admin-two-col">
          <div className="admin-panel">
            <div className="admin-panel-head">
              <h2>
                {actorScope === 'AI'
                  ? tr('核心使用漏斗（仅 AI / MCP）', 'Core Usage Funnel (AI / MCP)')
                  : actorScope === 'HUMAN'
                    ? tr('核心使用漏斗（仅人工）', 'Core Usage Funnel (Human)')
                    : tr('核心使用漏斗（人 + AI）', 'Core Usage Funnel (Human + AI)')}
              </h2>
            </div>
            <div className="admin-funnel-list">
              {funnelSteps.map((step, i) => {
                const ratio = Math.min(100, (step.value / step.base) * 100);
                return (
                  <div key={step.label} className="admin-funnel-row">
                    <div className="admin-funnel-meta">
                      <span className="admin-funnel-name">{step.label}</span>
                      <span className="admin-funnel-val">
                        <b>{step.value}</b>
                        {i > 0 && <small>{pctRatio(step.value, step.base)}</small>}
                      </span>
                    </div>
                    <div className="admin-bar-track">
                      <div
                        className="admin-bar-fill"
                        style={{ width: `${step.value > 0 ? Math.max(2, ratio) : 0}%` }}
                      />
                    </div>
                    <span className="admin-funnel-sub">{step.sub}</span>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="admin-panel">
            <div className="admin-panel-head">
              <h2>{tr('五品种热度 & 行情源健康度', 'Market Popularity & Feed Health')}</h2>
            </div>
            <div className="admin-table-wrap">
              <table className="admin-table">
                <thead>
                  <tr>
                    <th>{tr('品种', 'Symbol')}</th>
                    {actorScope !== 'AI' && <th>{tr('人工开局', 'Human')}</th>}
                    {actorScope !== 'HUMAN' && <th>{tr('AI 盲测', 'AI Blind')}</th>}
                    {actorScope !== 'HUMAN' && <th>{tr('AI 回测', 'AI Quant')}</th>}
                    <th>{tr('下单', 'Traded')}</th>
                    <th>{tr('结算', 'Settled')}</th>
                    {actorScope !== 'AI' && <th>{tr('真实行情率', 'Real Feed %')}</th>}
                    {actorScope !== 'AI' && <th>{tr('平均耗时', 'Avg Load')}</th>}
                  </tr>
                </thead>
                <tbody>
                  {stats!.symbols.map((row) => {
                    const pctTone =
                      row.realLoadPct === null
                        ? ''
                        : row.realLoadPct >= 95
                          ? 'text-up'
                          : row.realLoadPct >= 70
                            ? 'text-warn'
                            : 'text-down';
                    const aiSes = row.aiSessions ?? 0;
                    const aiBt = row.aiBacktests ?? 0;
                    const tradedVal =
                      actorScope === 'AI'
                        ? (row.aiFirstTrades ?? 0)
                        : actorScope === 'HUMAN'
                          ? row.firstTrades
                          : row.firstTrades + (row.aiFirstTrades ?? 0);
                    const settledVal =
                      actorScope === 'AI'
                        ? (row.aiSettled ?? 0)
                        : actorScope === 'HUMAN'
                          ? row.settled
                          : row.settled + (row.aiSettled ?? 0);
                    return (
                      <tr key={row.symbol}>
                        <td>
                          <b>{row.symbol}</b>
                        </td>
                        {actorScope !== 'AI' && <td>{row.sessions}</td>}
                        {actorScope !== 'HUMAN' && <td className="admin-ai-cell">{aiSes}</td>}
                        {actorScope !== 'HUMAN' && <td className="admin-ai-cell">{aiBt}</td>}
                        <td>{tradedVal}</td>
                        <td>{settledVal}</td>
                        {actorScope !== 'AI' && (
                          <td className={pctTone}>
                            {row.realLoadPct !== null
                              ? `${row.realLoadPct}% (${row.realLoads}/${row.realLoads + row.fallbackLoads})`
                              : '--'}
                          </td>
                        )}
                        {actorScope !== 'AI' && (
                          <td>{row.avgLoadMs > 0 ? `${(row.avgLoadMs / 1000).toFixed(1)}s` : '--'}</td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </section>

        {/* Bottom 3-Column Audience Breakdown */}
        <section className="admin-three-col">
          <div className="admin-panel">
            <div className="admin-panel-head">
              <h2>
                <Globe size={13} /> {tr('流量来源 (Referrers)', 'Top Referrers')}
              </h2>
            </div>
            {stats!.referrers.length === 0 ? (
              <div className="admin-empty">{tr('暂无来源数据', 'No referrer data yet')}</div>
            ) : (
              <div className="admin-kv-list">
                {stats!.referrers.map((r) => (
                  <div key={r.host} className="admin-kv-row">
                    <span>{r.host === 'direct' ? tr('直接访问 (Direct)', 'Direct') : r.host}</span>
                    <b>
                      {r.uv} UV <small>({r.visits})</small>
                    </b>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="admin-panel">
            <div className="admin-panel-head">
              <h2>
                <Monitor size={13} /> {tr('语言 & 设备分布', 'Language & Device')}
              </h2>
            </div>
            <div className="admin-split-group">
              <div className="admin-split-label">
                <span>中文 {stats!.languages.zh}</span>
                <span>EN {stats!.languages.en}</span>
              </div>
              <div className="admin-split-bar">
                <div
                  style={{ width: `${(stats!.languages.zh / totalLangUv) * 100}%` }}
                  className="seg-primary"
                />
              </div>
            </div>

            <div className="admin-split-group">
              <div className="admin-split-label">
                <span>
                  {tr('桌面端', 'Desktop')} {stats!.devices.desktop}
                </span>
                <span>
                  {tr('移动端', 'Mobile')} {stats!.devices.mobile}
                </span>
              </div>
              <div className="admin-split-bar">
                <div
                  style={{ width: `${(stats!.devices.desktop / totalDeviceUv) * 100}%` }}
                  className="seg-accent"
                />
              </div>
            </div>

            <div className="admin-split-group">
              <div className="admin-split-label">
                <span>
                  {tr('全随机', 'Random')} {stats!.modes.random}
                </span>
                <span>
                  {tr('历史战役', 'Campaigns')} {stats!.modes.scenario}
                </span>
              </div>
              <div className="admin-split-bar">
                <div
                  style={{ width: `${(stats!.modes.random / totalModes) * 100}%` }}
                  className="seg-primary"
                />
              </div>
            </div>
          </div>

          <div className="admin-panel">
            <div className="admin-panel-head">
              <h2>
                {actorScope === 'AI'
                  ? tr('热门 AI 盲测战役 Top 8', 'Top AI Campaigns')
                  : actorScope === 'HUMAN'
                    ? tr('热门人工历史战役 Top 8', 'Top Human Campaigns')
                    : tr('热门历史战役 Top 8（人 + AI）', 'Top Campaigns (Human + AI)')}
              </h2>
            </div>
            {activeTopScenarios.length === 0 ? (
              <div className="admin-empty">{tr('暂无战役开局记录', 'No campaign sessions yet')}</div>
            ) : (
              <div className="admin-kv-list">
                {activeTopScenarios.map((sc) => {
                  const meta = scenarioTitleMap.get(sc.scenarioId);
                  const label = meta ? (lang === 'en' ? meta.en : meta.zh) : sc.scenarioId;
                  return (
                    <div key={sc.scenarioId} className="admin-kv-row">
                      <span className="admin-ellipsis" title={label}>
                        {label}
                      </span>
                      <b>{sc.sessions}</b>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </section>

        <footer className="admin-footer-note">
          {tr(
            '隐私原则：仅采集匿名随机浏览器 ID 与行为计数，不存储 IP、联系方式、持仓明细、盈亏金额或画线笔记。',
            'Privacy: Anonymous random browser ID & aggregate counters only — no IP addresses, PII, trade fills, PnL, or notes are ever stored.'
          )}
        </footer>
      </main>
    </div>
  );
};
