import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  LogIn,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { fetchOAuthClientInfo, submitOAuthDecision } from '../data/authService';
import { useI18n } from '../i18n/I18nContext';
import { navigateAppPath } from './LegalLayout';

export const OAuthConsentPage: React.FC = () => {
  const { lang, setLang, tr } = useI18n();
  const { user, loading: authLoading, openAuthModal } = useAuth();

  const query = useMemo(() => {
    if (typeof window === 'undefined') return new URLSearchParams();
    return new URLSearchParams(window.location.search);
  }, []);

  const clientId = query.get('client_id') || '';
  const redirectUri = query.get('redirect_uri') || '';
  const state = query.get('state') || '';
  const scope = query.get('scope') || 'mcp:read mcp:trade mcp:backtest';
  const codeChallenge = query.get('code_challenge') || '';
  const codeChallengeMethod = query.get('code_challenge_method') || 'S256';
  const resource = query.get('resource') || '';

  const [checking, setChecking] = useState<boolean>(true);
  const [clientValid, setClientValid] = useState<boolean>(false);
  const [clientName, setClientName] = useState<string>('AI MCP Client');
  const [redirectHost, setRedirectHost] = useState<string>('');
  const [clientError, setClientError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => {
    const prevTitle = document.title;
    document.title = tr('授权 AI 客户端连接 — Trader Trainer', 'Authorize AI Client — Trader Trainer');
    return () => {
      document.title = prevTitle;
    };
  }, [tr]);

  useEffect(() => {
    let active = true;
    if (!clientId || !redirectUri || !codeChallenge) {
      setChecking(false);
      setClientValid(false);
      setClientError(
        tr('授权链接参数不完整或已失效，请从你的 AI 客户端重新发起连接。', 'Incomplete or invalid OAuth parameters. Please restart the connection from your AI app.')
      );
      return;
    }
    setChecking(true);
    void fetchOAuthClientInfo(clientId, redirectUri).then((res) => {
      if (!active) return;
      setChecking(false);
      if (!res.valid) {
        setClientValid(false);
        setClientError(
          res.error || tr('未识别的客户端授权请求。', 'Unrecognized OAuth client request.')
        );
        return;
      }
      setClientValid(true);
      setClientName(res.clientName || 'AI MCP Client');
      setRedirectHost(res.redirectHost || '');
    });
    return () => {
      active = false;
    };
  }, [clientId, redirectUri, codeChallenge, tr]);

  const handleDecision = async (approve: boolean) => {
    setActionError(null);
    setSubmitting(true);
    const res = await submitOAuthDecision({
      approve,
      clientId,
      redirectUri,
      state,
      scope,
      codeChallenge,
      codeChallengeMethod,
      resource,
    });
    if (!res.ok || !res.redirectUrl) {
      setSubmitting(false);
      setActionError(res.error || tr('授权提交失败，请重试', 'Authorization failed. Please try again.'));
      return;
    }
    window.location.href = res.redirectUrl;
  };

  return (
    <div className="oauth-consent-shell">
      <div className="oauth-consent-topbar">
        <button
          type="button"
          className="oauth-brand-btn"
          onClick={() => navigateAppPath('/')}
        >
          <span className="oauth-brand-dot" />
          <span>TRADER TRAINER</span>
        </button>
        <div className="lang-toggle" role="group" aria-label="Language">
          <button
            type="button"
            className={lang === 'zh' ? 'active' : ''}
            onClick={() => setLang('zh')}
          >
            中文
          </button>
          <button
            type="button"
            className={lang === 'en' ? 'active' : ''}
            onClick={() => setLang('en')}
          >
            EN
          </button>
        </div>
      </div>

      <main className="oauth-consent-card">
        <div className="oauth-consent-eyebrow">
          <Bot size={13} />
          <span>{tr('MCP OAUTH 2.1 安全授权', 'MCP OAUTH 2.1 AUTHORIZATION')}</span>
        </div>

        {checking ? (
          <div className="oauth-state-box">
            <p>{tr('正在验证 AI 客户端身份...', 'Verifying AI client request...')}</p>
          </div>
        ) : !clientValid ? (
          <div className="oauth-state-box is-error">
            <AlertTriangle size={22} />
            <h2>{tr('授权请求无效', 'Invalid Authorization Request')}</h2>
            <p>{clientError}</p>
            <button
              type="button"
              className="oauth-secondary-btn"
              onClick={() => navigateAppPath('/')}
            >
              {tr('返回 Trader Trainer 首页', 'Back to Trader Trainer')}
            </button>
          </div>
        ) : (
          <>
            <h1>
              {tr(`授权「${clientName}」连接你的账户`, `Authorize "${clientName}"`)}
            </h1>
            <p className="oauth-consent-sub">
              {tr(
                '全程采用 OAuth 2.1 + PKCE 安全协议，无需把任何密钥贴进聊天框。你随时可以在首页「AI / MCP」弹窗中一键撤销授权。',
                'Secured by OAuth 2.1 + PKCE — zero API keys exposed in chat. You can revoke access anytime from the AI / MCP menu.'
              )}
            </p>

            {redirectHost && (
              <div className="oauth-client-meta">
                <span>{tr('回调目标', 'Callback Target')}</span>
                <code>{redirectHost}</code>
              </div>
            )}

            <div className="oauth-scope-box">
              <div className="oauth-scope-title">
                <ShieldCheck size={14} />
                <span>{tr('此 AI 客户端将获得以下模拟盘权限：', 'This AI client is requesting permission to:')}</span>
              </div>
              <ul>
                <li>
                  <CheckCircle2 size={13} />
                  <span>
                    {tr(
                      '读取你云端同步的历史复盘存档与数据面板（AI 复盘教练）',
                      'Read your cloud-synced replay archives & portfolio analytics (AI Coach)'
                    )}
                  </span>
                </li>
                <li>
                  <CheckCircle2 size={13} />
                  <span>
                    {tr(
                      '发起零未来函数历史盲测，并将结算回放保存至云端与 AI 排行榜',
                      'Run zero-lookahead blind drills and publish settled replays to cloud & AI Leaderboard'
                    )}
                  </span>
                </li>
                <li>
                  <CheckCircle2 size={13} />
                  <span>
                    {tr(
                      '运行 1m 级量化策略回测并保存最佳战局到回放影院',
                      'Execute 1m quantitative strategy backtests and save top runs to Replay Cinema'
                    )}
                  </span>
                </li>
              </ul>
              <div className="oauth-safety-note">
                {tr(
                  '注：Trader Trainer 仅包含 100% 虚拟历史行情模拟训练数据，绝不涉及任何真实资金、实盘账户或交易所权限。',
                  'Note: Trader Trainer is 100% virtual historical simulation — no real funds, brokerage, or live exchange access is involved.'
                )}
              </div>
            </div>

            {authLoading ? (
              <div className="oauth-state-box">
                <p>{tr('正在检查登录状态...', 'Checking sign-in status...')}</p>
              </div>
            ) : !user ? (
              <div className="oauth-login-prompt">
                <p>
                  {tr(
                    '请先登录你的 Trader Trainer 云端账户，登录后会自动回到此授权页面。',
                    'Sign in to your Trader Trainer account first — you will return right here to finish authorizing.'
                  )}
                </p>
                <button
                  type="button"
                  className="oauth-primary-btn"
                  onClick={openAuthModal}
                >
                  <LogIn size={14} />
                  <span>{tr('登录并继续授权', 'Sign In to Continue')}</span>
                </button>
              </div>
            ) : (
              <>
                <div className="oauth-account-pill">
                  <span className="oauth-account-avatar">
                    {user.displayName.slice(0, 1).toUpperCase()}
                  </span>
                  <div className="oauth-account-info">
                    <strong>{user.displayName}</strong>
                    <span>{user.email}</span>
                  </div>
                </div>

                {actionError && <div className="auth-error-msg">{actionError}</div>}

                <div className="oauth-action-row">
                  <button
                    type="button"
                    className="oauth-secondary-btn"
                    disabled={submitting}
                    onClick={() => void handleDecision(false)}
                  >
                    <XCircle size={14} />
                    <span>{tr('拒绝', 'Deny')}</span>
                  </button>
                  <button
                    type="button"
                    className="oauth-primary-btn"
                    disabled={submitting}
                    onClick={() => void handleDecision(true)}
                  >
                    <ShieldCheck size={14} />
                    <span>
                      {submitting
                        ? tr('正在返回客户端...', 'Returning to AI app...')
                        : tr('同意授权并连接', 'Approve & Connect')}
                    </span>
                  </button>
                </div>
              </>
            )}
          </>
        )}
      </main>
    </div>
  );
};
