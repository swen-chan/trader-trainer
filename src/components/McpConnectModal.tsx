import React, { useEffect, useMemo, useState } from 'react';
import {
  Bot,
  Check,
  Copy,
  KeyRound,
  LogIn,
  Plus,
  Terminal,
  Trash2,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { ApiKeyInfo, createApiKey, fetchApiKeys, revokeApiKey } from '../data/authService';
import { useI18n } from '../i18n/I18nContext';

interface McpConnectModalProps {
  onClose: () => void;
}

type ClientTab = 'GENERIC' | 'CODEX' | 'CLAUDE';

export const McpConnectModal: React.FC<McpConnectModalProps> = ({ onClose }) => {
  const { tr } = useI18n();
  const { user, openAuthModal } = useAuth();
  const [keys, setKeys] = useState<ApiKeyInfo[]>([]);
  const [loadingKeys, setLoadingKeys] = useState<boolean>(false);
  const [labelInput, setLabelInput] = useState<string>('');
  const [creating, setCreating] = useState<boolean>(false);
  const [freshKey, setFreshKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [clientTab, setClientTab] = useState<ClientTab>('GENERIC');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const origin =
    typeof window !== 'undefined' ? window.location.origin : 'https://tradertrainer.app';
  const endpoint = `${origin}/api/mcp`;

  useEffect(() => {
    if (!user) return;
    let active = true;
    setLoadingKeys(true);
    void fetchApiKeys().then((list) => {
      if (!active) return;
      setKeys(list);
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

  const handleRevoke = async (id: string) => {
    const ok = await revokeApiKey(id);
    if (ok) {
      setKeys((prev) => prev.filter((k) => k.id !== id));
    }
  };

  const tokenPlaceholder = freshKey || 'tt_live_YOUR_API_KEY';

  const configSnippet = useMemo(() => {
    if (clientTab === 'CODEX') {
      return `[mcp_servers.trader_trainer]\nurl = "${endpoint}"\nbearer_token_env_var = "TRADER_TRAINER_API_KEY"\n\n# Export in shell:\n# export TRADER_TRAINER_API_KEY="${tokenPlaceholder}"`;
    }
    if (clientTab === 'CLAUDE') {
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
  }, [clientTab, endpoint, tokenPlaceholder]);

  const starterPrompts = [
    {
      id: 'coach',
      tag: tr('AI 复盘教练', 'AI Coach'),
      text: tr(
        '调用 Trader Trainer MCP 的 get_portfolio_analytics 和 list_my_sessions，拉取我最近 5 局复盘记录，结合每笔成交细节指出我最大的亏损习惯和改进方案。',
        'Use Trader Trainer MCP (get_portfolio_analytics & list_my_sessions) to audit my last 5 sessions and pinpoint my biggest trading leaks.'
      ),
    },
    {
      id: 'blind',
      tag: tr('AI 盲测挑战', 'AI Blind Drill'),
      text: tr(
        '用 Trader Trainer MCP 开始一局 XAUUSD 黄金盲测（开启 blindReveal 和 Base-100 价格脱敏），严格按 1.5% 风险算仓并设好止盈止损，每推进 15m/1h 读取 K 线自主交易，结束后结算并提交到 AI 排行榜。',
        'Start a blind XAUUSD replay via Trader Trainer MCP (blindReveal + indexedPrice Base 100), trade with 1.5% risk sizing & SL/TP by stepping candles with zero lookahead, then settle & submit to the AI Leaderboard.'
      ),
    },
    {
      id: 'quant',
      tag: tr('量化策略回测', 'Quant Backtest'),
      text: tr(
        '调用 Trader Trainer MCP 的 run_strategy_backtest，在黄金 XAUUSD 精选战役池上分别回测 ema_cross(9/21) 和 donchian_breakout(20)（15m 周期，1.5% 风险，2R 止盈），对比胜率、盈利因子和最大回撤，并把表现最好的一局存进我的云端存档。',
        'Run run_strategy_backtest via Trader Trainer MCP on XAUUSD campaigns comparing ema_cross (9/21) vs donchian_breakout (20) on 15m (1.5% risk, 2R TP), compare PF & drawdown, and save the best run to my cloud archives.'
      ),
    },
  ];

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
              {tr('CLOUD MCP SERVER / AI 盲测 · 复盘教练 · 量化回测', 'CLOUD MCP SERVER · STREAMABLE HTTP')}
            </span>
            <h2>{tr('接入 AI Agent（MCP 协议）', 'Connect Your AI Agent via MCP')}</h2>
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
          <div className="mcp-endpoint-bar">
            <span className="mcp-endpoint-label">
              <Terminal size={12} /> MCP Endpoint
            </span>
            <code className="mcp-endpoint-url">{endpoint}</code>
            <button
              type="button"
              className="mcp-copy-mini"
              onClick={() => copyText('endpoint', endpoint)}
            >
              {copiedId === 'endpoint' ? <Check size={12} /> : <Copy size={12} />}
              <span>{copiedId === 'endpoint' ? tr('已复制', 'Copied') : tr('复制', 'Copy')}</span>
            </button>
          </div>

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

          {/* API Key Management */}
          <section className="mcp-section">
            <div className="mcp-section-head">
              <h3>
                <KeyRound size={13} />
                <span>{tr('个人 MCP 访问密钥 (API Key)', 'Personal MCP API Keys')}</span>
              </h3>
              <span className="mcp-section-sub">
                {tr('最多保留 5 把活跃密钥，随时可吊销', 'Up to 5 active keys · Revoke anytime')}
              </span>
            </div>

            {!user ? (
              <div className="mcp-guest-gate">
                <p>
                  {tr(
                    '请先登录云端账户，即可免费生成你的个人 MCP API Key，让 Antigravity / Gemini / Codex / Claude / Cursor 直接连接你的交易员账户。',
                    'Sign in to your cloud account to generate a personal MCP API Key for Antigravity, Gemini, Codex, Claude, or Cursor.'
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
                  <span>{tr('立即登录生成密钥', 'Sign In to Generate Key')}</span>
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
                      '密钥备注（如 Antigravity / Codex / 我的量化脚本）',
                      'Key label (e.g. Antigravity, Codex, Quant Bot)'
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
                          '新密钥已生成（仅展示这一次，请立即复制保存）：',
                          'New key created (shown once — copy it now):'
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
                ) : keys.length === 0 ? (
                  <div className="mcp-keys-empty">
                    {tr('暂无活跃密钥，点击上方「生成新密钥」即可开始接入。', 'No active API keys yet. Create one above to connect.')}
                  </div>
                ) : (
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
                          onClick={() => void handleRevoke(k.id)}
                          title={tr('吊销此密钥', 'Revoke API key')}
                        >
                          <Trash2 size={12} />
                          <span>{tr('吊销', 'Revoke')}</span>
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}
          </section>

          {/* Client Setup Snippets */}
          <section className="mcp-section">
            <div className="mcp-section-head">
              <h3>{tr('客户端一键配置', 'Quick Client Setup')}</h3>
              <div className="mcp-tab-group" role="tablist">
                <button
                  type="button"
                  className={clientTab === 'GENERIC' ? 'active' : ''}
                  onClick={() => setClientTab('GENERIC')}
                >
                  Antigravity / Cursor / JSON
                </button>
                <button
                  type="button"
                  className={clientTab === 'CODEX' ? 'active' : ''}
                  onClick={() => setClientTab('CODEX')}
                >
                  Codex (TOML)
                </button>
                <button
                  type="button"
                  className={clientTab === 'CLAUDE' ? 'active' : ''}
                  onClick={() => setClientTab('CLAUDE')}
                >
                  Claude Code CLI
                </button>
              </div>
            </div>
            <div className="mcp-code-wrap">
              <pre>{configSnippet}</pre>
              <button
                type="button"
                className="mcp-copy-abs"
                onClick={() => copyText('snippet', configSnippet)}
              >
                {copiedId === 'snippet' ? <Check size={12} /> : <Copy size={12} />}
                <span>{copiedId === 'snippet' ? tr('已复制', 'Copied') : tr('复制配置', 'Copy')}</span>
              </button>
            </div>
          </section>

          {/* Starter Prompts */}
          <section className="mcp-section">
            <div className="mcp-section-head">
              <h3>{tr('开箱即用提示词模板', 'Ready-to-Use Prompts')}</h3>
              <span className="mcp-section-sub">
                {tr('接好 MCP 后直接发给你的 AI', 'Paste directly into your AI agent')}
              </span>
            </div>
            <div className="mcp-prompts-list">
              {starterPrompts.map((p) => (
                <div key={p.id} className="mcp-prompt-row">
                  <span className="mcp-prompt-tag">{p.tag}</span>
                  <p>{p.text}</p>
                  <button
                    type="button"
                    className="mcp-copy-mini"
                    onClick={() => copyText(p.id, p.text)}
                  >
                    {copiedId === p.id ? <Check size={12} /> : <Copy size={12} />}
                  </button>
                </div>
              ))}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
};
