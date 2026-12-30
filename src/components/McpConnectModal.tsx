import React, { useEffect, useMemo, useState } from 'react';
import {
  Bot,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  ExternalLink,
  KeyRound,
  LogIn,
  Plus,
  ShieldCheck,
  Sparkles,
  Terminal,
  Trash2,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import {
  ApiKeyInfo,
  OAuthConnectionInfo,
  createApiKey,
  fetchApiKeys,
  fetchOAuthConnections,
  revokeApiKey,
  revokeOAuthConnection,
} from '../data/authService';
import { useI18n } from '../i18n/I18nContext';

interface McpConnectModalProps {
  onClose: () => void;
}

type OAuthGuideTab = 'CHATGPT' | 'CLAUDE' | 'OTHER';
type DevFormat = 'GENERIC' | 'CODEX' | 'CLAUDE';

export const McpConnectModal: React.FC<McpConnectModalProps> = ({ onClose }) => {
  const { tr } = useI18n();
  const { user, openAuthModal } = useAuth();
  const [connections, setConnections] = useState<OAuthConnectionInfo[]>([]);
  const [loadingConnections, setLoadingConnections] = useState<boolean>(false);
  const [keys, setKeys] = useState<ApiKeyInfo[]>([]);
  const [loadingKeys, setLoadingKeys] = useState<boolean>(false);
  const [labelInput, setLabelInput] = useState<string>('');
  const [creating, setCreating] = useState<boolean>(false);
  const [freshKey, setFreshKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [oauthGuideTab, setOauthGuideTab] = useState<OAuthGuideTab>('CHATGPT');
  const [advancedOpen, setAdvancedOpen] = useState<boolean>(false);
  const [devFormat, setDevFormat] = useState<DevFormat>('GENERIC');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const origin =
    typeof window !== 'undefined' ? window.location.origin : 'https://tradertrainer.app';
  const endpoint = `${origin}/api/mcp`;

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, []);

  useEffect(() => {
    if (!user) return;
    let active = true;
    setLoadingConnections(true);
    setLoadingKeys(true);
    void Promise.all([fetchOAuthConnections(), fetchApiKeys()]).then(([connList, keyList]) => {
      if (!active) return;
      setConnections(connList);
      setKeys(keyList);
      setLoadingConnections(false);
      setLoadingKeys(false);
    });
    return () => {
      active = false;
    };
  }, [user]);

  const copyText = (id: string, text: string) => {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      void navigator.clipboard.writeText(text);
    }
    setCopiedId(id);
    window.setTimeout(() => setCopiedId((cur) => (cur === id ? null : cur)), 1800);
  };

  const handleRevokeConnection = async (id: string) => {
    const ok = await revokeOAuthConnection(id);
    if (ok) {
      setConnections((prev) => prev.filter((c) => c.id !== id));
    }
  };

  const handleCreateKey = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setCreating(true);
    const res = await createApiKey(labelInput.trim() || 'AI Trading Agent');
    setCreating(false);
    if (!res.ok || !res.apiKey) {
      setError(res.error || tr('创建密钥失败，请重试', 'Failed to create API key'));
      return;
    }
    setFreshKey(res.apiKey);
    setLabelInput('');
    if (res.key) {
      setKeys((prev) => [res.key!, ...prev]);
    }
  };

  const handleRevokeKey = async (id: string) => {
    const ok = await revokeApiKey(id);
    if (ok) {
      setKeys((prev) => prev.filter((k) => k.id !== id));
    }
  };

  const tokenPlaceholder = freshKey || 'tt_live_YOUR_API_KEY';

  const zeroKeyPrompt = useMemo(
    () =>
      tr(
        `请帮我连接 Trader Trainer 的云端远程 MCP 服务（Streamable HTTP + OAuth）：\n- 服务名称：trader-trainer\n- 服务器地址：${endpoint}\n\n添加后请触发网页授权登录，我会在浏览器里点「同意授权」，连接完成后调用 list_scenarios 确认连通。`,
        `Please connect to the Trader Trainer remote cloud MCP server (Streamable HTTP + OAuth):\n- Server name: trader-trainer\n- URL: ${endpoint}\n\nAdd this remote MCP URL and trigger browser sign-in so I can approve access, then call list_scenarios to verify.`
      ),
    [endpoint, tr]
  );

  const devSnippet = useMemo(() => {
    if (devFormat === 'CODEX') {
      return `[mcp_servers.trader_trainer]\nurl = "${endpoint}"\nbearer_token_env_var = "TRADER_TRAINER_API_KEY"\n\n# Export in shell:\n# export TRADER_TRAINER_API_KEY="${tokenPlaceholder}"`;
    }
    if (devFormat === 'CLAUDE') {
      return `claude mcp add --transport http trader-trainer "${endpoint}" \\\n  --header "Authorization: Bearer ${tokenPlaceholder}"`;
    }
    return JSON.stringify(
      {
        mcpServers: {
          'trader-trainer': {
            url: endpoint,
            headers: {
              Authorization: `Bearer ${tokenPlaceholder}`,
            },
          },
        },
      },
      null,
      2
    );
  }, [devFormat, endpoint, tokenPlaceholder]);

  const devLocationHint = useMemo(() => {
    if (devFormat === 'CODEX') {
      return tr(
        '追加到 ~/.codex/config.toml 中，并在终端导出环境变量 TRADER_TRAINER_API_KEY（不进聊天记录）。',
        'Append to ~/.codex/config.toml and export TRADER_TRAINER_API_KEY in your shell.'
      );
    }
    if (devFormat === 'CLAUDE') {
      return tr(
        '在终端运行（或者直接运行 claude mcp add --transport http trader-trainer <URL> 走 OAuth 网页授权）。',
        'Run in your terminal (or omit --header to use OAuth 2.1 browser sign-in).'
      );
    }
    return tr(
      '在 Antigravity / Cursor / Windsurf 打开「MCP 设置 → 编辑 mcp.json」，将下方内容合并保存即可。',
      'Open MCP Settings → Edit mcp.json in Antigravity / Cursor / Windsurf and merge this block.'
    );
  }, [devFormat, tr]);

  const starterPrompts = [
    {
      id: 'daily',
      isDaily: true,
      tag: tr('⚡ 今日挑战', '⚡ Daily Challenge'),
      text: tr(
        '调用 Trader Trainer MCP 的 start_replay_session(dailyChallenge=true) 参加今天的「每日挑战」（系统自动锁定统一公平规则：双向持仓 + 波动滑点 + Base-100 盲测），严格按 1.5% 风险算仓并设好止盈止损，逐步推进 K 线零未来函数自主交易，完赛后结算并提交到今日挑战 AI 排行榜。',
        'Join today’s official Daily Challenge via Trader Trainer MCP using start_replay_session(dailyChallenge=true) under locked fair rules (Hedge + Volatility Slippage + Base-100 Blind Reveal). Step candles with zero lookahead, size each trade at 1.5% risk with SL/TP, then settle & submit to Today’s AI Leaderboard.'
      ),
    },
    {
      id: 'coach',
      isDaily: false,
      tag: tr('AI 复盘教练', 'AI Coach'),
      text: tr(
        '调用 Trader Trainer MCP 的 get_portfolio_analytics 和 list_my_sessions，拉取我最近 5 局复盘记录，结合每笔成交细节指出我最大的亏损习惯和改进方案。',
        'Use Trader Trainer MCP (get_portfolio_analytics & list_my_sessions) to audit my last 5 sessions and pinpoint my biggest trading leaks.'
      ),
    },
    {
      id: 'blind',
      isDaily: false,
      tag: tr('AI 盲测挑战', 'AI Blind Drill'),
      text: tr(
        '用 Trader Trainer MCP 开始一局 XAUUSD 黄金盲测（开启 blindReveal 和 Base-100 价格脱敏），严格按 1.5% 风险算仓并设好止盈止损，每推进 15m/1h 读取 K 线自主交易，结束后结算并提交到 AI 排行榜。',
        'Start a blind XAUUSD replay via Trader Trainer MCP (blindReveal + indexedPrice Base 100), trade with 1.5% risk sizing & SL/TP by stepping candles with zero lookahead, then settle & submit to the AI Leaderboard.'
      ),
    },
    {
      id: 'quant',
      isDaily: false,
      tag: tr('量化策略回测', 'Quant Backtest'),
      text: tr(
        '调用 Trader Trainer MCP 的 run_strategy_backtest，在黄金 XAUUSD 精选战役池上分别回测 ema_cross(9/21) 和 donchian_breakout(20)（15m 周期，1.5% 风险，2R 止盈），对比胜率、盈利因子和最大回撤，并把表现最好的一局存进我的云端存档。',
        'Run run_strategy_backtest via Trader Trainer MCP on XAUUSD campaigns comparing ema_cross (9/21) vs donchian_breakout (20) on 15m (1.5% risk, 2R TP), compare PF & drawdown, and save the best run to my cloud archives.'
      ),
    },
  ];

  const buildChatGptUrl = (text: string) => `https://chatgpt.com/?q=${encodeURIComponent(text)}`;
  const buildClaudeUrl = (text: string) => `https://claude.ai/new?q=${encodeURIComponent(text)}`;

  return (
    <div
      className="mcp-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={tr('云端 MCP 与 AI 量化接入', 'Cloud MCP & AI Trading Connect')}
      onClick={onClose}
    >
      <div className="mcp-modal" onClick={(e) => e.stopPropagation()}>
        <header className="mcp-header">
          <div className="mcp-title-block">
            <span className="mcp-eyebrow">
              <Bot size={12} />
              {tr('CLOUD MCP SERVER · OAUTH 2.1 网页授权接入', 'CLOUD MCP SERVER · OAUTH 2.1 + STREAMABLE HTTP')}
            </span>
            <h2>{tr('一键接入你的 AI（MCP 协议）', 'Connect Your AI via MCP')}</h2>
          </div>
          <button
            type="button"
            className="analytics-close-btn"
            onClick={onClose}
            aria-label={tr('关闭', 'Close')}
          >
            <X size={17} />
          </button>
        </header>

        <div className="mcp-body">
          {/* 3 Capabilities Strip */}
          <div className="mcp-caps-grid">
            <div className="mcp-cap-card">
              <strong>{tr('1. AI 交易复盘教练', '1. AI Trading Coach')}</strong>
              <p>
                {tr(
                  '读取你云端同步的历史战绩、成交明细与数据面板，由 AI 诊断追高/扛单问题。',
                  'Reads your cloud archives, trade logs & portfolio stats for deep AI coaching.'
                )}
              </p>
            </div>
            <div className="mcp-cap-card">
              <strong>{tr('2. AI 零未来函数盲测', '2. Zero-Lookahead AI Blind Trading')}</strong>
              <p>
                {tr(
                  'AI 逐步推演真实历史 K 线并下单风控，结算直存云端并上 AI 排行榜，支持网页回放观摩。',
                  'Agents step candles bar-by-bar with Base-100 & slippage, auto-saving watchable replays to the AI Leaderboard.'
                )}
              </p>
            </div>
            <div className="mcp-cap-card">
              <strong>{tr('3. 极速量化策略回测', '3. Instant 1m Quant Backtest')}</strong>
              <p>
                {tr(
                  '单次调用在多场精选战役上跑完 1m 级真实撮合回测，直接输出盈利因子与最大回撤。',
                  'Run parameterized EMA / Donchian / RSI / Bollinger / MACD strategies across campaigns in one call.'
                )}
              </p>
            </div>
          </div>

          {/* Primary Method: OAuth 2.1 Flow */}
          <section className="mcp-section mcp-section-featured">
            <div className="mcp-section-head">
              <h3>
                <ShieldCheck size={14} />
                <span>{tr('推荐接入 · 网页授权登录', 'Recommended · Browser Sign-In (OAuth)')}</span>
              </h3>
              <div className="mcp-tab-group" role="tablist">
                <button
                  type="button"
                  className={oauthGuideTab === 'CHATGPT' ? 'active' : ''}
                  onClick={() => setOauthGuideTab('CHATGPT')}
                >
                  ChatGPT
                </button>
                <button
                  type="button"
                  className={oauthGuideTab === 'CLAUDE' ? 'active' : ''}
                  onClick={() => setOauthGuideTab('CLAUDE')}
                >
                  Claude
                </button>
                <button
                  type="button"
                  className={oauthGuideTab === 'OTHER' ? 'active' : ''}
                  onClick={() => setOauthGuideTab('OTHER')}
                >
                  {tr('其他', 'Other')}
                </button>
              </div>
            </div>

            <div className="mcp-endpoint-bar">
              <span className="mcp-endpoint-label">
                <Terminal size={12} /> MCP URL
              </span>
              <code className="mcp-endpoint-url">{endpoint}</code>
              <button
                type="button"
                className="mcp-copy-mini is-accent"
                onClick={() => copyText('endpoint', endpoint)}
              >
                {copiedId === 'endpoint' ? <Check size={12} /> : <Copy size={12} />}
                <span>{copiedId === 'endpoint' ? tr('已复制网址', 'Copied URL') : tr('复制网址', 'Copy URL')}</span>
              </button>
            </div>

            {oauthGuideTab === 'CHATGPT' && (
              <ol className="mcp-steps-list">
                <li>
                  {tr(
                    '打开 ChatGPT，在左侧边栏直接点击「插件」，再点右上角「添加 ▾ → 添加自定义 MCP 服务器」。',
                    'Open ChatGPT, click "Plugins" in the left sidebar, then click "Add ▾ → Add custom MCP server" in the top right.'
                  )}
                </li>
                <li>
                  {tr(
                    '按表单填写：名称填 Trader Trainer（图标和说明可留空），连接选择「服务器网址」并粘贴上方网址，认证方式保持默认的 OAuth（高级 OAuth 设置无需修改）。',
                    'Fill out the form: enter "Trader Trainer" as Name (Icon & Description are optional), keep Connection on "Server URL" and paste the URL above, and keep Authentication on OAuth (no need to touch Advanced OAuth settings).'
                  )}
                </li>
                <li>
                  {tr(
                    '勾选「我已了解并希望继续」，点击「创建为插件」后会弹出 Trader Trainer 授权页，登录并点「同意授权并连接」即可。',
                    'Check "I understand and want to continue", click "Create as a plugin", then sign in and click "Approve & Connect" on the Trader Trainer page.'
                  )}
                </li>
              </ol>
            )}

            {oauthGuideTab === 'CLAUDE' && (
              <ol className="mcp-steps-list">
                <li>
                  {tr(
                    '打开 Claude（网页版或桌面端），进入「设置 → 连接器」（或在侧边栏「自定义 → 连接器」）。',
                    'Open Claude (web or desktop) and go to Settings → Connectors (or Customize → Connectors).'
                  )}
                </li>
                <li>
                  {tr(
                    '点击「添加自定义连接器」，输入名称（如 Trader Trainer）并粘贴上方网址。',
                    'Click "+ Add custom connector", enter a name (e.g. Trader Trainer), and paste the URL above.'
                  )}
                </li>
                <li>
                  {tr(
                    '点击连接后会自动打开 Trader Trainer 授权页，登录并点击「同意授权并连接」即可完成。',
                    'Click Connect to open the Trader Trainer authorization page, sign in, and click "Approve & Connect".'
                  )}
                </li>
              </ol>
            )}

            {oauthGuideTab === 'OTHER' && (
              <>
                <p className="mcp-setup-guide">
                  {tr(
                    '支持任意兼容远程 MCP（Streamable HTTP + OAuth）的 AI 客户端。复制上方网址添加到你的客户端，或直接把下面这段话发给支持自动配置的 AI 即可。',
                    'Works with any AI app supporting remote MCP (Streamable HTTP + OAuth). Add the URL above in your app settings, or send this message to an AI agent that can configure MCP automatically.'
                  )}
                </p>
                <div className="mcp-auto-prompt-card">
                  <pre className="mcp-auto-prompt-text">{zeroKeyPrompt}</pre>
                  <div className="mcp-auto-prompt-actions">
                    <span className="mcp-auto-prompt-tip">
                      <Sparkles size={12} />
                      <span>
                        {tr(
                          'OAuth 2.1 网页授权 · 随时可在下方一键撤销',
                          'OAuth 2.1 browser sign-in · Revoke anytime below'
                        )}
                      </span>
                    </span>
                    <button
                      type="button"
                      className="mcp-primary-copy-btn"
                      onClick={() => copyText('zeroKeyPrompt', zeroKeyPrompt)}
                    >
                      {copiedId === 'zeroKeyPrompt' ? <Check size={13} /> : <Copy size={13} />}
                      <span>
                        {copiedId === 'zeroKeyPrompt'
                          ? tr('已复制，直接发给 AI 即可', 'Copied — Paste to Your AI')
                          : tr('一键复制发给 AI', 'Copy Prompt for AI')}
                      </span>
                    </button>
                  </div>
                </div>
              </>
            )}

            {/* Authorized OAuth Connections */}
            {user && (
              <div className="mcp-connected-apps">
                <div className="mcp-connected-head">
                  <span>{tr('已通过 OAuth 授权的 AI 客户端', 'Authorized AI Clients (OAuth)')}</span>
                  <span className="mcp-section-sub">
                    {loadingConnections
                      ? tr('加载中...', 'Loading...')
                      : tr(`${connections.length} 个已连接`, `${connections.length} connected`)}
                  </span>
                </div>
                {connections.length > 0 && (
                  <div className="mcp-keys-list">
                    {connections.map((c) => (
                      <div key={c.id} className="mcp-key-row">
                        <div className="mcp-key-meta">
                          <strong>{c.clientName}</strong>
                          <code>OAuth 2.1</code>
                          <span>
                            {c.lastUsedAt
                              ? tr(
                                  `最近活跃 ${new Date(c.lastUsedAt).toLocaleDateString()}`,
                                  `Active ${new Date(c.lastUsedAt).toLocaleDateString()}`
                                )
                              : tr(
                                  `授权于 ${new Date(c.createdAt).toLocaleDateString()}`,
                                  `Connected ${new Date(c.createdAt).toLocaleDateString()}`
                                )}
                          </span>
                        </div>
                        <button
                          type="button"
                          className="mcp-revoke-btn"
                          onClick={() => void handleRevokeConnection(c.id)}
                          title={tr('撤销此 AI 客户端授权', 'Revoke OAuth access')}
                        >
                          <Trash2 size={12} />
                          <span>{tr('撤销授权', 'Revoke')}</span>
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </section>

          {/* Ready-to-Use Prompts */}
          <section className="mcp-section">
            <div className="mcp-section-head">
              <h3>{tr('接好后一键开聊（直接填入对话框）', 'Start Immediately (1-Click Launch)')}</h3>
              <span className="mcp-section-sub">
                {tr(
                  '点击直接打开并预填指令（已同步复制；若输入框留有旧草稿，清空直接粘贴即可）',
                  'Opens your AI with the prompt pre-filled (also copied — clear & paste if an old draft is in the box)'
                )}
              </span>
            </div>
            <div className="mcp-prompts-list">
              {starterPrompts.map((p) => (
                <div key={p.id} className={`mcp-prompt-card${p.isDaily ? ' is-daily' : ''}`}>
                  <div className="mcp-prompt-top">
                    <span className={`mcp-prompt-tag${p.isDaily ? ' is-daily' : ''}`}>{p.tag}</span>
                    <p>{p.text}</p>
                  </div>
                  <div className="mcp-prompt-actions">
                    <a
                      className={`mcp-launch-btn${oauthGuideTab === 'CHATGPT' ? ' is-primary' : ''}`}
                      href={buildChatGptUrl(p.text)}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => copyText(`${p.id}:chatgpt`, p.text)}
                    >
                      {copiedId === `${p.id}:chatgpt` ? (
                        <>
                          <Check size={11} />
                          <span>{tr('已打开并复制', 'Opened & Copied')}</span>
                        </>
                      ) : (
                        <>
                          <span>{tr('在 ChatGPT 中打开', 'Open in ChatGPT')}</span>
                          <ExternalLink size={11} />
                        </>
                      )}
                    </a>
                    <a
                      className={`mcp-launch-btn${oauthGuideTab === 'CLAUDE' ? ' is-primary' : ''}`}
                      href={buildClaudeUrl(p.text)}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => copyText(`${p.id}:claude`, p.text)}
                    >
                      {copiedId === `${p.id}:claude` ? (
                        <>
                          <Check size={11} />
                          <span>{tr('已打开并复制', 'Opened & Copied')}</span>
                        </>
                      ) : (
                        <>
                          <span>{tr('在 Claude 中打开', 'Open in Claude')}</span>
                          <ExternalLink size={11} />
                        </>
                      )}
                    </a>
                    <button
                      type="button"
                      className={`mcp-launch-btn${oauthGuideTab === 'OTHER' ? ' is-primary' : ''}`}
                      onClick={() => copyText(p.id, p.text)}
                    >
                      {copiedId === p.id ? <Check size={11} /> : <Copy size={11} />}
                      <span>{copiedId === p.id ? tr('已复制', 'Copied') : tr('复制', 'Copy')}</span>
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* Collapsible Advanced Fallback: Personal API Key for Scripts / Legacy Clients */}
          <section className="mcp-section mcp-advanced-section">
            <button
              type="button"
              className="mcp-advanced-toggle"
              onClick={() => setAdvancedOpen((v) => !v)}
              aria-expanded={advancedOpen}
            >
              <span className="mcp-advanced-toggle-left">
                {advancedOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                <KeyRound size={13} />
                <span>
                  {tr(
                    '高级接入 · 个人 API Key 与手动配置文件（给脚本或不支持 OAuth 的旧客户端）',
                    'Advanced · Personal API Keys & Manual Config (Scripts / Legacy Clients)'
                  )}
                </span>
              </span>
              <span className="mcp-section-sub">
                {advancedOpen ? tr('收起', 'Hide') : tr('展开', 'Expand')}
              </span>
            </button>

            {advancedOpen && (
              <div className="mcp-advanced-body">
                {!user ? (
                  <div className="mcp-guest-gate">
                    <p>
                      {tr(
                        '请先登录云端账户，即可生成个人 Bearer API Key（支持最多 5 把活跃密钥，随时吊销）。',
                        'Sign in to your cloud account to create personal Bearer API keys (up to 5 active keys, revocable anytime).'
                      )}
                    </p>
                    <button
                      type="button"
                      className="swiss-auth-btn"
                      onClick={() => {
                        onClose();
                        openAuthModal();
                      }}
                    >
                      <LogIn size={13} />
                      <span>{tr('立即登录生成密钥', 'Sign In to Create Key')}</span>
                    </button>
                  </div>
                ) : (
                  <>
                    <form className="mcp-key-form" onSubmit={handleCreateKey}>
                      <input
                        type="text"
                        maxLength={32}
                        value={labelInput}
                        onChange={(e) => setLabelInput(e.target.value)}
                        placeholder={tr(
                          '密钥备注（如 Python 回测脚本 / Codex CLI）',
                          'Key label (e.g. Python Quant Script, Codex CLI)'
                        )}
                        disabled={creating}
                      />
                      <button type="submit" disabled={creating}>
                        <Plus size={13} />
                        <span>{creating ? tr('生成中...', 'Creating...') : tr('生成新密钥', 'Create Key')}</span>
                      </button>
                    </form>

                    {error && <div className="auth-error-msg">{error}</div>}

                    {freshKey && (
                      <div className="mcp-fresh-key-box">
                        <div className="mcp-fresh-key-head">
                          <span>
                            {tr(
                              '新密钥已生成（仅展示这一次，请存入本地环境变量或配置文件，切勿公开截图）：',
                              'New key created (shown once — save to your local env/config and never share publicly):'
                            )}
                          </span>
                          <button
                            type="button"
                            className="mcp-copy-mini is-accent"
                            onClick={() => copyText('freshKey', freshKey)}
                          >
                            {copiedId === 'freshKey' ? <Check size={12} /> : <Copy size={12} />}
                            <span>{copiedId === 'freshKey' ? tr('已复制', 'Copied') : tr('复制密钥', 'Copy Key')}</span>
                          </button>
                        </div>
                        <code className="mcp-fresh-key-val">{freshKey}</code>
                      </div>
                    )}

                    {loadingKeys ? (
                      <div className="mcp-keys-empty">{tr('正在加载密钥列表...', 'Loading keys...')}</div>
                    ) : keys.length > 0 ? (
                      <div className="mcp-keys-list">
                        {keys.map((k) => (
                          <div key={k.id} className="mcp-key-row">
                            <div className="mcp-key-meta">
                              <strong>{k.label}</strong>
                              <code>{k.keyPrefix}</code>
                              <span>
                                {k.lastUsedAt
                                  ? tr(
                                      `最近调用 ${new Date(k.lastUsedAt).toLocaleDateString()}`,
                                      `Used ${new Date(k.lastUsedAt).toLocaleDateString()}`
                                    )
                                  : tr('尚未使用', 'Unused')}
                              </span>
                            </div>
                            <button
                              type="button"
                              className="mcp-revoke-btn"
                              onClick={() => void handleRevokeKey(k.id)}
                              title={tr('吊销此密钥', 'Revoke API key')}
                            >
                              <Trash2 size={12} />
                              <span>{tr('吊销', 'Revoke')}</span>
                            </button>
                          </div>
                        ))}
                      </div>
                    ) : null}
                  </>
                )}

                <div className="mcp-dev-subbar">
                  <div className="mcp-sub-pills">
                    <button
                      type="button"
                      className={devFormat === 'GENERIC' ? 'active' : ''}
                      onClick={() => setDevFormat('GENERIC')}
                    >
                      Antigravity / Cursor (JSON)
                    </button>
                    <button
                      type="button"
                      className={devFormat === 'CODEX' ? 'active' : ''}
                      onClick={() => setDevFormat('CODEX')}
                    >
                      Codex (TOML)
                    </button>
                    <button
                      type="button"
                      className={devFormat === 'CLAUDE' ? 'active' : ''}
                      onClick={() => setDevFormat('CLAUDE')}
                    >
                      Claude Code (CLI)
                    </button>
                  </div>
                </div>
                <p className="mcp-setup-guide">{devLocationHint}</p>
                <div className="mcp-code-wrap">
                  <pre>{devSnippet}</pre>
                  <button
                    type="button"
                    className="mcp-copy-abs"
                    onClick={() => copyText('snippet', devSnippet)}
                  >
                    {copiedId === 'snippet' ? <Check size={12} /> : <Copy size={12} />}
                    <span>{copiedId === 'snippet' ? tr('已复制', 'Copied') : tr('复制配置', 'Copy')}</span>
                  </button>
                </div>
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
};
